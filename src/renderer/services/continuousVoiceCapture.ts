import {
  type ContinuousVoiceSnapshot,
  CONTINUOUS_VOICE_LIMITS as LIMIT,
} from "../../shared/continuousVoice";
import workletUrl from "./continuousAudioWorklet?worker&url";
import { continuousVoiceService } from "./continuousVoiceService";

interface Capture {
  id: string;
  sequence: number;
  pending: number;
  stream?: MediaStream;
  context?: AudioContext;
  node?: AudioWorkletNode;
  source?: MediaStreamAudioSourceNode;
  mute?: GainNode;
  deviceChanged?: () => void;
}
/** Main-window collector. Revocation stops tracks synchronously, including late getUserMedia results. */
export class ContinuousVoiceCapture {
  private capture?: Capture;
  constructor(private readonly failed: (error: unknown) => void) {}
  receive(snapshot: ContinuousVoiceSnapshot): void {
    const listening = snapshot.listening;
    if (this.capture && this.capture.id !== listening?.id) this.dispose(false);
    if (!listening || listening.phase === "preparing" || this.capture) return;
    const capture: Capture = { id: listening.id, sequence: 0, pending: 0 };
    this.capture = capture;
    void this.start(capture).catch((error) => {
      if (this.capture === capture) {
        this.failed(error);
        this.dispose(true, "VOICE_MICROPHONE");
      }
    });
  }
  private async start(capture: Capture): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        sampleRate: LIMIT.sampleRate,
        echoCancellation: true,
        noiseSuppression: true,
      },
      video: false,
    });
    if (this.capture !== capture) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    capture.stream = stream;
    const context = new AudioContext({ sampleRate: LIMIT.sampleRate });
    capture.context = context;
    if (context.sampleRate !== LIMIT.sampleRate) throw new Error("VOICE_MICROPHONE");
    await context.audioWorklet.addModule(workletUrl);
    if (this.capture !== capture) return;
    const node = new AudioWorkletNode(context, "pidesk-continuous-audio", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    capture.node = node;
    const fail = (error: unknown = new Error("VOICE_MICROPHONE")) => {
      if (this.capture !== capture) return;
      this.failed(error);
      this.dispose(
        true,
        error instanceof Error && error.message === "VOICE_BACKPRESSURE"
          ? "VOICE_BACKPRESSURE"
          : "VOICE_MICROPHONE",
      );
    };
    node.onprocessorerror = () => fail();
    node.port.onmessage = (event: MessageEvent<unknown>) => {
      if (this.capture !== capture) return;
      if (!(event.data instanceof Float32Array)) {
        fail(new Error("VOICE_BACKPRESSURE"));
        return;
      }
      if (capture.pending >= LIMIT.inFlightBatches) {
        fail(new Error("VOICE_BACKPRESSURE"));
        return;
      }
      capture.pending++;
      void continuousVoiceService
        .batch({
          id: capture.id,
          sequence: ++capture.sequence,
          samples: event.data,
        })
        .catch(fail)
        .finally(() => {
          capture.pending--;
          if (this.capture === capture) node.port.postMessage("ack");
        });
    };
    const source = context.createMediaStreamSource(stream);
    capture.source = source;
    const mute = context.createGain();
    capture.mute = mute;
    mute.gain.value = 0;
    source.connect(node).connect(mute).connect(context.destination);
    for (const track of stream.getAudioTracks()) {
      track.addEventListener("ended", () => fail(), { once: true });
      track.addEventListener("mute", () => fail(), { once: true });
    }
    capture.deviceChanged = () => fail();
    navigator.mediaDevices.addEventListener("devicechange", capture.deviceChanged);
    await context.resume();
  }
  dispose(notify = true, error?: "VOICE_MICROPHONE" | "VOICE_BACKPRESSURE"): void {
    const capture = this.capture;
    if (!capture) return;
    this.capture = undefined;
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
    if (notify) void continuousVoiceService.stop(capture.id, error).catch(() => {});
  }
}
