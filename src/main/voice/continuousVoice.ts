import { randomUUID } from "node:crypto";
import {
  type ContinuousVoiceAction,
  type ContinuousVoiceBatch,
  type ContinuousVoiceContext,
  type ContinuousVoiceItem,
  type ContinuousVoiceSnapshot,
  CONTINUOUS_VOICE_LIMITS as LIMIT,
} from "../../shared/continuousVoice";
import { VOICE_LIMITS } from "../../shared/voice";
import { encodeVoiceWav } from "../../shared/voiceWav";
import type { VoiceVadRuntime } from "./vadRuntime";
import type { VoiceService } from "./voiceService";

export interface ContinuousVoiceBinding {
  sessionId: string;
  token: object;
}
export type ContinuousVoiceState =
  | { kind: Exclude<ContinuousVoiceContext, "guide"> }
  | {
      kind: "guide";
      inputId: string;
      guideId: string;
    };
interface Sentence {
  samples: Float32Array;
  context: ContinuousVoiceState;
}
interface Listening {
  id: string;
  owner: number;
  binding: ContinuousVoiceBinding;
  phase: "preparing" | "listening" | "speaking";
  abort: AbortController;
  sequence: number;
  batches: number;
  tail: Promise<void>;
  queue: Sentence[];
  processing: boolean;
  displayedContext: ContinuousVoiceContext;
  utterance?: ContinuousVoiceState;
  timer?: ReturnType<typeof setTimeout>;
}
interface Item {
  snapshot: ContinuousVoiceItem;
  binding: ContinuousVoiceBinding;
  listeningId: string;
}
interface Dependencies {
  service: Pick<VoiceService, "reserveContinuous" | "releaseContinuous" | "begin" | "transcribe">;
  vad: Pick<VoiceVadRuntime, "start" | "accept" | "stop">;
  model: () => Promise<string>;
  bind: (sessionId: string) => ContinuousVoiceBinding;
  current: (binding: ContinuousVoiceBinding) => boolean;
  context: (binding: ContinuousVoiceBinding) => ContinuousVoiceState;
  submit: (binding: ContinuousVoiceBinding, text: string) => Promise<void>;
  feedback: (
    binding: ContinuousVoiceBinding,
    state: Extract<ContinuousVoiceState, { kind: "guide" }>,
    text: string,
  ) => Promise<void>;
  interrupt: (binding: ContinuousVoiceBinding) => Promise<void>;
  changed: (snapshot: ContinuousVoiceSnapshot) => void;
}

/** Local listening, bounded audio work and input delivery have separate identities and lifetimes. */
export class ContinuousVoiceController {
  private active?: Listening;
  private items: Item[] = [];
  private revision = 0;
  private ended?: ContinuousVoiceSnapshot["ended"];
  private retiring: Promise<void> = Promise.resolve();
  private starting = false;
  constructor(private readonly deps: Dependencies) {}

