import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";
import { type VoiceActivityDetector, VoiceVadSegmenter } from "./vadSegmentation";

interface VadMessage {
  sequence: number;
  model?: string;
  samples?: Float32Array;
  flush?: boolean;
}
const port = process.parentPort;
if (!port) throw new Error("VAD requires an inherited parent port");
let segmenter: VoiceVadSegmenter | undefined;
// Native detection is isolated from Electron and the independently cancellable STT worker.
port.on("message", (event: { data: VadMessage }) => {
  const request = event.data;
  try {
    if (request.model && !segmenter) {
      const native = require("sherpa-onnx-node") as {
        Vad: new (config: object, bufferSeconds: number) => VoiceActivityDetector;
      };
      segmenter = new VoiceVadSegmenter(
        new native.Vad(
          {
            sileroVad: {
              model: request.model,
              threshold: LIMIT.threshold,
              minSilenceDuration: LIMIT.silenceSeconds,
              minSpeechDuration: LIMIT.minSpeechSeconds,
              maxSpeechDuration: LIMIT.sentenceMs / 1000,
              windowSize: 512,
            },
            sampleRate: LIMIT.sampleRate,
            numThreads: 1,
            provider: "cpu",
            debug: 0,
          },
          30,
        ),
      );
      port.postMessage({
        sequence: request.sequence,
        ok: true,
        speech: false,
        segments: [],
        ranges: [],
      });
      return;
    }
    if (!segmenter || (!request.flush && !(request.samples instanceof Float32Array)))
      throw new Error("VOICE_AUDIO");
    const result = request.flush
      ? segmenter.flush()
      : segmenter.accept(request.samples as Float32Array);
    port.postMessage({ sequence: request.sequence, ok: true, ...result });
  } catch {
    port.postMessage({ sequence: request?.sequence, ok: false, error: "VOICE_VAD" });
  }
});
