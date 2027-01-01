import { randomUUID } from "node:crypto";
import type { UtilityProcess } from "electron";
import {
  VOICE_LIMITS,
  type VoiceAudio,
  type VoiceLanguage,
  type VoiceModelId,
} from "../../shared/voice";

export type SpeechProcess = Pick<UtilityProcess, "postMessage" | "kill" | "on" | "once">;
interface Pending {
  id: string;
  resolve: (text: string) => void;
  reject: (error: Error) => void;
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

  constructor(private readonly spawn: () => SpeechProcess) {}

  private start(): Promise<void> {
    if (this.child && this.ready) return this.ready;
    const child = this.spawn();
    this.child = child;
    let resolveReady!: () => void;
    let rejectReady!: (error: Error) => void;
    this.ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    const timer = setTimeout(() => {
      rejectReady(new Error("VOICE_ENGINE"));
      void this.reset().catch(() => {});
    }, 15_000);
    child.on("message", (message: unknown) => {
      if (this.child !== child || !message || typeof message !== "object") return;
      const reply = message as { ready?: boolean; id?: string; ok?: boolean; text?: string };
      if (reply.ready === true) {
        clearTimeout(timer);
        resolveReady();
        return;
      }
      const pending = this.pending;
      if (!pending || pending.id !== reply.id) return;
      this.pending = undefined;
      if (
        reply.ok === true &&
        typeof reply.text === "string" &&
        reply.text.length <= VOICE_LIMITS.textCharacters
      )
        pending.resolve(reply.text.trim());
      else pending.reject(new Error("VOICE_ENGINE"));
    });
    this.exited = new Promise<void>((resolve) =>
      child.once("exit", () => {
        clearTimeout(timer);
        rejectReady(new Error("VOICE_ENGINE"));
        if (this.child === child) {
          this.child = undefined;
          this.ready = undefined;
          this.pending?.reject(new Error("VOICE_ENGINE"));
          this.pending = undefined;
        }
        resolve();
      }),
    );
    return this.ready;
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
      await this.start();
      this.identity = identity;
      combined.throwIfAborted();
      const id = randomUUID();
      return await new Promise<string>((resolve, reject) => {
        this.pending = { id, resolve, reject };
        try {
          this.child?.postMessage({ id, model, language, directory, audio });
        } catch {
          this.pending = undefined;
          reject(new Error("VOICE_ENGINE"));
        }
      });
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
