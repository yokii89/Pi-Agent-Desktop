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
import type { VoiceAudioBuffer } from "./audioSpool";
import { isVoicePcmBatch } from "./pcmValidation";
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
interface Expression {
  context: ContinuousVoiceState;
  text: string;
}
interface Sentence {
  audio?: string;
  expression: Expression;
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
  work?: Promise<void>;
  closing?: boolean;
  flushing?: boolean;
  displayedContext: ContinuousVoiceContext;
  silenceSamples: number;
  utterance?: Expression;
  expressions: Set<Expression>;
  audio?: VoiceAudioBuffer;
  timer?: ReturnType<typeof setTimeout>;
}
interface Item {
  snapshot: ContinuousVoiceItem;
  binding: ContinuousVoiceBinding;
}
interface Dependencies {
  service: Pick<VoiceService, "reserveContinuous" | "releaseContinuous" | "begin" | "transcribe">;
  vad: Pick<VoiceVadRuntime, "start" | "accept" | "flush" | "stop">;
  model: () => Promise<string>;
  audio: () => Promise<VoiceAudioBuffer>;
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
  private starting?: ContinuousVoiceBinding;
  private startEpoch = 0;
  private actionEpoch = 0;
  private delivery?: ContinuousVoiceBinding;
  constructor(private readonly deps: Dependencies) {}

