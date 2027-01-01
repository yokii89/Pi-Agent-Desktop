import { afterEach, expect, it, vi } from "vitest";
import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";
import { ContinuousVoiceController, type ContinuousVoiceState } from "./continuousVoice";
import type { VoiceVadResult } from "./vadRuntime";

const controllers: ContinuousVoiceController[] = [];
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.stop();
});
const tick = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function setup() {
  let current = true;
  let state: ContinuousVoiceState = { kind: "idle" };
  let listening = 0;
  let sequence = 0;
  const results: VoiceVadResult[] = [];
  const service = {
    reserveContinuous: vi.fn(() => ({ id: `listening-${++listening}` })),
    releaseContinuous: vi.fn(async () => {}),
    begin: vi.fn(() => ({ id: "clip" })),
    transcribe: vi.fn(async () => "a complete phrase"),
  };
  const vad = {
    start: vi.fn(async () => {}),
    accept: vi.fn(async () => results.shift() ?? { speech: false, segments: [] }),
    stop: vi.fn(async () => {}),
  };
  const submit = vi.fn(async () => {});
  const feedback = vi.fn(async () => {});
  const interrupt = vi.fn(async () => {});
  const token = {};
  const controller = new ContinuousVoiceController({
    service,
    vad,
    submit,
    feedback,
    interrupt,
    model: async () => "verified.onnx",
    bind: (sessionId) => ({ sessionId, token }),
    current: () => current,
    context: () => state,
    changed: vi.fn(),
  });
  controllers.push(controller);
  await controller.start(17, "original");
  const feed = async (result: VoiceVadResult, explicitSequence?: number) => {
    results.push(result);
    const id = controller.snapshot().listening?.id ?? "listening-1";
    await controller.batch(17, {
      id,
      sequence: explicitSequence ?? ++sequence,
      samples: new Float32Array(LIMIT.batchSamples),
    });
    await tick();
  };
  const sentence = (speech = false) => feed({ speech, segments: [new Float32Array(8000)] });
  return {
    controller,
    service,
    vad,
    submit,
    feedback,
    interrupt,
    feed,
    sentence,
    setCurrent: (value: boolean) => {
      current = value;
    },
    setState: (value: ContinuousVoiceState) => {
      state = value;
    },
  };
}

