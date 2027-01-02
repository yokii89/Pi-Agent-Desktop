import { writeSync } from "node:fs";
import {
  isVoiceModelId,
  VOICE_LANGUAGES,
  VOICE_LIMITS,
  type VoiceAudio,
  type VoiceLanguage,
} from "../../shared/voice";
import { decodeVoiceWav } from "./audio";
import { cudaCompletionMarker } from "./cudaGuard";
import { offlineRecognizerConfig } from "./offlineConfig";
import { createSpeechRecognizer, type SpeechRecognizer } from "./offlineRecognizer";

type SpeechMessage = {
  id: string;
  model: unknown;
  language: unknown;
  directory: string;
} & ({ initialize: true } | { initialize?: false; audio: VoiceAudio });

// This entrypoint is loaded only by the dedicated speech utilityProcess. No SDK, network or credentials.
const port = process.parentPort;
if (!port) throw new Error("Speech worker requires an inherited parent port");
let recognizer: SpeechRecognizer | undefined;
let identity = "";
port.on("message", (event: { data: SpeechMessage }) => {
  const request = event.data;
  const cpuFallback = process.env.PIDESK_SPEECH_CPU_FALLBACK === "1";
  const cuda = request?.model === "whisper:small-cuda" && !cpuFallback;
  let reply: { id: string; ok: boolean; text?: string; error?: string };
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
      cpuFallback,
    );
    const key = `${request.model}:${request.language}:${request.directory}`;
    if (!recognizer || identity !== key) {
      recognizer = createSpeechRecognizer(config, request.directory, cuda);
      identity = key;
    }
    let text = "";
    if (!request.initialize) {
      const wave = decodeVoiceWav(request.audio);
      const stream = recognizer.createStream();
      stream.acceptWaveform(wave);
      recognizer.decode(stream);
      text = recognizer.getResult(stream).text;
    }
    if (typeof text !== "string" || text.length > VOICE_LIMITS.textCharacters)
      throw new Error("VOICE_ENGINE");
    reply = { id: request.id, ok: true, text: text.trim() };
  } catch {
    reply = { id: request?.id, ok: false, error: cuda ? "VOICE_GPU" : "VOICE_ENGINE" };
  }
  if (cuda) writeSync(2, `\n${cudaCompletionMarker(request.id)}\n`);
  port.postMessage(reply);
});
port.postMessage({ ready: true });
