import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { ComputerAction } from "../../src/shared/computer/actions";
import type { ComputerLocator } from "../../src/shared/computer/controls";
import type {
  ComputerNativeAction,
  ComputerObservation,
  ComputerTarget,
} from "../../src/shared/computer/protocol";
import type { ComputerServiceRequest, ComputerTaskSnapshot } from "../../src/shared/computer/tasks";

const require = createRequire(import.meta.url);
type ComputerSelector = ComputerLocator["selector"];
export const {
  startComputerHelper,
}: typeof import("../../src/main/computer/helperClient") = require(
  path.resolve("dist/main/computer/helperClient.js"),
);
const { ComputerTaskBroker }: typeof import("../../src/main/computer/taskBroker") = require(
  path.resolve("dist/main/computer/taskBroker.js"),
);
export const fixtureExecutable = path.resolve(
  "native/computer-windows/target/release/pidesk-computer-fixture.exe",
);
export const helperExecutable = (packaged?: string) =>
  packaged
    ? path.resolve(packaged, "resources/computer/pidesk-computer.exe")
    : path.resolve("native/computer-windows/target/release/pidesk-computer.exe");

export async function acceptanceReport(suite: string, executable: string) {
  const parent = path.resolve("artifacts/computer-background-acceptance");
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(path.join(parent, `${suite}-`));
  const cases: { name: string; status: "passed" | "failed" | "limited"; details: unknown }[] = [];
  const metadata = {
    suite,
    startedAt: new Date().toISOString(),
    platform: process.platform,
    windows: os.release(),
    arch: process.arch,
    node: process.version,
    executable,
    helperSha256: createHash("sha256")
      .update(await readFile(executable))
      .digest("hex"),
  };
  const save = async () => {
    await writeFile(
      path.join(directory, "result.json"),
      JSON.stringify({ ...metadata, cases }, null, 2),
    );
    await writeFile(
      path.join(directory, "report.md"),
      `# Background UIA ${suite} acceptance\n\n` +
        `Windows ${metadata.windows}, ${metadata.arch}; ${metadata.startedAt}.\n\n` +
        cases.map((c) => `- ${c.status}: ${c.name}\n`).join("") +
        "\nOnly the recorded disposable applications and desktop conditions were exercised. Physical input, lock/sleep and the full Windows/display matrix remain separate gates.\n",
    );
  };
  console.log(`Background acceptance report: ${directory}`);
  return {
    directory,
    cases,
    save,
    limited: async (name: string, details: unknown) => {
      cases.push({ name, status: "limited", details });
      await save();
    },
    check: async (name: string, run: () => Promise<unknown>) => {
      try {
        cases.push({ name, status: "passed", details: await run() });
        console.log(`PASS ${name}`);
      } catch (error) {
        cases.push({
          name,
          status: "failed",
          details: error instanceof Error ? error.message : "Acceptance failed",
        });
        console.error(`FAIL ${name}`);
        process.exitCode = 1;
      }
      await save();
    },
  };
}

export async function waitFor<T>(
  read: () => T | undefined,
  label: string,
  timeoutMs = 8000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = read();
    if (result !== undefined) return result;
    assert.ok(Date.now() < deadline, `Timed out: ${label}`);
    await delay(10);
  }
}

/** Only development fixtures emit these JSON receipts; stderr is deliberately discarded. */
export class NativeFixture<T extends { op: string }> {
  readonly child;
  readonly states: T[] = [];
  private error?: Error;
  constructor(args: string[], prefix: string, env = process.env) {
    this.child = spawn(fixtureExecutable, args, { windowsHide: true, stdio: "pipe", env });
    this.child.stderr.resume();
    this.child.on("error", () => {
      this.error = new Error("Development fixture unavailable");
    });
    let buffer = "";
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let end = buffer.indexOf("\n");
      while (end >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (line.startsWith(prefix)) {
          try {
            this.states.push(JSON.parse(line.slice(prefix.length)) as T);
          } catch {
            this.error = new Error("Invalid development fixture receipt");
          }
        }
        end = buffer.indexOf("\n");
      }
      if (buffer.length > 65536) {
        this.error = new Error("Oversized development fixture receipt");
        buffer = "";
      }
    });
    this.child.stdin.on("error", () => {
      this.error = new Error("Development fixture disconnected");
    });
  }
  async state(op: string, since = 0, timeoutMs = 8000): Promise<T> {
    return waitFor(
      () => {
        const receipt = this.states.slice(since).find((s) => s.op === op);
        if (receipt) return receipt;
        const failure = this.states.find((s) => s.op === "launch-failed");
        if (failure) throw new Error(`Application launch failed: ${JSON.stringify(failure)}`);
        if (this.error) throw this.error;
        assert.equal(this.child.exitCode, null, `Fixture exited while waiting for ${op}`);
        return undefined;
      },
      op,
      timeoutMs,
    );
  }
  async command(op: string): Promise<T> {
    const since = this.states.length;
    this.child.stdin.write(`${op}\n`);
    return this.state(op, since);
  }
  async close(): Promise<void> {
    if (this.child.exitCode !== null) return;
    this.child.stdin.end("exit\n");
    await waitFor(
      () => (this.child.exitCode !== null ? true : undefined),
      "fixture cleanup",
      6000,
    ).catch(() => {
      this.child.kill();
    });
  }
}

