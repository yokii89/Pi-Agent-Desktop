import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";

export interface VoiceActivityDetector {
  acceptWaveform(samples: Float32Array): void;
  isDetected(): boolean;
  isEmpty(): boolean;
  pop(): void;
  flush(): void;
  reset(): void;
}
export interface VoiceSampleRange {
  sequence: number;
  start: number;
  end: number;
}
export interface VoiceWindowResult {
  speech: boolean;
  segments: Float32Array[];
  ranges: VoiceSampleRange[];
}

/** Own raw sample boundaries: detector flush/reset must never discard a partial inference frame. */
export class VoiceVadSegmenter {
  private readonly limit = (LIMIT.sampleRate * LIMIT.segmentMs) / 1000;
  private readonly preroll = Math.ceil(LIMIT.sampleRate * 0.5);
  private readonly buffer = new Float32Array(this.limit + LIMIT.batchSamples);
  private length = 0;
  private start = 0;
  private total = 0;
  private sequence = 0;
  private voiced = false;
  private continuing = false;
  constructor(private readonly detector: VoiceActivityDetector) {}
  accept(samples: Float32Array): VoiceWindowResult {
    if (!samples.length || samples.length > LIMIT.batchSamples) throw new Error("VOICE_AUDIO");
    this.buffer.set(samples, this.length);
    this.length += samples.length;
    this.total += samples.length;
    this.detector.acceptWaveform(samples);
    const speech = this.detector.isDetected();
    const ended = this.drain();
    this.voiced ||= speech || ended;
    const split = this.length >= this.limit && (this.voiced || this.continuing);
    // Allow a reset detector to warm up while retaining the beginning of the next window.
    const quietContinuation = this.continuing && !speech && this.length >= LIMIT.sampleRate;
    if (ended || split || quietContinuation) {
      const result = this.take(speech);
      if (split) {
        this.detector.flush();
        this.drain();
        this.detector.reset();
        this.continuing = true;
      }
      return result;
    }
    if (!this.voiced && !this.continuing && this.length > this.preroll) {
      this.buffer.copyWithin(0, this.length - this.preroll, this.length);
      this.length = this.preroll;
      this.start = this.total - this.length;
    }
    return { speech, segments: [], ranges: [] };
  }
  flush(): VoiceWindowResult {
    this.detector.flush();
    const ended = this.drain();
    this.voiced ||= ended;
    return this.take(false);
  }
  private drain(): boolean {
    let ended = false;
    while (!this.detector.isEmpty()) {
      ended = true;
      this.detector.pop();
    }
    return ended;
  }
  private take(speech: boolean): VoiceWindowResult {
    const result: VoiceWindowResult = { speech, segments: [], ranges: [] };
    if (this.length && (this.voiced || this.continuing)) {
      result.segments.push(this.buffer.slice(0, this.length));
      result.ranges.push({
        sequence: ++this.sequence,
        start: this.start,
        end: this.start + this.length,
      });
    }
    this.length = 0;
    this.start = this.total;
    this.voiced = false;
    this.continuing = false;
    return result;
  }
}
