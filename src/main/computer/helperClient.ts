import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import {
  COMPUTER_LIMITS,
  COMPUTER_PROTOCOL_VERSION,
  type ComputerEvent,
  type ComputerHello,
  type ComputerMethod,
  type ComputerMethods,
  isComputerResult,
  parseComputerMessage,
} from "../../shared/computer/protocol";
import { ComputerFrameDecoder, encodeComputerRequest } from "./framing";

interface Pending {
  method: ComputerMethod;
  epoch: number;
  resolve: (data: unknown) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
}

/** Private transport; the host broker authorizes all sharing and foreground execution. */
export class ComputerHelperClient {
  private pending = new Map<string, Pending>();
  private sequence = 0;
  private epoch = 0;
  private closed = false;
  private stopping: Promise<ComputerMethods["stop"]["result"]> | undefined;
  private events = new Set<(event: ComputerEvent) => void>();
  private closedListeners = new Set<() => void>();
  private decoder = new ComputerFrameDecoder();
  readonly ready: Promise<ComputerHello>;

  constructor(private child: ChildProcessWithoutNullStreams) {
    child.stdout.on("data", (chunk: Buffer) => {
      try {
        for (const value of this.decoder.push(chunk)) this.message(value);
      } catch {
        this.fail("Invalid computer helper protocol");
      }
    });
    child.stdout.on("end", () => {
      try {
        this.decoder.end();
      } catch {
        this.fail("Truncated computer helper protocol");
      }
    });
    // Native diagnostics can contain private application data. Never forward them to logs/UI.
    child.stderr.resume();
    child.on("error", () => this.fail("Computer helper unavailable"));
    child.on("exit", () => this.fail("Computer helper disconnected"));
    child.stdin.on("error", () => this.fail("Computer helper disconnected"));
    this.ready = this.send("hello", undefined, COMPUTER_LIMITS.requestTimeoutMs).then((hello) => {
      this.epoch = Math.max(this.epoch, hello.epoch);
      return hello;
    });
  }

  /** List/observe are only transport capabilities, not a desktop sharing authorization. */
  async request<M extends Exclude<ComputerMethod, "hello" | "stop">>(
    method: M,
    params: ComputerMethods[M]["params"],
    signal?: AbortSignal,
  ): Promise<ComputerMethods[M]["result"]> {
    await this.ready;
    if (this.stopping) await this.stopping;
    if (signal?.aborted) throw new Error("Computer request cancelled");
    return this.send(method, params, COMPUTER_LIMITS.requestTimeoutMs, signal);
  }

  /** Stop bypasses pending observation/UIA requests and revokes their generation. */
  stop(): Promise<ComputerMethods["stop"]["result"]> {
    if (this.stopping) return this.stopping;
    for (const [id, pending] of this.pending) {
      if (pending.method === "hello" || pending.method === "stop") continue;
      this.pending.delete(id);
      pending.cleanup();
      pending.reject(new Error("Computer request cancelled"));
    }
    this.stopping = this.send("stop", undefined, COMPUTER_LIMITS.stopTimeoutMs)
      .then((result) => {
        this.epoch = Math.max(this.epoch, result.epoch);
        return result;
      })
      .finally(() => {
        this.stopping = undefined;
      });
    return this.stopping;
  }

  subscribe(listener: (event: ComputerEvent) => void): () => void {
    this.events.add(listener);
    return () => this.events.delete(listener);
  }

  /** A disconnected idle helper also revokes sharing; no request has to be pending. */
  onClosed(listener: () => void): () => void {
    if (this.closed) {
      listener();
      return () => {};
    }
    this.closedListeners.add(listener);
    return () => this.closedListeners.delete(listener);
  }

  dispose(): void {
    this.fail("Computer helper closed");
  }

  private send<M extends ComputerMethod>(
    method: M,
    params: ComputerMethods[M]["params"],
    timeout: number,
    signal?: AbortSignal,
  ): Promise<ComputerMethods[M]["result"]> {
    if (this.closed) return Promise.reject(new Error("Computer helper closed"));
    if (this.sequence >= 4000) {
      this.fail("Computer helper request budget exhausted");
      return Promise.reject(new Error("Computer helper request budget exhausted"));
    }
    const id = String(++this.sequence);
    const epoch = this.epoch;
    const frame = encodeComputerRequest({
      v: COMPUTER_PROTOCOL_VERSION,
      id,
      epoch,
      deadlineMs: Date.now() + timeout,
      method,
      ...(params === undefined ? {} : { params }),
    });
    return new Promise<ComputerMethods[M]["result"]>((resolve, reject) => {
      const timer = setTimeout(() => this.fail("Computer helper timed out"), timeout);
      const abort = () => {
        void this.stop().catch(() => this.fail("Computer helper stop failed"));
      };
      this.pending.set(id, {
        method,
        epoch,
        resolve: (value) => resolve(value as ComputerMethods[M]["result"]),
        reject,
        cleanup: () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
        },
      });
      signal?.addEventListener("abort", abort, { once: true });
      this.child.stdin.write(frame);
      if (signal?.aborted) abort();
    });
  }

  private message(value: unknown): void {
    const message = parseComputerMessage(value);
    if ("event" in message) {
      if (message.epoch < this.epoch) return;
      if (message.epoch > this.epoch) {
        this.epoch = message.epoch;
        for (const [id, pending] of this.pending) {
          if (pending.method === "stop" || pending.method === "hello") continue;
          this.pending.delete(id);
          pending.cleanup();
          pending.reject(new Error("Computer request cancelled"));
        }
      }
      for (const listener of this.events) listener(message);
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return; // Late replies to requests cancelled by stop never reopen a task.
    this.pending.delete(message.id);
    pending.cleanup();
    if (!message.ok) {
      pending.reject(new Error(`Computer helper: ${message.error}`));
      return;
    }
    if (!isComputerResult(pending.method, message.data)) {
      pending.reject(new Error("Invalid computer helper result"));
      this.fail("Invalid computer helper result");
      return;
    }
    if (pending.method !== "stop" && pending.method !== "hello" && pending.epoch !== this.epoch) {
      pending.reject(new Error("Computer request cancelled"));
      return;
    }
    pending.resolve(message.data);
  }

  private fail(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.epoch++;
    for (const pending of this.pending.values()) {
      pending.cleanup();
      pending.reject(new Error(reason));
    }
    this.pending.clear();
    this.events.clear();
    this.child.stdin.destroy();
    this.child.kill();
    for (const listener of this.closedListeners) listener();
    this.closedListeners.clear();
  }
}

/** Spawn only the host-resolved binary, without inheriting model or STT credentials. */
export function startComputerHelper(
  executable: string,
  options: { fixtureInput?: boolean } = {},
): ComputerHelperClient {
  return new ComputerHelperClient(
    spawn(executable, options.fixtureInput ? ["--fixture-input"] : [], {
      windowsHide: true,
      stdio: "pipe",
      env: {
        SystemRoot: process.env.SystemRoot,
        WINDIR: process.env.WINDIR,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
      },
    }),
  );
}