  snapshot(): ContinuousVoiceSnapshot {
    const active = this.active;
    const sending = this.sending();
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
              pending: active.queue.filter((part) => part.audio).length,
              finishing: active.closing,
              transcript:
                active.utterance?.text || [...active.expressions].find((entry) => entry.text)?.text,
            },
          }
        : {}),
      ...(this.ended ? { ended: { ...this.ended } } : {}),
      items: this.items.map((item) => {
        const available =
          item.snapshot.destination === "waiting" && !sending && this.deps.current(item.binding);
        const idle = available && this.deps.context(item.binding).kind === "idle";
        return { ...item.snapshot, canSend: !!idle, canInterrupt: !!available && !idle };
      }),
    };
  }
  async start(owner: number, sessionId: string): Promise<ContinuousVoiceSnapshot> {
    if (this.active || this.starting) throw new Error("VOICE_BUSY");
    const binding = this.deps.bind(sessionId);
    this.starting = binding;
    const epoch = this.startEpoch;
    let active: Listening | undefined;
    try {
      await this.retiring;
      if (epoch !== this.startEpoch || !this.deps.current(binding))
        throw new Error("VOICE_CANCELLED");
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
        silenceSamples: 0,
        expressions: new Set(),
      };
      this.active = active;
      this.ended = undefined;
      this.watch(active);
      this.emit();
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
      active.phase = "listening";
      this.watch(active);
      this.emit();
      return this.snapshot();
    } catch (error) {
      if (active && this.active === active) this.stop(this.code(error));
      throw error;
    } finally {
      this.starting = undefined;
    }
  }
  /** Duplicated acknowledged batches never create a second segment. Gaps fail closed. */
  async batch(owner: number, request: ContinuousVoiceBatch): Promise<void> {
    const active = this.active;
    if (
      !active ||
      active.id !== request.id ||
      active.owner !== owner ||
      active.flushing ||
      !this.live(active)
    )
      throw new Error("VOICE_CANCELLED");
    if (
      !Number.isSafeInteger(request.sequence) ||
      request.sequence < 1 ||
      !isVoicePcmBatch(request.samples)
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
      if ((result.speech || result.segments.length) && !active.utterance) {
        active.utterance = { context: this.deps.context(active.binding), text: "" };
        active.expressions.add(active.utterance);
      }
      const before = active.phase;
      active.phase = result.speech ? "speaking" : "listening";
      active.silenceSamples = result.speech ? 0 : active.silenceSamples + request.samples.length;
      for (const samples of result.segments) {
        if (!samples.length || samples.length > (LIMIT.sampleRate * LIMIT.sentenceMs) / 1000) {
          this.stop("VOICE_SENTENCE_LIMIT");
          return;
        }
        if (!active.audio || !active.utterance) throw new Error("VOICE_AUDIO");
        const audio = await active.audio.write(samples);
        if (!this.live(active)) return;
        active.queue.push({ audio, expression: active.utterance });
      }
      // A short pause or native size split only schedules recognition. A longer pause closes input.
      if (
        active.utterance &&
        active.silenceSamples >= LIMIT.sampleRate * LIMIT.utteranceSilenceSeconds
      ) {
        active.queue.push({ expression: active.utterance });
        active.utterance = undefined;
      }
      if (
        before !== active.phase ||
        result.segments.length ||
        active.displayedContext !== this.deps.context(active.binding).kind
      )
        this.emit();
      if (active.queue.length) void this.pump(active);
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
  closeFor(owner: number, id: string): void {
    if (this.active?.owner === owner && this.active.id === id) this.close();
  }
  close(): void {
    const active = this.active;
    if (!active || active.closing) return;
    if (active.phase === "preparing") {
      this.stop();
      return;
    }
    active.closing = true;
    this.emit();
  }
  async finishFor(owner: number, id: string): Promise<void> {
    const active = this.active;
    if (!active || active.owner !== owner || active.id !== id || !active.closing || active.flushing)
      return;
    active.flushing = true;
    clearTimeout(active.timer);
    try {
      await active.tail;
      if (!this.live(active)) return;
      const result = await this.deps.vad.flush();
      if (!this.live(active) || !active.audio) return;
      if (result.segments.length && !active.utterance) {
        active.utterance = { context: this.deps.context(active.binding), text: "" };
        active.expressions.add(active.utterance);
      }
      for (const samples of result.segments) {
        const audio = await active.audio.write(samples);
        if (!this.live(active)) return;
        if (active.utterance) active.queue.push({ audio, expression: active.utterance });
      }
      if (active.utterance) {
        active.queue.push({ expression: active.utterance });
        active.utterance = undefined;
      }
      while (this.live(active) && (active.queue.length || active.work)) await this.pump(active);
      if (this.live(active)) this.stop();
    } catch (error) {
      if (this.active === active) this.stop(this.code(error));
      throw error;
    }
  }
  stop(reason = "stopped"): void {
    this.startEpoch++;
    this.actionEpoch++;
    const active = this.active;
    if (!active) return;
    this.active = undefined;
    clearTimeout(active.timer);
    active.abort.abort();
    for (const expression of active.expressions) {
      if (!expression.text) continue;
      this.room();
      this.items.push({
        binding: active.binding,
        snapshot: {
          id: randomUUID(),
          sessionId: active.binding.sessionId,
          text: expression.text,
          destination: "waiting",
        },
      });
    }
    active.expressions.clear();
    active.queue.length = 0;
    this.ended = { sessionId: active.binding.sessionId, reason };
    // Revocation is synchronous; resource retirement must complete before another listener starts.
    this.retiring = Promise.all([
      this.deps.service.releaseContinuous(active.owner, active.id),
      this.deps.vad.stop(),
      active.tail,
      active.work,
    ])
      .then(() => undefined)
      .finally(() => active.audio?.dispose());
    void this.retiring.catch(() => {});
    this.emit();
  }
  dispose(): Promise<void> {
    this.stop();
    return this.retiring;
  }
  /** Session/OS lifecycle callers never resume a previous listener, even after switching back. */
  reconcile(reason = "VOICE_IDENTITY"): void {
    const active = this.active;
    if (this.starting && !this.deps.current(this.starting)) this.startEpoch++;
    if (this.delivery && !this.deps.current(this.delivery)) this.actionEpoch++;
    if (active && !this.deps.current(active.binding)) this.stop(reason);
    else if (active || this.items.length) this.emit();
  }
  viewing(sessionId: string | null): void {
    if (
      (this.starting && this.starting.sessionId !== sessionId) ||
      (this.active && this.active.binding.sessionId !== sessionId) ||
      (this.delivery && this.delivery.sessionId !== sessionId)
    )
      this.stop("VOICE_IDENTITY");
    this.reconcile();
  }
  tracks(sessionId: string): boolean {
    return (
      this.starting?.sessionId === sessionId ||
      this.active?.binding.sessionId === sessionId ||
      this.delivery?.sessionId === sessionId ||
      this.items.some((item) => item.binding.sessionId === sessionId)
    );
  }
  invalidate(sessionId: string, reason = "VOICE_IDENTITY"): void {
    if (this.starting?.sessionId === sessionId || this.active?.binding.sessionId === sessionId) {
      this.stop(reason);
    } else {
      if (this.delivery?.sessionId === sessionId) this.actionEpoch++;
      this.emit();
    }
  }
  async action(id: string, action: ContinuousVoiceAction, text?: string): Promise<void> {
    const item = this.items.find((entry) => entry.snapshot.id === id);
    if (!item) return;
    const value = item.snapshot;
    if (
      text !== undefined &&
      (typeof text !== "string" ||
        text.length >
          Math.max(VOICE_LIMITS.textCharacters, value.text.length + VOICE_LIMITS.textCharacters))
    )
      throw new Error("VOICE_RESPONSE");
    if (action === "discard") {
      if (value.destination === "sending") throw new Error("VOICE_BUSY");
      this.items = this.items.filter((entry) => entry !== item);
    } else if (action === "acknowledge" && value.destination === "draft") {
      value.destination = "saved";
    } else if (
      value.destination === "waiting" &&
      ["edit", "save", "send", "interrupt"].includes(action)
    ) {
      const deliver = action === "send" || action === "interrupt";
      if (deliver) {
        if (this.sending()) throw new Error("VOICE_BUSY");
        if (!this.deps.current(item.binding)) throw new Error("VOICE_IDENTITY");
      }
      if (action !== "edit" && !(text ?? value.text).trim()) throw new Error("VOICE_RESPONSE");
      if (text !== undefined) value.text = text;
      value.error = undefined;
      if (!deliver) {
        if (action === "save") value.destination = "draft";
        this.emit();
        return;
      }
      const idle = this.deps.context(item.binding).kind === "idle";
      if (action === "send" && !idle) {
        value.error = "VOICE_SESSION_BUSY";
        this.emit();
        return;
      }
      const epoch = this.actionEpoch;
      this.delivery = item.binding;
      value.destination = "sending";
      this.emit();
      try {
        if (!idle) await this.deps.interrupt(item.binding);
        if (this.actionEpoch !== epoch || !this.deps.current(item.binding))
          throw new Error("VOICE_IDENTITY");
        await this.deps.submit(item.binding, value.text.trim());
        value.destination = "sent";
      } catch (error) {
        value.destination = "waiting";
        value.error = this.code(error);
      } finally {
        this.delivery = undefined;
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
    if (complete < 0) return true;
    this.items.splice(complete, 1);
    return true;
  }
  private sending(): boolean {
    return !!this.delivery || this.items.some((item) => item.snapshot.destination === "sending");
  }
  private pump(active: Listening): Promise<void> {
    if (active.work) return active.work;
    active.work = this.process(active).finally(() => {
      active.work = undefined;
      if (this.live(active) && active.queue.length) void this.pump(active);
    });
    return active.work;
  }
  private async process(active: Listening): Promise<void> {
    if (active.processing || !active.queue.length || !this.live(active)) return;
    active.processing = true;
    this.emit();
    try {
      while (this.live(active) && active.queue.length) {
        const sentence = active.queue.shift();
        if (!sentence) break;
        this.emit();
        if (sentence.audio && active.audio) {
          try {
            const audio = await active.audio.read(sentence.audio);
            if (!this.live(active)) return;
            const { id } = this.deps.service.begin(active.owner, active.id);
            const part = (await this.deps.service.transcribe(active.owner, id, audio)).trim();
            if (!this.live(active)) return;
            if (part.length > VOICE_LIMITS.textCharacters) throw new Error("VOICE_RESPONSE");
            if (part) sentence.expression.text += `${sentence.expression.text ? " " : ""}${part}`;
          } finally {
            await active.audio.remove(sentence.audio);
          }
          continue;
        }
        const text = sentence.expression.text;
        if (!this.live(active)) return;
        active.expressions.delete(sentence.expression);
        if (!text) continue;
        if (!this.room()) throw new Error("VOICE_BACKPRESSURE");
        const item: Item = {
          binding: active.binding,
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
          sentence.expression.context.kind === "guide" &&
          current.kind === "guide" &&
          sentence.expression.context.guideId === current.guideId &&
          sentence.expression.context.inputId === current.inputId;
        const idle = sentence.expression.context.kind === "idle" && current.kind === "idle";
        this.emit();
        if (active.closing || this.sending() || (!guide && !idle)) continue;
        this.delivery = active.binding;
        item.snapshot.destination = "sending";
        this.emit();
        try {
          if (!this.live(active)) throw new Error("VOICE_IDENTITY");
          if (guide && current.kind === "guide")
            await this.deps.feedback(active.binding, current, text);
          else await this.deps.submit(active.binding, text);
          item.snapshot.destination = guide ? "feedback" : "sent";
        } catch (error) {
          item.snapshot.destination = "waiting";
          item.snapshot.error = this.code(error);
        } finally {
          this.delivery = undefined;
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
    if (active.timer) {
      active.timer.refresh();
      return;
    }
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