/** Exercise the production broker with one exact, locally selected disposable target. */
export class BackgroundTask {
  readonly broker;
  readonly token = {};
  readonly sessionId = "background-acceptance";
  readonly inputId = `local-${randomUUID()}`;
  readonly nativeRequests: ComputerNativeAction[] = [];
  readonly snapshots: ComputerTaskSnapshot[] = [];
  latest?: ComputerObservation;
  private calls = 0;
  private preflight?: { entered: () => void; wait: Promise<void> };
  private resumePreflight?: () => void;
  readonly helper: ReturnType<typeof startComputerHelper>;
  readonly target: ComputerTarget;
  constructor(helper: ReturnType<typeof startComputerHelper>, target: ComputerTarget) {
    this.helper = helper;
    this.target = target;
    this.broker = new ComputerTaskBroker({
      backend: {
        windows: async (signal) =>
          (await helper.request("windows", undefined, signal)).filter(
            (w) =>
              w.target.hwnd === target.hwnd &&
              w.target.pid === target.pid &&
              w.target.created === target.created,
          ),
        observe: async () => {
          throw new Error("Background acceptance must never capture screenshots");
        },
        observeControls: async (selected, signal) => {
          const o = await helper.request("observeControls", selected, signal);
          assert.equal(o.source, "uia");
          assert.equal(o.image, undefined);
          this.latest = o;
          return o;
        },
        act: async (request, signal) => {
          this.nativeRequests.push(request);
          const receipt = await helper.request("act", request, signal);
          // Same native sequence must reuse its receipt, even before the host refreshes.
          assert.deepEqual(await helper.request("act", request, signal), receipt);
          return receipt;
        },
        watch: async (enabled) => {
          await helper.request("watch", { enabled });
          const paused = this.preflight;
          if (paused) {
            this.preflight = undefined;
            paused.entered();
            await paused.wait;
          }
        },
        stop: () => helper.dispose(),
      },
      owner: async () => ({
        permission: "write",
        token: this.token,
        idle: true,
        vision: true,
        modelLabel: "Background acceptance",
      }),
      currentToken: () => this.token,
      visible: () => true,
      enabled: () => true,
      access: async () => "write",
      changed: (snapshot) => {
        this.snapshots.push(snapshot);
        if (snapshot.state === "stopped" || snapshot.state === "finished") this.resumePreflight?.();
      },
    });
    helper.onClosed(() => this.broker.invalidate("helper_exit"));
    helper.subscribe((event) => {
      if (event.event === "takeover" || event.event === "stopped")
        this.broker.invalidate(event.event);
    });
  }
  run(request: ComputerServiceRequest) {
    return this.broker.run(this.sessionId, this.token, request);
  }
  async begin() {
    await this.helper.ready;
    const { choices } = await this.broker.choices(this.sessionId);
    assert.equal(
      choices.length,
      1,
      "Exactly the launcher-selected non-elevated window must be available",
    );
    await this.broker.begin(this.sessionId, choices[0].id, "background", "write");
    this.broker.activity({
      kind: "input",
      sessionId: this.sessionId,
      token: this.token,
      origin: { source: "local", id: this.inputId },
    });
    this.broker.activity({
      kind: "accepted",
      sessionId: this.sessionId,
      token: this.token,
      inputId: this.inputId,
      disposition: "started",
    });
    return this.observe();
  }
  async observe() {
    const result = await this.run({ action: "observe", inputId: this.inputId });
    assert.equal(result.kind, "observation");
    return result.observation;
  }
  async locate(selector: ComputerSelector) {
    assert.ok(this.latest);
    const result = await this.run({
      action: "locate",
      inputId: this.inputId,
      locator: { observationId: this.latest.observationId, selector },
    });
    assert.equal(result.kind, "location");
    assert.equal(result.status, "matched", `Expected one control: ${JSON.stringify(selector)}`);
    return result.element;
  }
  async pending(selector: ComputerSelector, build: (id: string) => ComputerAction) {
    const element = await this.locate(selector);
    assert.ok(this.latest);
    const request = {
      action: "act" as const,
      inputId: this.inputId,
      callId: `acceptance-${++this.calls}`,
      step: {
        observationId: this.latest.observationId,
        description: `Acceptance control ${element.automationId || element.name}`,
        action: build(element.id),
      },
    };
    let resume!: () => void;
    const wait = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      this.preflight = { entered: resolve, wait };
    });
    this.resumePreflight = resume;
    const operation = this.run(request);
    // Attach before cancellation/target exit can reject, while retaining the original result.
    void operation.catch(() => {});
    await Promise.race([
      entered,
      operation.then(() => {
        throw new Error("Missing preflight pause");
      }),
    ]);
    return { operation, request, resume };
  }
  async action(selector: ComputerSelector, build: (id: string) => ComputerAction) {
    const pending = await this.pending(selector, build);
    const count = this.nativeRequests.length;
    pending.resume();
    const result = await pending.operation;
    assert.equal(result.kind, "action");
    assert.equal(result.receipt.status, "executed", result.receipt.reason);
    assert.equal(result.receipt.method, "uia");
    assert.ok(result.observation && !result.requiresObservation);
    const replay = await this.run(pending.request);
    assert.equal(replay.kind, "action");
    assert.deepEqual(replay.receipt, result.receipt);
    assert.equal(replay.replay, true);
    assert.equal(
      this.nativeRequests.length,
      count + 1,
      "Duplicate host calls must not dispatch again",
    );
    return result;
  }
  async finish(selector: ComputerSelector, property: "name" | "value", equals: string) {
    const element = await this.locate(selector);
    assert.ok(this.latest);
    const result = await this.run({
      action: "finish",
      inputId: this.inputId,
      evidence: {
        observationId: this.latest.observationId,
        summary: "Independent background readback",
        checks: [{ elementId: element.id, property, equals }],
      },
    });
    assert.equal(result.kind, "finish");
    assert.equal(result.status, "verified");
    assert.equal(this.broker.holds(this.sessionId), false);
    return result;
  }
  close() {
    this.broker.close();
    this.helper.dispose();
  }
}
