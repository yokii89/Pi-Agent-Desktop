import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";

interface Detector {
  acceptWaveform(samples: Float32Array): void;
  isDetected(): boolean;
  isEmpty(): boolean;
  front(copy: boolean): { samples: Float32Array };
  pop(): void;
}
interface VadMessage {
  sequence: number;
  model?: string;
  samples?: Float32Array;
}
const port = process.parentPort;
if (!port) throw new Error("VAD requires an inherited parent port");
let detector: Detector | undefined;
let speechSamples = 0;
// Native inference is isolated from both Electron and the independently cancellable STT worker.
port.on("message", (event: { data: VadMessage }) => {
  const request = event.data;
  try {
    if (request.model && !detector) {
      const native = require("sherpa-onnx-node") as {
        Vad: new (config: object, bufferSeconds: number) => Detector;
      };
      detector = new native.Vad(
        {
          sileroVad: {
            model: request.model,
            threshold: LIMIT.threshold,
            minSilenceDuration: LIMIT.silenceSeconds,
            minSpeechDuration: LIMIT.minSpeechSeconds,
            maxSpeechDuration: 30,
            windowSize: 512,
          },
          sampleRate: LIMIT.sampleRate,
          numThreads: 1,
          provider: "cpu",
          debug: 0,
        },
        30,
      );
      port.postMessage({ sequence: request.sequence, ok: true, speech: false, segments: [] });
      return;
    }
    if (
      !detector ||
      !(request.samples instanceof Float32Array) ||
      request.samples.length !== LIMIT.batchSamples
    )
      throw new Error("VOICE_AUDIO");
    detector.acceptWaveform(request.samples);
    const speech = detector.isDetected();
    speechSamples = speech ? speechSamples + request.samples.length : 0;
    if (speechSamples > (LIMIT.sentenceMs / 1000) * LIMIT.sampleRate)
      throw new Error("VOICE_SENTENCE_LIMIT");
    const segments: Float32Array[] = [];
    while (!detector.isEmpty()) {
      const samples = detector.front(false).samples;
      if (samples.length > (LIMIT.sentenceMs / 1000) * LIMIT.sampleRate)
        throw new Error("VOICE_SENTENCE_LIMIT");
      segments.push(new Float32Array(samples));
      detector.pop();
      speechSamples = 0;
    }
    port.postMessage({ sequence: request.sequence, ok: true, speech, segments });
  } catch (error) {
    port.postMessage({
      sequence: request?.sequence,
      ok: false,
      error:
        error instanceof Error && error.message === "VOICE_SENTENCE_LIMIT"
          ? error.message
          : "VOICE_VAD",
    });
  }
});
