import { VOICE_LIMITS, type VoiceAudio } from "./voice";

/** Mono float samples to actual little-endian PCM16 WAV, never a MIME relabel. */
export function encodeVoiceWav(samples: Float32Array, sampleRate = 16000): VoiceAudio {
  if (
    ![16000, 24000, 48000].includes(sampleRate) ||
    !samples.length ||
    (samples.length / sampleRate) * 1000 > VOICE_LIMITS.recordingMs ||
    44 + samples.length * 2 > VOICE_LIMITS.audioBytes
  )
    throw new Error("VOICE_AUDIO");
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Number.isFinite(samples[i]) ? Math.max(-1, Math.min(1, samples[i])) : 0;
    view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return { mimeType: "audio/wav", bytes };
}
