import { randomUUID } from "node:crypto";
import type { UtilityProcess } from "electron";
import {
  VOICE_LIMITS,
  type VoiceAudio,
  type VoiceLanguage,
  type VoiceModelId,
} from "../../shared/voice";
import { CudaLogGuard } from "./cudaGuard";

export type SpeechProcess = Pick<UtilityProcess, "postMessage" | "kill" | "on" | "once"> &
  Partial<Pick<UtilityProcess, "stderr">>;
interface SpeechReply {
  ready?: boolean;
  id?: string;
  ok?: boolean;
  text?: string;
}
interface Pending {
  id: string;
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  reply?: SpeechReply;
}
interface SpeechRuntimeOptions {
  requireCuda?: boolean;
  onCpuFallback?: (id: string) => void;
}

/** One warm model per app, with bounded lifetime. Cancellation kills native inference, then waits for exit. */
export class OfflineVoiceRuntime {
  private child?: SpeechProcess;
  private ready?: Promise<void>;
  private exited: Promise<void> = Promise.resolve();
  private retiring: Promise<void> = Promise.resolve();
  private pending?: Pending;
  private idle?: ReturnType<typeof setTimeout>;
  private busy = false;
  private identity = "";
  private cpuFallbackId?: string;

  constructor(
    private readonly spawn: (
      model: VoiceModelId,
      directory: string,
      cpuFallback?: true,
    ) => SpeechProcess,
    private readonly options: SpeechRuntimeOptions = {},
  ) {}

  private start(model: VoiceModelId, directory: string, cpuFallback?: true): Promise<void> {
    if (this.child && this.ready) return this.ready;
    const cuda = model === "whisper:small-cuda" && !cpuFallback;
    const failure = () => new Error(cuda ? "VOICE_GPU" : "VOICE_ENGINE");
    let child: SpeechProcess;
    try {
      child = cpuFallback ? this.spawn(model, directory, true) : this.spawn(model, directory);
    } catch {
      throw failure();
    }
    this.child = child;
    const guard = cuda ? new CudaLogGuard() : undefined;
    const finish = () => {
      if (this.child !== child) return;
      const pending = this.pending;
      if (!pending?.reply || (guard && !guard.done(pending.id))) return;
      const reply = pending.reply;
      this.pending = undefined;
      if (
        !guard?.failed &&
        reply.ok === true &&
        typeof reply.text === "string" &&
        reply.text.length <= VOICE_LIMITS.textCharacters
      )
        pending.resolve(reply.text.trim());
      else pending.reject(failure());
    };
    if (guard) {
      child.stderr?.on("data", (chunk: Buffer) => {
        guard.push(chunk.toString("utf8"));
        finish();
      });
    }
    let resolveReady!: () => void;
    let rejectReady!: (error: Error) => void;
    this.ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    const timer = setTimeout(() => {
      rejectReady(new Error("VOICE_TIMEOUT"));
      void this.reset().catch(() => {});
    }, 15_000);
    child.on("message", (message: unknown) => {
      if (this.child !== child || !message || typeof message !== "object") return;
      const reply = message as SpeechReply;
      if (reply.ready === true) {
        clearTimeout(timer);
        if (cuda && !child.stderr) rejectReady(failure());
        else resolveReady();
        return;
      }
      const pending = this.pending;
      if (!pending || pending.id !== reply.id) return;
      pending.reply = reply;
      finish();
    });
    this.exited = new Promise<void>((resolve) =>
      child.once("exit", () => {
        clearTimeout(timer);
        rejectReady(failure());
        if (this.child === child) {
          this.child = undefined;
          this.ready = undefined;
          this.cpuFallbackId = undefined;
          this.pending?.reject(failure());
          this.pending = undefined;
        }
        resolve();
      }),
    );
    return this.ready;
  }

  private request(
    model: VoiceModelId,
    language: VoiceLanguage,
    directory: string,
    payload: { initialize: true } | { audio: VoiceAudio },
  ): Promise<string> {
    const id = randomUUID();
    return new Promise<string>((resolve, reject) => {
      this.pending = { id, resolve, reject };
      try {
        if (!this.child) throw new Error();
        this.child.postMessage({ id, model, language, directory, ...payload });
      } catch {
        this.pending = undefined;
        reject(
          new Error(
            model === "whisper:small-cuda" && !this.cpuFallbackId ? "VOICE_GPU" : "VOICE_ENGINE",
          ),
        );
      }
    });
  }

  async transcribe(
    model: VoiceModelId,
    language: VoiceLanguage,
    directory: string,
    audio: VoiceAudio,
    signal: AbortSignal,
  ): Promise<string> {
    if (this.busy) throw new Error("VOICE_BUSY");
    this.busy = true;
    clearTimeout(this.idle);
    const combined = AbortSignal.any([
      signal,
      AbortSignal.timeout(VOICE_LIMITS.localTranscriptionMs),
    ]);
    const abort = () => {
      void this.reset().catch(() => {});
    };
    combined.addEventListener("abort", abort, { once: true });
    try {
      await this.retiring;
      combined.throwIfAborted();
      const identity = `${model}:${language}:${directory}`;
      if (this.child && this.identity !== identity) await this.reset();
      if (!this.child) {
        try {
          await this.start(model, directory);
          combined.throwIfAborted();
          // CUDA initialization finishes before any audio is decoded. Only this stage may fall back.
          if (model === "whisper:small-cuda")
            await this.request(model, language, directory, { initialize: true });
        } catch (error) {
          if (
            combined.aborted ||
            this.options.requireCuda ||
            model !== "whisper:small-cuda" ||
            !(error instanceof Error && error.message === "VOICE_GPU")
          )
            throw error;
          await this.reset();
          combined.throwIfAborted();
          await this.start(model, directory, true);
          this.cpuFallbackId = randomUUID();
        }
      }
      this.identity = identity;
      combined.throwIfAborted();
      if (this.cpuFallbackId) this.options.onCpuFallback?.(this.cpuFallbackId);
      return await this.request(model, language, directory, { audio });
    } catch (error) {
      if (combined.aborted) {
        await this.retiring;
        throw new Error(signal.aborted ? "VOICE_CANCELLED" : "VOICE_TIMEOUT");
      }
      await this.reset();
      throw error;
    } finally {
      combined.removeEventListener("abort", abort);
      this.busy = false;
      if (this.child) {
        this.idle = setTimeout(() => {
          void this.reset().catch(() => {});
        }, VOICE_LIMITS.modelIdleMs);
        this.idle.unref();
      }
    }
  }

  reset(): Promise<void> {
    clearTimeout(this.idle);
    this.cpuFallbackId = undefined;
    const child = this.child;
    if (!child) return this.retiring;
    const exited = this.exited;
    this.child = undefined;
    this.ready = undefined;
    this.identity = "";
    this.pending?.reject(new Error("VOICE_CANCELLED"));
    this.pending = undefined;
    child.kill();
    this.retiring = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("VOICE_ENGINE")), 5000);
      void exited.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
    return this.retiring;
  }
}
