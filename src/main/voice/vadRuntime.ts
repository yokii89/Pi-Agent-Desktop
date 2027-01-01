import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";
import type { SpeechProcess } from "./offlineRuntime";
import type { VoiceSampleRange } from "./vadSegmentation";

export interface VoiceVadResult {
  speech: boolean;
  segments: Float32Array[];
  ranges?: VoiceSampleRange[];
}
/** One acknowledged PCM batch at a time. A stalled native call is killed, never replayed. */
export class VoiceVadRuntime {
  private child?: SpeechProcess;
  private sequence = 0;
  private receivedSamples = 0;
  private segmentSequence = 0;
  private segmentEnd = 0;
  private pending?: {
    sequence: number;
    resolve: (result: VoiceVadResult) => void;
    reject: (error: Error) => void;
  };
  private retiring: Promise<void> = Promise.resolve();
  private exited: Promise<void> = Promise.resolve();
  constructor(private readonly spawn: () => SpeechProcess) {}

  async start(model: string, signal?: AbortSignal): Promise<void> {
    await this.stop();
    await this.retiring;
    signal?.throwIfAborted();
    const child = this.spawn();
    this.receivedSamples = this.segmentSequence = this.segmentEnd = 0;
    this.child = child;
    this.exited = new Promise((resolve) => {
      child.once("exit", () => {
        if (this.child === child) {
          this.child = undefined;
          this.pending?.reject(new Error("VOICE_VAD"));
          this.pending = undefined;
        }
        resolve();
      });
    });
    child.on("message", (value: unknown) => {
      if (this.child !== child || !value || typeof value !== "object") return;
      const reply = value as Partial<VoiceVadResult> & {
        sequence?: number;
        ok?: boolean;
        error?: string;
      };
      const pending = this.pending;
      if (!pending || pending.sequence !== reply.sequence) return;
      this.pending = undefined;
      if (
        reply.ok !== true ||
        typeof reply.speech !== "boolean" ||
        !Array.isArray(reply.segments) ||
        !Array.isArray(reply.ranges)
      ) {
        pending.reject(
          new Error(reply.error === "VOICE_SENTENCE_LIMIT" ? reply.error : "VOICE_VAD"),
        );
        return;
      }
      if (
        reply.segments.length > 2 ||
        reply.ranges.length !== reply.segments.length ||
        reply.segments.some(
          (samples) =>
            !(samples instanceof Float32Array) ||
            samples.length < 1 ||
            samples.length > (LIMIT.sampleRate * LIMIT.sentenceMs) / 1000,
        )
      ) {
        pending.reject(new Error("VOICE_VAD"));
        return;
      }
      for (let i = 0; i < reply.ranges.length; i++) {
        const range = reply.ranges[i];
        if (
          !range ||
          !Number.isSafeInteger(range.start) ||
          !Number.isSafeInteger(range.end) ||
          range.sequence !== this.segmentSequence + 1 ||
          range.start < this.segmentEnd ||
          range.end > this.receivedSamples ||
          range.end - range.start !== reply.segments[i].length
        ) {
          pending.reject(new Error("VOICE_VAD"));
          return;
        }
        this.segmentSequence = range.sequence;
        this.segmentEnd = range.end;
      }
      pending.resolve({ speech: reply.speech, segments: reply.segments, ranges: reply.ranges });
    });
    const abort = () => {
      void this.stop().catch(() => {});
    };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      signal?.throwIfAborted();
      await this.request({ model });
      signal?.throwIfAborted();
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  }
  accept(samples: Float32Array): Promise<VoiceVadResult> {
    return this.request({ samples });
  }
  flush(): Promise<VoiceVadResult> {
    return this.request({ flush: true });
  }
  private async request(data: {
    model?: string;
    samples?: Float32Array;
    flush?: boolean;
  }): Promise<VoiceVadResult> {
    if (!this.child || this.pending) throw new Error("VOICE_VAD");
    this.receivedSamples += data.samples?.length ?? 0;
    const sequence = ++this.sequence;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise((resolve, reject) => {
        this.pending = { sequence, resolve, reject };
        timer = setTimeout(() => {
          reject(new Error("VOICE_VAD"));
          void this.stop().catch(() => {});
        }, LIMIT.captureTimeoutMs);
        try {
          this.child?.postMessage({ ...data, sequence });
        } catch {
          this.pending = undefined;
          reject(new Error("VOICE_VAD"));
        }
      });
    } finally {
      clearTimeout(timer);
    }
  }
  stop(): Promise<void> {
    const child = this.child;
    if (!child) return this.retiring;
    this.child = undefined;
    this.pending?.reject(new Error("VOICE_CANCELLED"));
    this.pending = undefined;
    const exited = this.exited;
    child.kill();
    this.retiring = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("VOICE_VAD")), 5000);
      void exited.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
    return this.retiring;
  }
}
