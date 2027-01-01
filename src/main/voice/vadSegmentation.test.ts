import { expect, it, vi } from "vitest";
import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";
import { VoiceVadSegmenter } from "./vadSegmentation";

function fixture() {
  let speech = true;
  let ended = false;
  const detector = {
    acceptWaveform: vi.fn(),
    isDetected: () => speech,
    isEmpty: () => !ended,
    pop: () => {
      ended = false;
    },
    flush: vi.fn(),
    reset: vi.fn(),
  };
  return {
    detector,
    segmenter: new VoiceVadSegmenter(detector),
    speech: (value: boolean) => {
      speech = value;
    },
    end: () => {
      ended = true;
    },
  };
}
it("covers long uninterrupted raw PCM exactly across resets and a partial final batch", () => {
  const f = fixture();
  const total = LIMIT.sampleRate * 63 + 137;
  const input = Float32Array.from({ length: total }, (_, i) => Math.sin(i * 0.013));
  let cursor = 0;
  let sequence = 0;
  const verify = (result: ReturnType<VoiceVadSegmenter["flush"]>) => {
    for (let i = 0; i < result.segments.length; i++) {
      const range = result.ranges[i];
      expect(range).toEqual({
        sequence: ++sequence,
        start: cursor,
        end: cursor + result.segments[i].length,
      });
      expect(result.segments[i].length).toBeLessThanOrEqual(
        (LIMIT.sampleRate * LIMIT.sentenceMs) / 1000,
      );
      expect(
        Buffer.from(result.segments[i].buffer).equals(
          Buffer.from(input.slice(range.start, range.end).buffer),
        ),
      ).toBe(true);
      cursor = range.end;
    }
  };
  for (let start = 0; start < total; start += LIMIT.batchSamples)
    verify(f.segmenter.accept(input.slice(start, start + LIMIT.batchSamples)));
  verify(f.segmenter.flush());
  expect(cursor).toBe(total);
  expect(sequence).toBeGreaterThan(3);
  expect(f.detector.reset).toHaveBeenCalledTimes(3);
});
it("preserves less than a detector frame after a forced split, even before speech is detected again", () => {
  const f = fixture();
  let emitted = 0;
  for (let i = 0; i < 125; i++)
    emitted += f.segmenter
      .accept(new Float32Array(LIMIT.batchSamples))
      .segments.reduce((n, s) => n + s.length, 0);
  f.speech(false);
  f.segmenter.accept(new Float32Array(137));
  const tail = f.segmenter.flush();
  expect(emitted).toBe(320000);
  expect(tail.segments[0].length).toBe(137);
  expect(tail.ranges[0]).toEqual({ sequence: 2, start: 320000, end: 320137 });
});
it("drops unlimited digital silence while retaining a bounded onset buffer and natural tail", () => {
  const f = fixture();
  f.speech(false);
  for (let i = 0; i < 600; i++)
    expect(f.segmenter.accept(new Float32Array(LIMIT.batchSamples)).segments).toEqual([]);
  expect(f.segmenter.flush().segments).toEqual([]);
  f.speech(true);
  f.segmenter.accept(new Float32Array(2560));
  f.speech(false);
  f.end();
  const ended = f.segmenter.accept(new Float32Array(128));
  expect(ended.segments[0].length).toBe(2688);
  expect(f.segmenter.flush().segments).toEqual([]);
});
