import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

/** Audio rendering thread: one bounded transport batch, no speech decisions or message delivery. */
class ContinuousAudioProcessor extends AudioWorkletProcessor {
  private samples = new Float32Array(LIMIT.batchSamples);
  private offset = 0;
  private pending = 0;
  private finished = false;
  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent) => {
      if (event.data === "ack" && this.pending > 0) this.pending--;
      if (event.data === "finish" && !this.finished) {
        this.finished = true;
        const samples = this.samples.slice(0, this.offset);
        this.port.postMessage({ finished: true, samples }, [samples.buffer]);
        this.offset = 0;
      }
    };
  }
  process(inputs: Float32Array[][]): boolean {
    if (this.finished) return true;
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (const value of input) {
      this.samples[this.offset++] = Math.max(-1, Math.min(1, value));
      if (this.offset === this.samples.length) {
        if (this.pending >= LIMIT.inFlightBatches) {
          this.port.postMessage({ error: "VOICE_BACKPRESSURE" });
          return false;
        }
        this.pending++;
        this.port.postMessage(this.samples, [this.samples.buffer]);
        this.samples = new Float32Array(LIMIT.batchSamples);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("pidesk-continuous-audio", ContinuousAudioProcessor);
