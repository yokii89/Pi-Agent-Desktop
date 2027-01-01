import {
  isVoiceModelId,
  VOICE_LANGUAGES,
  VOICE_LIMITS,
  type VoiceAudio,
  type VoiceLanguage,
} from "../../shared/voice";
import { decodeVoiceWav } from "./audio";
import { offlineRecognizerConfig } from "./offlineConfig";

interface Stream {
  acceptWaveform(wave: { sampleRate: number; samples: Float32Array }): void;
}
interface Recognizer {
  createStream(): Stream;
  decode(stream: Stream): void;
  getResult(stream: Stream): { text: string };
}
interface NativeSpeech {
  OfflineRecognizer: new (config: ReturnType<typeof offlineRecognizerConfig>) => Recognizer;
}
interface SpeechMessage {
  id: string;
  model: unknown;
  language: unknown;
  directory: string;
  audio: VoiceAudio;
}

// This entrypoint is loaded only by the dedicated speech utilityProcess. No SDK, network or credentials.
const port = process.parentPort;
if (!port) throw new Error("Speech worker requires an inherited parent port");
let recognizer: Recognizer | undefined;
let identity = "";
port.on("message", (event: { data: SpeechMessage }) => {
  const request = event.data;
  try {
    if (
      !request ||
      typeof request.id !== "string" ||
      request.id.length > 128 ||
      !isVoiceModelId(request.model) ||
      !VOICE_LANGUAGES.some((l) => l === request.language) ||
      typeof request.directory !== "string"
    )
      throw new Error("VOICE_ENGINE");
    const config = offlineRecognizerConfig(
      request.model,
      request.directory,
      request.language as VoiceLanguage,
    );
    const key = `${request.model}:${request.language}:${request.directory}`;
    if (!recognizer || identity !== key) {
      const native: NativeSpeech = require("sherpa-onnx-node");
      recognizer = new native.OfflineRecognizer(config);
      identity = key;
    }
    const wave = decodeVoiceWav(request.audio);
    const stream = recognizer.createStream();
    stream.acceptWaveform(wave);
    recognizer.decode(stream);
    const { text } = recognizer.getResult(stream);
    if (typeof text !== "string" || text.length > VOICE_LIMITS.textCharacters)
      throw new Error("VOICE_ENGINE");
    port.postMessage({ id: request.id, ok: true, text: text.trim() });
  } catch {
    port.postMessage({ id: request?.id, ok: false, error: "VOICE_ENGINE" });
  }
});
port.postMessage({ ready: true });
