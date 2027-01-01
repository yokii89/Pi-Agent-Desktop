import {
  type ContinuousVoiceBatch,
  CONTINUOUS_VOICE_LIMITS as LIMIT,
} from "../../shared/continuousVoice";
import { VOICE_LIMITS } from "../../shared/voice";
import workletUrl from "./continuousAudioWorklet?worker&url";

interface Capture {
  id: string;
  sequence: number;
  pending: Set<Promise<void>>;
  finishing: boolean;
  stream?: MediaStream;
  context?: AudioContext;
  node?: AudioWorkletNode;
  source?: MediaStreamAudioSourceNode;
  mute?: GainNode;
  deviceChanged?: () => void;
  abort?: () => void;
  flushed?: () => void;
  rejected?: (error: Error) => void;
  failure?: Error;
}

/** Bounded PCM transport shared by manual dictation and opt-in automatic input. */
export class PcmVoiceCapture {
  private capture?: Capture;
  constructor(
    private readonly batch: (request: ContinuousVoiceBatch) => Promise<void>,
    private readonly failed: (error: unknown) => void,
  ) {}
  async start(id: string, signal?: AbortSignal): Promise<MediaStream> {
    this.cancel();
    const capture: Capture = { id, sequence: 0, pending: new Set(), finishing: false };
    this.capture = capture;
    const abort = () => {
      if (this.capture === capture) this.cancel();
    };
    capture.abort = () => signal?.removeEventListener("abort", abort);
    signal?.addEventListener("abort", abort, { once: true });
    const live = () => {
      if (this.capture !== capture || signal?.aborted) throw new Error("VOICE_CANCELLED");
    };
    const fail = (error: unknown = new Error("VOICE_MICROPHONE")) => {
      if (this.capture !== capture) return;
      if (capture.finishing) {
        capture.failure = error instanceof Error ? error : new Error("VOICE_MICROPHONE");
        capture.rejected?.(capture.failure);
        return;
      }
      this.cancel();
      this.failed(error);
    };
    try {
      live();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: LIMIT.sampleRate,
          echoCancellation: true,
          noiseSuppression: true,
        },
        video: false,
      });
      if (this.capture !== capture || signal?.aborted) {
        for (const track of stream.getTracks()) track.stop();
        throw new Error("VOICE_CANCELLED");
      }
      capture.stream = stream;
      const context = new AudioContext({ sampleRate: LIMIT.sampleRate });
      capture.context = context;
      if (context.sampleRate !== LIMIT.sampleRate) throw new Error("VOICE_MICROPHONE");
      await context.audioWorklet.addModule(workletUrl);
      live();
      const node = new AudioWorkletNode(context, "pidesk-continuous-audio", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      capture.node = node;
      node.onprocessorerror = () => fail();
      const send = (samples: Float32Array) => {
        if (!samples.length) return;
        if (samples.length > LIMIT.batchSamples || capture.pending.size >= LIMIT.inFlightBatches)
          throw new Error("VOICE_BACKPRESSURE");
        const done = this.batch({ id, sequence: ++capture.sequence, samples });
        capture.pending.add(done);
        void done.then(
          () => {
            capture.pending.delete(done);
            if (this.capture === capture) node.port.postMessage("ack");
          },
          (error) => {
            capture.pending.delete(done);
            capture.rejected?.(error instanceof Error ? error : new Error("VOICE_MICROPHONE"));
            fail(error);
          },
        );
      };
      node.port.onmessage = (event: MessageEvent<unknown>) => {
        if (this.capture !== capture) return;
        try {
          if (event.data instanceof Float32Array) send(event.data);
          else if (
            event.data &&
            typeof event.data === "object" &&
            "finished" in event.data &&
            "samples" in event.data &&
            event.data.samples instanceof Float32Array &&
            capture.finishing
          ) {
            const samples = event.data.samples;
            void Promise.all([...capture.pending])
              .then(() => {
                if (this.capture !== capture) return;
                if (capture.failure) throw capture.failure;
                send(samples);
                capture.flushed?.();
              })
              .catch(fail);
          } else throw new Error("VOICE_BACKPRESSURE");
        } catch (error) {
          capture.rejected?.(error instanceof Error ? error : new Error("VOICE_MICROPHONE"));
          fail(error);
        }
      };
      const source = context.createMediaStreamSource(stream);
      capture.source = source;
      const mute = context.createGain();
      capture.mute = mute;
      mute.gain.value = 0;
      source.connect(node).connect(mute).connect(context.destination);
      for (const track of stream.getAudioTracks()) {
        track.addEventListener(
          "ended",
          () => {
            if (!capture.finishing) fail();
          },
          { once: true },
        );
        track.addEventListener(
          "mute",
          () => {
            if (!capture.finishing) fail();
          },
          { once: true },
        );
      }
      capture.deviceChanged = () => fail();
      navigator.mediaDevices.addEventListener("devicechange", capture.deviceChanged);
      await context.resume();
      live();
      return stream;
    } catch (error) {
      if (this.capture === capture) this.cancel();
      throw error;
    }
  }
  /** Tracks stop before the first await; the worklet then drains its final partial batch. */
  async finish(): Promise<void> {
    const capture = this.capture;
    if (!capture?.node || capture.finishing) throw new Error("VOICE_CANCELLED");
    capture.finishing = true;
    for (const track of capture.stream?.getTracks() ?? []) track.stop();
    capture.source?.disconnect();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        capture.flushed = resolve;
        capture.rejected = reject;
        timer = setTimeout(() => reject(new Error("VOICE_TIMEOUT")), VOICE_LIMITS.encodingMs);
        capture.node?.port.postMessage("finish");
      });
      await Promise.all(capture.pending);
      if (capture.failure) throw capture.failure;
      if (this.capture !== capture) throw new Error("VOICE_CANCELLED");
    } finally {
      clearTimeout(timer);
      if (this.capture === capture) this.cancel();
    }
  }
  cancel(): void {
    const capture = this.capture;
    if (!capture) return;
    this.capture = undefined;
    capture.abort?.();
    capture.rejected?.(new Error("VOICE_CANCELLED"));
    for (const track of capture.stream?.getTracks() ?? []) track.stop();
    if (capture.deviceChanged)
      navigator.mediaDevices.removeEventListener("devicechange", capture.deviceChanged);
    if (capture.node) {
      capture.node.port.onmessage = null;
      capture.node.port.close();
      capture.node.disconnect();
    }
    capture.source?.disconnect();
    capture.mute?.disconnect();
    void capture.context?.close().catch(() => {});
  }
}
