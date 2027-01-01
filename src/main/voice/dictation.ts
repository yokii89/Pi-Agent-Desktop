import {
  type ContinuousVoiceBatch,
  CONTINUOUS_VOICE_LIMITS as LIMIT,
} from "../../shared/continuousVoice";
import type { DictationUpdate } from "../../shared/dictation";
import { VOICE_LIMITS } from "../../shared/voice";
import type { VoiceAudioBuffer } from "./audioSpool";
import { isVoicePcmBatch } from "./pcmValidation";
import type { VoiceVadRuntime } from "./vadRuntime";
import type { VoiceService } from "./voiceService";

interface Recording {
  id: string;
  owner: number;
  abort: AbortController;
  audio?: VoiceAudioBuffer;
  sequence: number;
  updates: number;
  receivedSamples: number;
  recognizing: boolean;
  batches: number;
  tail: Promise<void>;
  queue: string[];
  pumping?: Promise<void>;
  finishing: boolean;
  timer?: ReturnType<typeof setTimeout>;
  timerMs?: number;
}
interface Dependencies {
  service: Pick<VoiceService, "reserveContinuous" | "releaseContinuous" | "begin" | "transcribe">;
  vad: Pick<VoiceVadRuntime, "start" | "accept" | "flush" | "stop">;
  model: () => Promise<string>;
  audio: () => Promise<VoiceAudioBuffer>;
  changed: (owner: number, update: DictationUpdate) => void;
  disposed?: () => void;
}

/** Unlimited manual dictation: serial recognition, disk-backed backlog and incremental draft text. */
export class DictationController {
  private active?: Recording;
  private retiring: Promise<void> = Promise.resolve();
  private starting = false;
  private epoch = 0;
  constructor(private readonly deps: Dependencies) {}

