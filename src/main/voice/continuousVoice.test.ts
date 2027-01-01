import { afterEach, expect, it, vi } from "vitest";
import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";
import { VOICE_LIMITS } from "../../shared/voice";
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
  const submit = vi.fn(async (_binding: unknown, _text: string) => {});
  const feedback = vi.fn(async () => {});
  const interrupt = vi.fn(async () => {});
  const token = {};
  const changed = vi.fn();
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
    changed,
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
    changed,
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
it.each(["navigation", "stop", "runtime"])(
  "%s while old workers retire cancels a pending start without acquiring a new reservation",
  async (reason) => {
    const f = await setup();
    const retiring = deferred<void>();
    f.service.releaseContinuous.mockReturnValueOnce(retiring.promise);
    f.controller.stop();
    const starting = f.controller.start(17, "original");
    const rejected = expect(starting).rejects.toThrow("VOICE_CANCELLED");
    expect(f.controller.tracks("original")).toBe(true);
    if (reason === "navigation") {
      f.controller.viewing(null);
      f.controller.viewing("original");
    } else if (reason === "runtime") {
      f.setCurrent(false);
      f.controller.reconcile();
      f.setCurrent(true);
    } else f.controller.stop();
    retiring.resolve();
    await rejected;
    expect(f.service.reserveContinuous).toHaveBeenCalledOnce();
    expect(f.controller.snapshot().listening).toBeUndefined();
  },
);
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
  expect(f.controller.snapshot().items[0]).toEqual(first);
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
it("explicitly sends the final edited text once after microphone closure", async () => {
  const f = await setup();
  f.setState({ kind: "generating" });
  await f.sentence();
  f.controller.stop();
  const id = f.controller.snapshot().items[0].id;
  await f.controller.action(id, "edit", "first correction");
  expect(f.changed.mock.lastCall?.[0].items[0].text).toBe("first correction");
  expect(f.controller.snapshot().items[0]).toMatchObject({ canSend: false, canInterrupt: true });
  f.setState({ kind: "idle" });
  f.controller.reconcile();
  expect(f.changed.mock.lastCall?.[0].items[0]).toMatchObject({
    canSend: true,
    canInterrupt: false,
  });
  expect(f.submit).not.toHaveBeenCalled();
  await f.controller.action(id, "send", "  final correction  ");
  await f.controller.action(id, "send", "duplicate must not replace text");
  expect(f.submit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ sessionId: "original" }),
    "final correction",
  );
  expect(f.interrupt).not.toHaveBeenCalled();
  expect(f.controller.snapshot().items[0]).toMatchObject({
    destination: "sent",
    text: "  final correction  ",
  });
});
it("busy send retains edited text with a visible error and never schedules a retry", async () => {
  const f = await setup();
  f.setState({ kind: "generating" });
  await f.sentence();
  f.controller.stop();
  const id = f.controller.snapshot().items[0].id;
  await f.controller.action(id, "send", "edited while busy");
  expect(f.controller.snapshot().items[0]).toMatchObject({
    destination: "waiting",
    text: "edited while busy",
    error: "VOICE_SESSION_BUSY",
  });
  f.setState({ kind: "idle" });
  f.controller.reconcile();
  await tick();
  expect(f.submit).not.toHaveBeenCalled();
  expect(f.interrupt).not.toHaveBeenCalled();
  await f.controller.action(id, "save", "final draft edit");
  expect(f.controller.snapshot().items[0]).toMatchObject({
    destination: "draft",
    sessionId: "original",
    text: "final draft edit",
    error: undefined,
  });
});
it("rejects cross-item delivery before changing its text and blocks automatic delivery during manual send", async () => {
  const f = await setup();
  f.setState({ kind: "generating" });
  await f.sentence();
  await f.sentence();
  const [first, second] = f.controller.snapshot().items;
  f.setState({ kind: "idle" });
  const submitted = deferred<void>();
  f.submit.mockReturnValueOnce(submitted.promise);
  const sending = f.controller.action(first.id, "send", "manual send");
  expect(f.controller.snapshot().items[1]).toMatchObject({ canSend: false, canInterrupt: false });
  await expect(f.controller.action(second.id, "interrupt", "rejected edit")).rejects.toThrow(
    "VOICE_BUSY",
  );
  expect(f.controller.snapshot().items[1].text).toBe(second.text);
  expect(f.interrupt).not.toHaveBeenCalled();
  await f.sentence();
  expect(f.submit).toHaveBeenCalledOnce();
  expect(f.controller.snapshot().items[2].destination).toBe("waiting");
  submitted.resolve();
  await sending;
  await tick();
  expect(f.submit).toHaveBeenCalledOnce();
});
it("automatic submission holds the same lock until completion even after closing the microphone", async () => {
  const f = await setup();
  f.setState({ kind: "generating" });
  await f.sentence();
  const first = f.controller.snapshot().items[0];
  f.setState({ kind: "idle" });
  const submitted = deferred<void>();
  f.submit.mockReturnValueOnce(submitted.promise);
  await f.sentence();
  f.controller.stop();
  expect(f.controller.snapshot().items[0].canSend).toBe(false);
  await expect(f.controller.action(first.id, "send", "rejected edit")).rejects.toThrow(
    "VOICE_BUSY",
  );
  expect(f.controller.snapshot().items[0].text).toBe(first.text);
  submitted.resolve();
  await tick();
  expect(f.controller.snapshot().items[0].canSend).toBe(true);
  expect(f.controller.snapshot().items[1].destination).toBe("sent");
  expect(f.submit).toHaveBeenCalledOnce();
});
it.each(["navigation", "hidden", "runtime", "access"])(
  "%s during a stopped-listener interrupt invalidates delivery even if the session becomes current again",
  async (reason) => {
    const f = await setup();
    f.setState({ kind: "generating" });
    await f.sentence();
    f.controller.stop();
    const abort = deferred<void>();
    f.interrupt.mockReturnValueOnce(abort.promise);
    const action = f.controller.action(
      f.controller.snapshot().items[0].id,
      "interrupt",
      "correction",
    );
    if (reason === "navigation") {
      f.controller.viewing(null);
      f.controller.viewing("original");
    } else if (reason === "runtime") {
      f.setCurrent(false);
      f.controller.reconcile();
      f.setCurrent(true);
    } else f.controller.stop(reason === "hidden" ? "VOICE_CAPTURE_LOST" : "VOICE_IDENTITY");
    abort.resolve();
    await action;
    expect(f.submit).not.toHaveBeenCalled();
    expect(f.controller.snapshot().items[0]).toMatchObject({
      destination: "waiting",
      text: "correction",
      error: "VOICE_IDENTITY",
    });
  },
);
it("a replaced Runtime cannot receive old text, which can still be saved to the original draft", async () => {
  const f = await setup();
  f.setState({ kind: "generating" });
  await f.sentence();
  f.controller.stop();
  f.setCurrent(false);
  f.controller.reconcile();
  const item = f.controller.snapshot().items[0];
  expect(item).toMatchObject({ canSend: false, canInterrupt: false });
  await expect(f.controller.action(item.id, "interrupt", "rejected edit")).rejects.toThrow(
    "VOICE_IDENTITY",
  );
  expect(f.controller.snapshot().items[0].text).toBe(item.text);
  await f.controller.action(item.id, "save", "retained correction");
  expect(f.controller.snapshot().items[0]).toMatchObject({
    destination: "draft",
    sessionId: "original",
    text: "retained correction",
  });
  expect(f.submit).not.toHaveBeenCalled();
  expect(f.interrupt).not.toHaveBeenCalled();
});
it("bounds edits and rejects empty deliveries without allowing text to create a new item", async () => {
  const f = await setup();
  f.setState({ kind: "generating" });
  await f.sentence();
  const item = f.controller.snapshot().items[0];
  await f.controller.action("forged", "send", "new words");
  expect(f.controller.snapshot().items).toHaveLength(1);
  await expect(
    f.controller.action(item.id, "edit", "x".repeat(VOICE_LIMITS.textCharacters + 1)),
  ).rejects.toThrow("VOICE_RESPONSE");
  await expect(f.controller.action(item.id, "save", "  ")).rejects.toThrow("VOICE_RESPONSE");
  expect(f.controller.snapshot().items[0]).toEqual(item);
  await f.controller.action(item.id, "edit", "");
  expect(f.controller.snapshot().items[0].text).toBe("");
  expect(f.submit).not.toHaveBeenCalled();
});
it("warns near the phrase limit and resets after VAD finalizes the phrase", async () => {
  const f = await setup();
  const batches = Math.ceil(
    (LIMIT.sampleRate * (LIMIT.sentenceMs - LIMIT.sentenceWarningMs)) / 1000 / LIMIT.batchSamples,
  );
  for (let i = 0; i < batches - 1; i++) await f.feed({ speech: true, segments: [] });
  expect(f.controller.snapshot().listening?.longPhrase).toBe(false);
  await f.feed({ speech: true, segments: [] });
  expect(f.changed.mock.lastCall?.[0].listening.longPhrase).toBe(true);
  expect(f.service.transcribe).not.toHaveBeenCalled();
  await f.sentence();
  expect(f.controller.snapshot().listening?.longPhrase).toBe(false);
});
