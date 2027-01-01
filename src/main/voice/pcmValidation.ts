import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";

/** Validate untrusted PCM without invoking a JavaScript callback for every sample. */
export function isVoicePcmBatch(value: unknown): value is Float32Array {
  if (!(value instanceof Float32Array) || !value.length || value.length > LIMIT.batchSamples)
    return false;
  for (let i = 0; i < value.length; i++) {
    const sample = value[i];
    // The positive range check also rejects NaN and both infinities.
    if (!(sample >= -1 && sample <= 1)) return false;
  }
  return true;
}
