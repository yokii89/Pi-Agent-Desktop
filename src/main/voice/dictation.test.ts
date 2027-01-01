import { afterEach, expect, it, vi } from "vitest";
import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";
import type { DictationUpdate } from "../../shared/dictation";
import { encodeVoiceWav } from "../../shared/voiceWav";
import { DictationController } from "./dictation";
import type { VoiceVadResult } from "./vadRuntime";

const controllers: DictationController[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(controllers.splice(0).map((controller) => controller.cancel()));
});
const tick = async () => {
  for (let i = 0; i < 200; i++) await Promise.resolve();
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
async function fixture() {
  let sequence = 0;
  let audioSequence = 0;
  let sessionSequence = 0;
  const updates: DictationUpdate[] = [];
  const results: VoiceVadResult[] = [];
  const service = {
    reserveContinuous: vi.fn(() => ({ id: `dictation-${++sessionSequence}` })),
    releaseContinuous: vi.fn(async () => {}),
    begin: vi.fn(() => ({ id: "clip" })),
    transcribe: vi.fn(async () => "recognized words"),
  };
  const vad = {
    start: vi.fn(async () => {}),
    accept: vi.fn(async () => results.shift() ?? { speech: false, segments: [] }),
    flush: vi.fn(async (): Promise<VoiceVadResult> => ({ speech: false, segments: [] })),
    stop: vi.fn(async () => {}),
  };
  const audio = {
    write: vi.fn(async (_samples: Float32Array) => `audio-${++audioSequence}`),
    read: vi.fn(async (_id: string) => encodeVoiceWav(new Float32Array(8000), LIMIT.sampleRate)),
    remove: vi.fn(async (_id: string) => {}),
    dispose: vi.fn(async () => {}),
  };
  const controller = new DictationController({
    service,
    vad,
    audio: async () => audio,
    model: async () => "pinned.onnx",
    changed: (_owner, update) => updates.push(update),
  });
  controllers.push(controller);
  const { id } = await controller.start(17);
  const feed = async (segments: Float32Array[] = [], samples: number = LIMIT.batchSamples) => {
    results.push({ speech: !!segments.length, segments });
    await controller.batch(17, { id, sequence: ++sequence, samples: new Float32Array(samples) });
    await tick();
  };
  const sentence = () => feed([new Float32Array(8000)]);
  return { controller, service, vad, audio, updates, id, feed, sentence };
}
it("publishes ordered draft increments while the microphone remains open", async () => {
  const f = await fixture();
  f.service.transcribe.mockResolvedValueOnce("first").mockResolvedValueOnce("second");
  await f.sentence();
  expect(f.updates.filter((update) => update.text)).toMatchObject([{ id: f.id, text: "first" }]);
  await f.sentence();
  expect(f.updates.filter((update) => update.text).map((update) => update.text)).toEqual([
    "first",
    "second",
  ]);
  expect(f.updates.map((update) => update.sequence)).toEqual(f.updates.map((_update, i) => i + 1));
  expect(f.service.releaseContinuous).not.toHaveBeenCalled();
  expect(f.audio.remove.mock.calls.map((call) => call[0])).toEqual(["audio-1", "audio-2"]);
});
it("long pauses and more than 30 seconds of input never finish or send", async () => {
  vi.useFakeTimers();
  const f = await fixture();
  for (let i = 0; i < 75; i++) {
    await vi.advanceTimersByTimeAsync(1000);
    await f.feed();
  }
  expect(f.updates).toEqual([]);
  expect(f.vad.flush).not.toHaveBeenCalled();
  expect(f.service.releaseContinuous).not.toHaveBeenCalled();
  expect(f.service.transcribe).not.toHaveBeenCalled();
});
it("switches from preparation to capture timeout and refreshes only while batches arrive", async () => {
  vi.useFakeTimers();
  const f = await fixture();
  await vi.advanceTimersByTimeAsync(LIMIT.captureTimeoutMs + 1);
  expect(f.updates).toEqual([]);
  for (let i = 0; i < 3; i++) {
    await f.feed();
    await vi.advanceTimersByTimeAsync(LIMIT.captureTimeoutMs - 1);
    expect(f.updates).toEqual([]);
  }
  await vi.advanceTimersByTimeAsync(1);
  expect(f.updates.at(-1)).toMatchObject({ done: true, error: "VOICE_CAPTURE_LOST" });
  expect(f.vad.stop).toHaveBeenCalledOnce();
});
it("spools a recognition backlog and drains it in order, including the final half sentence", async () => {
  const f = await fixture();
  const pending = deferred<string>();
  f.service.transcribe.mockReturnValueOnce(pending.promise);
  await f.sentence();
  for (let i = 0; i < 8; i++) await f.sentence();
  expect(f.audio.write).toHaveBeenCalledTimes(9);
  expect(f.service.transcribe).toHaveBeenCalledOnce();
  await f.feed([], 128);
  f.vad.flush.mockResolvedValueOnce({ speech: false, segments: [new Float32Array(4000)] });
  const finishing = f.controller.finish(17, f.id);
  await tick();
  expect(f.vad.flush).toHaveBeenCalledOnce();
  expect(f.updates.filter((update) => update.text)).toEqual([]);
  expect(f.updates.at(-1)?.pending).toBe(10);
  pending.resolve("first words");
  await finishing;
  expect(f.service.transcribe).toHaveBeenCalledTimes(10);
  expect(f.audio.remove).toHaveBeenCalledTimes(10);
  expect(f.updates.filter((update) => update.text)).toHaveLength(10);
  expect(f.updates.at(-1)).toMatchObject({ id: f.id, done: true, pending: 0 });
  expect(f.audio.dispose).toHaveBeenCalledOnce();
});
it("duplicate batches and finish clicks cannot duplicate text or flush twice", async () => {
  const f = await fixture();
  await f.sentence();
  await f.controller.batch(17, { id: f.id, sequence: 1, samples: new Float32Array(2560) });
  await Promise.all([f.controller.finish(17, f.id), f.controller.finish(17, f.id)]);
  expect(f.vad.accept).toHaveBeenCalledOnce();
  expect(f.vad.flush).toHaveBeenCalledOnce();
  expect(f.updates.filter((update) => update.text)).toHaveLength(1);
});
it("cancelling clears audio and suppresses late recognition across a new recording", async () => {
  const f = await fixture();
  const pending = deferred<string>();
  f.service.transcribe.mockReturnValueOnce(pending.promise);
  await f.sentence();
  const cancellation = f.controller.cancel(17, f.id);
  pending.resolve("late private words");
  await cancellation;
  await f.controller.start(17);
  await tick();
  expect(f.updates.filter((update) => update.text)).toEqual([]);
  expect(f.audio.dispose).toHaveBeenCalledOnce();
});
it("keeps already delivered words when a disk or transcription failure stops the recording", async () => {
  const f = await fixture();
  await f.sentence();
  f.audio.write.mockRejectedValueOnce(new Error("VOICE_DISK_SPACE"));
  await expect(f.sentence()).rejects.toThrow("VOICE_DISK_SPACE");
  await tick();
  expect(f.updates.find((update) => update.text)?.text).toBe("recognized words");
  expect(f.updates.at(-1)).toMatchObject({ done: true, error: "VOICE_DISK_SPACE" });
  expect(f.service.releaseContinuous).toHaveBeenCalledOnce();
});
it("rejects foreign owners, gaps and invalid samples without invoking native work", async () => {
  const f = await fixture();
  await expect(
    f.controller.batch(18, { id: f.id, sequence: 1, samples: new Float32Array(2560) }),
  ).rejects.toThrow("VOICE_CANCELLED");
  const samples = new Float32Array(2560);
  samples[0] = Number.NaN;
  await expect(f.controller.batch(17, { id: f.id, sequence: 1, samples })).rejects.toThrow(
    "VOICE_AUDIO",
  );
  expect(f.vad.accept).not.toHaveBeenCalled();
});
