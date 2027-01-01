import {
  VOICE_LANGUAGES,
  VOICE_LIMITS,
  type VoiceAudio,
  type VoiceTranscriptionConfig,
} from "../../shared/voice";
import { validateVoiceAudio } from "./audio";

/** An explicitly configured endpoint; no discovery or fallback provider. */
export function voiceEndpoint(value: string): URL {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname))
    )
  )
    throw new Error("Invalid transcription endpoint");
  return url;
}

/** Main-process-only multipart STT. Credentials and audio never enter diagnostics. */
export async function transcribeVoice(
  config: VoiceTranscriptionConfig,
  audio: VoiceAudio,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const url = voiceEndpoint(config.endpoint);
  if (
    !config.model.trim() ||
    config.model.length > 128 ||
    /[\r\n]/.test(config.model) ||
    (config.language !== undefined &&
      !VOICE_LANGUAGES.some((language) => language !== "auto" && language === config.language)) ||
    (config.apiKey !== undefined && /[\r\n]/.test(config.apiKey))
  )
    throw new Error("Invalid transcription configuration");
  const filename = validateVoiceAudio(audio);
  const timeout = AbortSignal.timeout(VOICE_LIMITS.transcriptionMs);
  const combined = AbortSignal.any([signal, timeout]);
  combined.throwIfAborted();
  const body = new FormData();
  body.append("model", config.model);
  body.append("response_format", "json");
  if (config.language) body.append("language", config.language);
  body.append("file", new Blob([new Uint8Array(audio.bytes)], { type: audio.mimeType }), filename);
  try {
    const response = await fetcher(url, {
      method: "POST",
      body,
      redirect: "error",
      signal: combined,
      headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {},
    });
    combined.throwIfAborted();
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("Transcription request failed");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        combined.throwIfAborted();
        if (done) break;
        length += value.byteLength;
        if (length > VOICE_LIMITS.responseBytes)
          throw new Error("Transcription response too large");
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (
      !value ||
      typeof value !== "object" ||
      !("text" in value) ||
      typeof value.text !== "string" ||
      value.text.length > VOICE_LIMITS.textCharacters
    )
      throw new Error("Invalid transcription response");
    combined.throwIfAborted();
    return value.text.trim();
  } catch {
    if (signal.aborted) throw new Error("Transcription cancelled");
    if (timeout.aborted) throw new Error("Transcription timed out");
    throw new Error("Transcription unavailable");
  }
}