  snapshot(): ContinuousVoiceSnapshot {
    const active = this.active;
    return {
      revision: this.revision,
      ...(active
        ? {
            listening: {
              id: active.id,
              sessionId: active.binding.sessionId,
              phase: active.phase,
              context: this.deps.context(active.binding).kind,
              transcribing: active.processing,
              pending: active.queue.length,
            },
          }
        : {}),
      ...(this.ended ? { ended: { ...this.ended } } : {}),
      items: this.items.map((item) => ({
        ...item.snapshot,
        canInterrupt: item.snapshot.destination === "waiting" && active?.id === item.listeningId,
      })),
    };
  }
  async start(owner: number, sessionId: string): Promise<ContinuousVoiceSnapshot> {
    if (this.active || this.starting) throw new Error("VOICE_BUSY");
    this.starting = true;
    let active: Listening | undefined;
    try {
      await this.retiring;
      const binding = this.deps.bind(sessionId);
      const { id } = this.deps.service.reserveContinuous(owner);
      active = {
        id,
        owner,
        binding,
        phase: "preparing",
        abort: new AbortController(),
        sequence: 0,
        batches: 0,
        tail: Promise.resolve(),
        queue: [],
        processing: false,
        displayedContext: this.deps.context(binding).kind,
      };
      this.active = active;
      this.ended = undefined;
      this.watch(active);
      this.emit();
      const model = await this.deps.model();
      if (!this.live(active)) throw new Error("VOICE_CANCELLED");
      await this.deps.vad.start(model, active.abort.signal);
      if (!this.live(active)) throw new Error("VOICE_CANCELLED");
      active.phase = "listening";
      this.watch(active);
      this.emit();
      return this.snapshot();
    } catch (error) {
      if (active && this.active === active) this.stop("VOICE_VAD");
      throw error;
    } finally {
      this.starting = false;
    }
  }
  /** Duplicated acknowledged batches never create a second segment. Gaps fail closed. */
  async batch(owner: number, request: ContinuousVoiceBatch): Promise<void> {
    const active = this.active;
    if (!active || active.id !== request.id || active.owner !== owner || !this.live(active))
      throw new Error("VOICE_CANCELLED");
    if (
      !Number.isSafeInteger(request.sequence) ||
      request.sequence < 1 ||
      !(request.samples instanceof Float32Array) ||
      request.samples.length !== LIMIT.batchSamples ||
      request.samples.some((value) => !Number.isFinite(value) || Math.abs(value) > 1)
    ) {
      this.stop("VOICE_AUDIO");
      throw new Error("VOICE_AUDIO");
    }
    if (request.sequence <= active.sequence) return;
    if (request.sequence !== active.sequence + 1 || active.batches >= LIMIT.inFlightBatches) {
      this.stop("VOICE_BACKPRESSURE");
      throw new Error("VOICE_BACKPRESSURE");
    }
    active.sequence = request.sequence;
    active.batches++;
    this.watch(active);
    const done = active.tail.then(async () => {
      if (!this.live(active)) return;
      const result = await this.deps.vad.accept(request.samples);
      if (!this.live(active)) return;
      if (result.speech && !active.utterance) active.utterance = this.deps.context(active.binding);
      const before = active.phase;
      active.phase = result.speech ? "speaking" : "listening";
      for (const samples of result.segments) {
        if (active.queue.length >= LIMIT.waitingSegments || !this.room()) {
          this.stop("VOICE_BACKPRESSURE");
          return;
        }
        if (
          samples.length < LIMIT.sampleRate * LIMIT.minSpeechSeconds ||
          samples.length > (LIMIT.sampleRate * LIMIT.sentenceMs) / 1000
        ) {
          this.stop("VOICE_SENTENCE_LIMIT");
          return;
        }
        active.queue.push({
          samples,
          context: active.utterance ?? this.deps.context(active.binding),
        });
        active.utterance = undefined;
      }
      if (
        before !== active.phase ||
        result.segments.length ||
        active.displayedContext !== this.deps.context(active.binding).kind
      )
        this.emit();
      void this.pump(active);
    });
    active.tail = done.catch(() => {});
    try {
      await done;
    } catch (error) {
      if (this.active === active) this.stop(this.code(error));
      throw error;
    } finally {
      active.batches--;
    }
  }
  stopFor(owner: number, id: string, reason?: string): void {
    if (this.active?.owner === owner && this.active.id === id) this.stop(reason);
  }
  stop(reason = "stopped"): void {
    const active = this.active;
    if (!active) return;
    this.active = undefined;
    clearTimeout(active.timer);
    active.abort.abort();
    active.queue.length = 0;
    this.ended = { sessionId: active.binding.sessionId, reason };
    // Revocation is synchronous; resource retirement must complete before another listener starts.
    this.retiring = Promise.all([
      this.deps.service.releaseContinuous(active.owner, active.id),
      this.deps.vad.stop(),
    ]).then(() => undefined);
    void this.retiring.catch(() => {});
    this.emit();
  }
  /** Session/OS lifecycle callers never resume a previous listener, even after switching back. */
  reconcile(reason = "VOICE_IDENTITY"): void {
    const active = this.active;
    if (active && !this.deps.current(active.binding)) this.stop(reason);
    else if (active) this.emit();
  }
  async action(id: string, action: ContinuousVoiceAction): Promise<void> {
    const item = this.items.find((entry) => entry.snapshot.id === id);
    if (!item) return;
    const value = item.snapshot;
    if (action === "discard") {
      if (value.destination === "sending") throw new Error("VOICE_BUSY");
      this.items = this.items.filter((entry) => entry !== item);
    } else if (action === "save" && value.destination === "waiting") {
      value.destination = "draft";
    } else if (action === "acknowledge" && value.destination === "draft") {
      value.destination = "saved";
    } else if (action === "interrupt" && value.destination === "waiting") {
      const active = this.active;
      if (!active || active.id !== item.listeningId || !this.live(active))
        throw new Error("VOICE_IDENTITY");
      value.destination = "sending";
      this.emit();
      try {
        await this.deps.interrupt(item.binding);
        if (!this.live(active)) throw new Error("VOICE_IDENTITY");
        await this.deps.submit(item.binding, value.text);
        value.destination = "sent";
      } catch (error) {
        value.destination = "waiting";
        value.error = this.code(error);
      }
    }
    this.emit();
  }
  private live(active: Listening): boolean {
    if (this.active !== active || active.abort.signal.aborted) return false;
    if (!this.deps.current(active.binding)) {
      this.stop("VOICE_IDENTITY");
      return false;
    }
    return true;
  }
  private room(): boolean {
    if (this.items.length < LIMIT.inboxItems) return true;
    const complete = this.items.findIndex((item) =>
      ["sent", "feedback", "saved"].includes(item.snapshot.destination),
    );
    if (complete < 0) return false;
    this.items.splice(complete, 1);
    return true;
  }
  private async pump(active: Listening): Promise<void> {
    if (active.processing || !active.queue.length || !this.live(active)) return;
    active.processing = true;
    this.emit();
    try {
      while (this.live(active) && active.queue.length) {
        const sentence = active.queue.shift();
        if (!sentence) break;
        this.emit();
        const { id } = this.deps.service.begin(active.owner, active.id);
        const text = (
          await this.deps.service.transcribe(
            active.owner,
            id,
            encodeVoiceWav(sentence.samples, LIMIT.sampleRate),
          )
        ).trim();
        if (!this.live(active)) return;
        if (!text) continue;
        if (text.length > VOICE_LIMITS.textCharacters) throw new Error("VOICE_RESPONSE");
        if (!this.room()) throw new Error("VOICE_BACKPRESSURE");
        const item: Item = {
          binding: active.binding,
          listeningId: active.id,
          snapshot: {
            id: randomUUID(),
            sessionId: active.binding.sessionId,
            text,
            destination: "waiting",
          },
        };
        this.items.push(item);
        const current = this.deps.context(active.binding);
        const guide =
          sentence.context.kind === "guide" &&
          current.kind === "guide" &&
          sentence.context.guideId === current.guideId &&
          sentence.context.inputId === current.inputId;
        const idle = sentence.context.kind === "idle" && current.kind === "idle";
        this.emit();
        if (!guide && !idle) continue;
        item.snapshot.destination = "sending";
        this.emit();
        try {
          if (guide && current.kind === "guide")
            await this.deps.feedback(active.binding, current, text);
          else await this.deps.submit(active.binding, text);
          item.snapshot.destination = guide ? "feedback" : "sent";
        } catch (error) {
          item.snapshot.destination = "waiting";
          item.snapshot.error = this.code(error);
        }
        this.emit();
      }
    } catch (error) {
      if (this.active === active) this.stop(this.code(error));
    } finally {
      active.processing = false;
      if (this.active === active) this.emit();
    }
  }
  private watch(active: Listening): void {
    clearTimeout(active.timer);
    active.timer = setTimeout(() => {
      if (this.active === active) this.stop("VOICE_CAPTURE_LOST");
    }, LIMIT.captureTimeoutMs);
    active.timer.unref?.();
  }
  private code(error: unknown): string {
    return error instanceof Error && /^VOICE_[A-Z_]+$/.test(error.message)
      ? error.message
      : "VOICE_ENGINE";
  }
  private emit(): void {
    if (this.active) this.active.displayedContext = this.deps.context(this.active.binding).kind;
    this.revision++;
    this.deps.changed(this.snapshot());
  }
}
