import { expect, it } from "vitest";
import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";
import { isVoicePcmBatch } from "./pcmValidation";

it("accepts full and partial PCM batches, including the exact range boundaries", () => {
  expect(isVoicePcmBatch(new Float32Array([-1, -0, 0, 1]))).toBe(true);
  expect(isVoicePcmBatch(new Float32Array(LIMIT.batchSamples))).toBe(true);
});
it.each([NaN, Infinity, -Infinity, 1.0001, -1.0001])(
  "rejects invalid sample %s at the end of a full batch",
  (value) => {
    const samples = new Float32Array(LIMIT.batchSamples);
    samples[samples.length - 1] = value;
    expect(isVoicePcmBatch(samples)).toBe(false);
  },
);
it("validates only the supplied view and rejects empty, oversized and foreign buffers", () => {
  const buffer = new Float32Array([NaN, -1, 0, 1, Infinity]);
  expect(isVoicePcmBatch(buffer.subarray(1, 4))).toBe(true);
  expect(isVoicePcmBatch(buffer.subarray(1))).toBe(false);
  for (const value of [
    null,
    [-1, 0, 1],
    new Float64Array(1),
    new Float32Array(0),
    new Float32Array(LIMIT.batchSamples + 1),
  ])
    expect(isVoicePcmBatch(value)).toBe(false);
});