  async start(owner: number): Promise<{ id: string }> {
    if (this.active || this.starting) throw new Error("VOICE_BUSY");
    this.starting = true;
    const epoch = this.epoch;
    let active: Recording | undefined;
    try {
      await this.retiring;
      if (epoch !== this.epoch) throw new Error("VOICE_CANCELLED");
      const { id } = this.deps.service.reserveContinuous(owner);
      active = {
        id,
        owner,
        abort: new AbortController(),
        sequence: 0,
        updates: 0,
        receivedSamples: 0,
        recognizing: false,
        batches: 0,
        tail: Promise.resolve(),
        queue: [],
        finishing: false,
      };
      this.active = active;
      this.watch(active, VOICE_LIMITS.preparationMs);
      const audio = await this.deps.audio();
      if (!this.live(active)) {
        await audio.dispose();
        throw new Error("VOICE_CANCELLED");
      }
      active.audio = audio;
      const model = await this.deps.model();
      if (!this.live(active)) throw new Error("VOICE_CANCELLED");
      await this.deps.vad.start(model, active.abort.signal);
      if (!this.live(active)) throw new Error("VOICE_CANCELLED");
      this.watch(active, VOICE_LIMITS.preparationMs);
      return { id };
    } catch (error) {
      if (active && this.live(active)) this.fail(active, error);
      throw error;
    } finally {
      this.starting = false;
    }
  }
  async batch(owner: number, request: ContinuousVoiceBatch): Promise<void> {
    const active = this.active;
    if (!active || active.owner !== owner || active.id !== request.id || active.finishing)
      throw new Error("VOICE_CANCELLED");
    if (
      !Number.isSafeInteger(request.sequence) ||
      request.sequence < 1 ||
      !isVoicePcmBatch(request.samples)
    ) {
      this.fail(active, new Error("VOICE_AUDIO"));
      throw new Error("VOICE_AUDIO");
    }
    if (request.sequence <= active.sequence) return;
    if (request.sequence !== active.sequence + 1 || active.batches >= LIMIT.inFlightBatches) {
      this.fail(active, new Error("VOICE_BACKPRESSURE"));
      throw new Error("VOICE_BACKPRESSURE");
    }
    active.sequence = request.sequence;
    active.receivedSamples += request.samples.length;
    active.batches++;
    this.watch(active);
    const done = active.tail.then(async () => {
      if (!this.live(active)) return;
      const result = await this.deps.vad.accept(request.samples);
      if (!this.live(active)) return;
      if (result.segments.length) await this.enqueue(active, result.segments);
      if (active.queue.length) void this.pump(active);
    });
    active.tail = done.catch(() => {});
    try {
      await done;
    } catch (error) {
      if (this.live(active)) this.fail(active, error);
      throw error;
    } finally {
      active.batches--;
    }
  }
  async finish(owner: number, id: string): Promise<void> {
    const active = this.active;
    if (!active || active.owner !== owner || active.id !== id || active.finishing) return;
    active.finishing = true;
    clearTimeout(active.timer);
    this.emit(active, "");
    try {
      await active.tail;
      if (!this.live(active)) return;
      const tail = await this.deps.vad.flush();
      if (!this.live(active)) return;
      await this.enqueue(active, tail.segments);
      while (this.live(active) && (active.queue.length || active.pumping)) await this.pump(active);
      if (this.live(active)) {
        this.emit(active, "", true);
        await this.cancel(owner, id);
      }
    } catch (error) {
      if (this.live(active)) this.fail(active, error);
      throw error;
    }
  }
  cancel(owner?: number, id?: string): Promise<void> {
    const active = this.active;
    if (
      active &&
      ((owner !== undefined && active.owner !== owner) || (id !== undefined && active.id !== id))
    )
      return Promise.resolve();
    if (!active) {
      if (owner === undefined) this.epoch++;
      return this.retiring;
    }
    this.epoch++;
    this.active = undefined;
    clearTimeout(active.timer);
    active.abort.abort();
    active.queue.length = 0;
    this.retiring = Promise.all([
      this.deps.service.releaseContinuous(active.owner, active.id),
      this.deps.vad.stop(),
      active.tail,
      active.pumping,
    ])
      .then(() => undefined)
      .finally(() => active.audio?.dispose());
    void this.retiring.catch(() => {});
    return this.retiring;
  }
  stop(reason = "VOICE_CAPTURE_LOST"): Promise<void> {
    if (this.active) this.emit(this.active, "", true, reason);
    return this.cancel();
  }
  dispose(): Promise<void> {
    return this.cancel().finally(() => this.deps.disposed?.());
  }
  private live(active: Recording): boolean {
    return this.active === active && !active.abort.signal.aborted;
  }
  private async enqueue(active: Recording, segments: Float32Array[]): Promise<void> {
    for (const samples of segments) {
      if (!this.live(active) || !active.audio) return;
      const id = await active.audio.write(samples);
      if (this.live(active)) active.queue.push(id);
    }
    if (this.live(active) && segments.length) this.emit(active, "");
  }
  private pump(active: Recording): Promise<void> {
    if (active.pumping) return active.pumping;
    active.pumping = this.process(active)
      .catch((error) => {
        if (this.live(active)) this.fail(active, error);
      })
      .finally(() => {
        active.pumping = undefined;
        if (this.live(active) && active.queue.length) void this.pump(active);
      });
    return active.pumping;
  }
  private async process(active: Recording): Promise<void> {
    while (this.live(active) && active.queue.length && active.audio) {
      const key = active.queue.shift();
      if (!key) break;
      active.recognizing = true;
      try {
        const audio = await active.audio.read(key);
        if (!this.live(active)) return;
        const { id } = this.deps.service.begin(active.owner, active.id);
        const text = (await this.deps.service.transcribe(active.owner, id, audio)).trim();
        if (!this.live(active)) return;
        if (text.length > VOICE_LIMITS.textCharacters) throw new Error("VOICE_RESPONSE");
        active.recognizing = false;
        this.emit(active, text);
      } finally {
        await active.audio.remove(key);
      }
    }
  }
  private fail(active: Recording, error: unknown): void {
    const code =
      error instanceof Error && /^VOICE_[A-Z_]+$/.test(error.message)
        ? error.message
        : "VOICE_ENGINE";
    this.emit(active, "", true, code);
    void this.cancel(active.owner, active.id).catch(() => {});
  }
  private emit(active: Recording, text: string, done?: boolean, error?: string): void {
    this.deps.changed(active.owner, {
      id: active.id,
      sequence: ++active.updates,
      text,
      done,
      error,
      pending: active.queue.length + Number(active.recognizing),
      receivedSeconds: active.receivedSamples / LIMIT.sampleRate,
    });
  }
  private watch(active: Recording, timeout: number = LIMIT.captureTimeoutMs): void {
    if (active.timer && active.timerMs === timeout) {
      active.timer.refresh();
      return;
    }
    clearTimeout(active.timer);
    active.timerMs = timeout;
    active.timer = setTimeout(() => {
      if (this.live(active)) this.fail(active, new Error("VOICE_CAPTURE_LOST"));
    }, timeout);
    active.timer.unref?.();
  }
}