it("continuous sentences share the service reservation and send once to the original Runtime", async () => {
  const f = await setup();
  await f.sentence();
  await f.sentence();
  expect(f.service.reserveContinuous).toHaveBeenCalledOnce();
  expect(f.service.begin).toHaveBeenCalledWith(17, "listening-1");
  expect(f.submit).toHaveBeenCalledTimes(2);
  expect(f.submit.mock.calls[0]).toMatchObject([{ sessionId: "original" }, "a complete phrase"]);
  expect(f.controller.snapshot().items.map((item) => item.destination)).toEqual(["sent", "sent"]);
  expect(JSON.stringify(f.controller.snapshot())).not.toContain("token");
});
it("silence and non-final speech never invoke STT or submit", async () => {
  const f = await setup();
  for (let i = 0; i < 12; i++) await f.feed({ speech: false, segments: [] });
  await f.feed({ speech: true, segments: [] });
  f.controller.stop();
  expect(f.service.transcribe).not.toHaveBeenCalled();
  expect(f.submit).not.toHaveBeenCalled();
  expect(f.vad.stop).toHaveBeenCalled();
});
it("ordinary busy speech remains visible even if AI becomes idle before the phrase ends", async () => {
  const f = await setup();
  f.setState({ kind: "generating" });
  await f.feed({ speech: true, segments: [] });
  f.setState({ kind: "idle" });
  await f.sentence();
  expect(f.submit).not.toHaveBeenCalled();
  expect(f.feedback).not.toHaveBeenCalled();
  expect(f.controller.snapshot().items[0].destination).toBe("waiting");
  f.controller.reconcile();
  await tick();
  expect(f.submit).not.toHaveBeenCalled();
});
it.each(["generating", "executing"] as const)(
  "%s retains text without steering or interrupting",
  async (kind) => {
    const f = await setup();
    f.setState({ kind });
    await f.sentence();
    expect(f.controller.snapshot().items[0].destination).toBe("waiting");
    expect(f.submit).not.toHaveBeenCalled();
    expect(f.feedback).not.toHaveBeenCalled();
    expect(f.interrupt).not.toHaveBeenCalled();
  },
);
it("feedback wakes only the exact Guide wait in which speech began", async () => {
  const f = await setup();
  const guide = { kind: "guide" as const, inputId: "accepted-local", guideId: "guide-a" };
  f.setState(guide);
  await f.sentence();
  expect(f.feedback).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ sessionId: "original" }),
    guide,
    "a complete phrase",
  );
  expect(f.controller.snapshot().items[0].destination).toBe("feedback");
  await f.feed({ speech: true, segments: [] });
  f.setState({ ...guide, guideId: "guide-b" });
  await f.sentence();
  expect(f.feedback).toHaveBeenCalledOnce();
  expect(f.controller.snapshot().items[1].destination).toBe("waiting");
});
it("a rejected Guide race retains text and never retries as a normal prompt", async () => {
  const f = await setup();
  f.setState({ kind: "guide", inputId: "input", guideId: "guide" });
  f.feedback.mockRejectedValueOnce(new Error("VOICE_GUIDE_CHANGED"));
  await f.sentence();
  expect(f.controller.snapshot().items[0]).toMatchObject({
    destination: "waiting",
    error: "VOICE_GUIDE_CHANGED",
  });
  expect(f.submit).not.toHaveBeenCalled();
  await tick();
  expect(f.feedback).toHaveBeenCalledOnce();
});
it("empty STT results produce no message; failure pauses and retires both workers", async () => {
  const f = await setup();
  f.service.transcribe.mockResolvedValueOnce("   ");
  await f.sentence();
  expect(f.controller.snapshot().items).toEqual([]);
  f.service.transcribe.mockRejectedValueOnce(new Error("VOICE_TIMEOUT"));
  await f.sentence();
  expect(f.controller.snapshot()).toMatchObject({
    ended: { sessionId: "original", reason: "VOICE_TIMEOUT" },
  });
  expect(f.controller.snapshot().listening).toBeUndefined();
  expect(f.service.releaseContinuous).toHaveBeenCalledExactlyOnceWith(17, "listening-1");
  expect(f.vad.stop).toHaveBeenCalledOnce();
});
it("duplicated PCM is acknowledged without a second VAD call and gaps stop capture", async () => {
  const f = await setup();
  await f.sentence();
  await f.controller.batch(17, {
    id: "listening-1",
    sequence: 1,
    samples: new Float32Array(LIMIT.batchSamples),
  });
  expect(f.vad.accept).toHaveBeenCalledOnce();
  expect(f.submit).toHaveBeenCalledOnce();
  await expect(
    f.controller.batch(17, {
      id: "listening-1",
      sequence: 3,
      samples: new Float32Array(LIMIT.batchSamples),
    }),
  ).rejects.toThrow("VOICE_BACKPRESSURE");
  expect(f.controller.snapshot().listening).toBeUndefined();
});
it("rejects foreign owners and non-finite samples before native processing", async () => {
  const f = await setup();
  const samples = new Float32Array(LIMIT.batchSamples);
  await expect(f.controller.batch(18, { id: "listening-1", sequence: 1, samples })).rejects.toThrow(
    "VOICE_CANCELLED",
  );
  samples[0] = Number.NaN;
  await expect(f.controller.batch(17, { id: "listening-1", sequence: 1, samples })).rejects.toThrow(
    "VOICE_AUDIO",
  );
  expect(f.vad.accept).not.toHaveBeenCalled();
});
it("cancellation discards late STT and cannot populate a new listener", async () => {
  const f = await setup();
  const pending = deferred<string>();
  f.service.transcribe.mockReturnValueOnce(pending.promise);
  await f.sentence();
  f.controller.stop();
  await f.controller.start(17, "another");
  pending.resolve("late private words");
  await tick();
  expect(f.controller.snapshot().items).toEqual([]);
  expect(f.submit).not.toHaveBeenCalled();
  expect(f.controller.snapshot().listening?.sessionId).toBe("another");
});
it("Runtime identity loss discards late STT even if the logical session ID is unchanged", async () => {
  const f = await setup();
  const pending = deferred<string>();
  f.service.transcribe.mockReturnValueOnce(pending.promise);
  await f.sentence();
  f.setCurrent(false);
  f.controller.reconcile();
  pending.resolve("late");
  await tick();
  expect(f.submit).not.toHaveBeenCalled();
  expect(f.controller.snapshot().items).toEqual([]);
  expect(f.controller.snapshot().ended?.reason).toBe("VOICE_IDENTITY");
});
it("one STT plus two waiting segments bounds audio memory and overflow pauses", async () => {
  const f = await setup();
  const pending = deferred<string>();
  f.service.transcribe.mockReturnValueOnce(pending.promise);
  await f.sentence();
  await f.sentence();
  await f.sentence();
  expect(f.controller.snapshot().listening?.pending).toBe(2);
  expect(f.service.transcribe).toHaveBeenCalledOnce();
  await f.sentence();
  expect(f.controller.snapshot().ended?.reason).toBe("VOICE_BACKPRESSURE");
  pending.resolve("late");
  await tick();
  expect(f.submit).not.toHaveBeenCalled();
});
it("waiting text is never evicted when the bounded inbox fills", async () => {
  const f = await setup();
  f.setState({ kind: "generating" });
  for (let i = 0; i < LIMIT.inboxItems; i++) await f.sentence();
  const first = f.controller.snapshot().items[0];
  await f.sentence();
  expect(f.controller.snapshot().items).toHaveLength(16);
  expect(f.controller.snapshot().items[0]).toEqual({ ...first, canInterrupt: false });
  expect(f.controller.snapshot().ended?.reason).toBe("VOICE_BACKPRESSURE");
});
it("explicit interrupt waits for SDK abort, then submits once with the original binding", async () => {
  const f = await setup();
  f.setState({ kind: "generating" });
  await f.sentence();
  const id = f.controller.snapshot().items[0].id;
  const abort = deferred<void>();
  f.interrupt.mockReturnValueOnce(abort.promise);
  const action = f.controller.action(id, "interrupt");
  await tick();
  await f.controller.action(id, "interrupt");
  expect(f.interrupt).toHaveBeenCalledOnce();
  expect(f.submit).not.toHaveBeenCalled();
  abort.resolve();
  await action;
  expect(f.submit).toHaveBeenCalledOnce();
  expect(f.controller.snapshot().items[0].destination).toBe("sent");
});
it("cancelling during explicit abort prevents a new prompt", async () => {
  const f = await setup();
  f.setState({ kind: "executing" });
  await f.sentence();
  const id = f.controller.snapshot().items[0].id;
  const abort = deferred<void>();
  f.interrupt.mockReturnValueOnce(abort.promise);
  const action = f.controller.action(id, "interrupt");
  f.controller.stop();
  abort.resolve();
  await action;
  expect(f.submit).not.toHaveBeenCalled();
  expect(f.controller.snapshot().items[0].destination).toBe("waiting");
});
it("saving stopped-listener text remains tied to the original draft and acknowledges idempotently", async () => {
  const f = await setup();
  f.setState({ kind: "generating" });
  await f.sentence();
  f.controller.stop();
  const id = f.controller.snapshot().items[0].id;
  await f.controller.action(id, "save");
  await f.controller.action(id, "save");
  expect(f.controller.snapshot().items[0]).toMatchObject({
    destination: "draft",
    sessionId: "original",
  });
  await f.controller.action(id, "acknowledge");
  expect(f.controller.snapshot().items[0].destination).toBe("saved");
  await f.controller.action(id, "discard");
  expect(f.controller.snapshot().items).toEqual([]);
});
