import { VOICE_LIMITS, type VoiceAudio } from "../../shared/voice";

/** Inspect encoded bytes; changing the MIME label is never an audio conversion. */
export function validateVoiceAudio(audio: VoiceAudio): "clip.webm" | "clip.wav" {
  if (!audio || !(audio.bytes instanceof Uint8Array)) throw new Error("Invalid voice audio size");
  const b = Buffer.from(audio.bytes.buffer, audio.bytes.byteOffset, audio.bytes.byteLength);
  if (b.length === 0 || b.length > VOICE_LIMITS.audioBytes)
    throw new Error("Invalid voice audio size");
  if (audio.mimeType === "audio/webm") {
    const header = b.subarray(0, Math.min(b.length, 64 * 1024));
    if (
      b.length < 16 ||
      b.readUInt32BE(0) !== 0x1a45dfa3 ||
      !header.includes(Buffer.from([0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d])) ||
      !header.includes(Buffer.from("A_OPUS"))
    )
      throw new Error("Expected Opus WebM recording");
    return "clip.webm";
  }
  if (
    audio.mimeType !== "audio/wav" ||
    b.length < 44 ||
    b.toString("ascii", 0, 4) !== "RIFF" ||
    b.toString("ascii", 8, 12) !== "WAVE" ||
    b.readUInt32LE(4) + 8 !== b.length
  )
    throw new Error("Expected PCM WAV recording");
  let rate = 0;
  let data = 0;
  for (let offset = 12; offset + 8 <= b.length; ) {
    const size = b.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > b.length) throw new Error("Truncated WAV recording");
    const id = b.toString("ascii", offset, offset + 4);
    if (id === "fmt ") {
      if (
        rate ||
        size !== 16 ||
        b.readUInt16LE(start) !== 1 ||
        b.readUInt16LE(start + 2) !== 1 ||
        b.readUInt16LE(start + 14) !== 16 ||
        b.readUInt16LE(start + 12) !== 2
      )
        throw new Error("Expected mono PCM16 recording");
      rate = b.readUInt32LE(start + 4);
      if (![16000, 24000, 48000].includes(rate) || b.readUInt32LE(start + 8) !== rate * 2)
        throw new Error("Invalid WAV sample rate");
    } else if (id === "data") {
      if (data) throw new Error("Invalid WAV data");
      data = size;
    }
    offset = start + size + (size % 2);
  }
  if (!rate || !data || data % 2 || (data / (rate * 2)) * 1000 > VOICE_LIMITS.recordingMs)
    throw new Error("Invalid WAV duration");
  return "clip.wav";
}

export function decodeVoiceWav(audio: VoiceAudio): { samples: Float32Array; sampleRate: number } {
  if (validateVoiceAudio(audio) !== "clip.wav") throw new Error("VOICE_AUDIO");
  const b = Buffer.from(audio.bytes.buffer, audio.bytes.byteOffset, audio.bytes.byteLength);
  let sampleRate = 0;
  let samples = new Float32Array();
  for (let offset = 12; offset + 8 <= b.length; ) {
    const size = b.readUInt32LE(offset + 4);
    const start = offset + 8;
    const id = b.toString("ascii", offset, offset + 4);
    if (id === "fmt ") sampleRate = b.readUInt32LE(start + 4);
    if (id === "data") {
      samples = new Float32Array(size / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = b.readInt16LE(start + i * 2) / 32768;
    }
    offset = start + size + (size % 2);
  }
  return { samples, sampleRate };
}
