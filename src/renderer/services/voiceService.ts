import type { TranslateFn } from "../../shared/i18n";
import { VOICE_LIMITS, type VoiceAudio, type VoiceModelId } from "../../shared/voice";
import { encodeVoiceWav } from "../../shared/voiceWav";
import { unwrap } from "./ipc";
import { pideskApi } from "./pideskApi";

function api() {
  const voice = pideskApi()?.voice;
  if (!voice) throw new Error("VOICE_ENGINE");
  return voice;
}
export const voiceService = {
  snapshot: async () => unwrap(api().snapshot()),
  install: async (id: VoiceModelId) => unwrap(api().install(id)),
  remove: async (id: VoiceModelId) => unwrap(api().remove(id)),
  cancelDownload: async () => unwrap(api().cancelDownload()),
  begin: async () => unwrap(api().begin()),
  transcribe: async (id: string, audio: VoiceAudio) => unwrap(api().transcribe({ id, audio })),
  cancel: async (id: string) => unwrap(api().cancel(id)),
  desktopReady: async () => unwrap(api().desktopReady()),
  desktopStarted: async (id: string) => unwrap(api().desktopStarted(id)),
  desktopBatch: async (request: import("../../shared/continuousVoice").ContinuousVoiceBatch) =>
    unwrap(api().desktopBatch(request)),
  desktopRelease: async (id: string) => unwrap(api().desktopRelease(id)),
  desktopCancel: async (id: string) => unwrap(api().desktopCancel(id)),
  desktopAcknowledge: async (id: string) => unwrap(api().desktopAcknowledge(id)),
  onDesktopChanged: (listener: Parameters<ReturnType<typeof api>["onDesktopChanged"]>[0]) =>
    pideskApi()?.voice?.onDesktopChanged(listener) ?? (() => {}),
  onSnapshot: (listener: Parameters<ReturnType<typeof api>["onSnapshot"]>[0]) =>
    pideskApi()?.voice?.onSnapshot(listener) ?? (() => {}),
};

const ERROR_CODES = new Set([
  "VOICE_VAD",
  "VOICE_BACKPRESSURE",
  "VOICE_SENTENCE_LIMIT",
  "VOICE_CAPTURE_LOST",
  "VOICE_IDENTITY",
  "VOICE_SESSION_BUSY",
  "VOICE_SETTINGS",
  "VOICE_ENDPOINT",
  "VOICE_MODEL",
  "VOICE_MODEL_MISSING",
  "VOICE_DOWNLOAD_BUSY",
  "VOICE_BUSY",
  "VOICE_DISK_SPACE",
  "VOICE_CACHE",
  "VOICE_DOWNLOAD",
  "VOICE_INTEGRITY",
  "VOICE_ENGINE",
  "VOICE_GPU",
  "VOICE_GPU_INSTALL",
  "VOICE_GPU_MISSING",
  "VOICE_LANGUAGE",
  "VOICE_AUDIO",
  "VOICE_MICROPHONE",
  "VOICE_TIMEOUT",
  "VOICE_LOCAL_SERVER",
  "VOICE_RESPONSE",
  "VOICE_SAVE",
]);
export function voiceErrorText(t: TranslateFn, error: unknown): string {
  const code = error instanceof Error ? error.message : error;
  return t(
    `voice.error.${typeof code === "string" && ERROR_CODES.has(code) ? code : "VOICE_ENGINE"}`,
  );
}

export async function voiceWav(audio: VoiceAudio, signal: AbortSignal): Promise<VoiceAudio> {
  signal.throwIfAborted();
  if (audio.mimeType === "audio/wav") return audio;
  const context = new OfflineAudioContext(1, 1, 16000);
  const decoded = await context.decodeAudioData(new Uint8Array(audio.bytes).buffer);
  signal.throwIfAborted();
  if (
    decoded.duration * 1000 > VOICE_LIMITS.recordingMs + VOICE_LIMITS.encodingMs ||
    decoded.numberOfChannels > 8
  )
    throw new Error("VOICE_AUDIO");
  // The final Opus packet may extend past the timer; retain the bounded recording.
  const samples = new Float32Array(
    Math.min(decoded.length, Math.floor((decoded.sampleRate * VOICE_LIMITS.recordingMs) / 1000)),
  );
  for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
    const data = decoded.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) samples[i] += data[i] / decoded.numberOfChannels;
  }
  return encodeVoiceWav(samples, decoded.sampleRate);
}
