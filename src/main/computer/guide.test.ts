import { afterEach, describe, expect, it, vi } from "vitest";
import { computerDemoStepForHost } from "../../runtime/native/computer/demoStep";
import {
  COMPUTER_GUIDE_LIMITS,
  type ComputerGuideAnnotation,
  type ComputerNativeGuide,
  resolveComputerGuide,
} from "../../shared/computer/guide";
import {
  type ComputerObservation,
  isComputerResult,
  parseComputerMessage,
} from "../../shared/computer/protocol";
import { isComputerDemoStep } from "../../shared/computer/tasks";
import { ComputerTaskBroker } from "./taskBroker";

const target = { pid: 42, created: "1000", hwnd: "2000" };
const bounds: [number, number, number, number] = [-1920, -200, 1000, 500];
const frame = (id = "obs-1"): ComputerObservation => ({
  target,
  observationId: id,
  captureStartedAtMs: 1000,
  capturedAtMs: 1001,
  geometry: { bounds, dpi: 144, width: 500, height: 250 },
  image: { mimeType: "image/jpeg", base64: "/9j/" },
  elements: [
    { id: "button", name: "Apply", automationId: "3", role: 50000, bounds: [-1820, -160, 200, 60] },
  ],
});
const annotations: ComputerGuideAnnotation[] = [
  { kind: "box", elementId: "button", label: "点击应用 Apply" },
  { kind: "arrow", x: 200, y: 100, toX: 100, toY: 50, label: "下一步" },
];
const step = { observationId: "obs-1", description: "Click Apply yourself", annotations };
it("accepts real-model annotations with redundant legacy hints only after the Runtime makes the mode explicit", () => {
  const modelStep = { ...step, elementId: "button", x: 470, y: 463 };
  expect(isComputerDemoStep(modelStep)).toBe(false);
  const request = computerDemoStepForHost(modelStep);
  expect(isComputerDemoStep(request)).toBe(true);
  expect(resolveComputerGuide(frame(), request.annotations ?? [])).toEqual(
    resolveComputerGuide(frame(), annotations),
  );
  expect(isComputerDemoStep(computerDemoStepForHost({ ...modelStep, annotations: [] }))).toBe(
    false,
  );
  expect(
    isComputerDemoStep(computerDemoStepForHost({ ...modelStep, annotations: undefined })),
  ).toBe(false);
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const brokers: ComputerTaskBroker[] = [];
afterEach(() => {
  for (const broker of brokers.splice(0)) broker.close();
  vi.useRealTimers();
});

async function fixture(background = false) {
  const token = {};
  let counter = 0;
  const sent = deferred<ComputerNativeGuide>();
  const backend = {
    windows: vi.fn(async () => [{ target, title: "Guide fixture", bounds, dpi: 144 }]),
    observe: vi.fn(async () => frame(`obs-${++counter}`)),
    observeControls: vi.fn(async (): Promise<ComputerObservation> => {
      const { image: _image, ...rest } = frame(`obs-${++counter}`);
      return { ...rest, source: "uia" };
    }),
    guide: vi.fn(async (request: ComputerNativeGuide) => {
      sent.resolve(request);
      return { guideId: request.guideId, observationId: request.observationId };
    }),
    clearGuide: vi.fn(async (_id: string) => {}),
    stop: vi.fn(),
  };
  const broker = new ComputerTaskBroker({
    backend,
    owner: async () => ({
      token,
      idle: true,
      vision: true,
      modelLabel: "Vision",
      permission: "read",
    }),
    currentToken: () => token,
    visible: () => true,
    enabled: () => true,
    changed: vi.fn(),
    access: async () => "read",
  });
  brokers.push(broker);
  const { choices } = await broker.choices("s");
  await broker.begin("s", choices[0].id, background ? "background" : "foreground", "read");
  broker.activity({
    sessionId: "s",
    token,
    kind: "input",
    origin: { id: "local", source: "local" },
  });
  broker.activity({
    sessionId: "s",
    token,
    kind: "accepted",
    inputId: "local",
    disposition: "started",
  });
  await broker.run("s", token, { action: "observe", inputId: "local" });
  const demo = (callId?: string) =>
    broker.run("s", token, { action: "demo", inputId: "local", step, callId });
  return { broker, backend, token, sent: sent.promise, demo };
}

describe("Guide screenshot contract", () => {
  it("keeps legacy suggestions and rejects mixed, excessive or unbounded annotations", () => {
    expect(isComputerDemoStep({ observationId: "1", description: "Suggest" })).toBe(true);
    expect(isComputerDemoStep(step)).toBe(true);
    for (const invalid of [
      { ...step, elementId: "button" },
      { ...step, x: 1, y: 1 },
      { ...step, annotations: [] },
      { ...step, annotations: Array(7).fill(annotations[0]) },
      { ...step, annotations: [{ ...annotations[0], label: "x".repeat(81) }] },
      { ...step, annotations: [{ ...annotations[0], label: "hello\nworld" }] },
      { ...step, annotations: [{ ...annotations[0], command: "click" }] },
      { ...step, annotations: [{ kind: "box", x: NaN, y: 0, width: 1, height: 1, label: "bad" }] },
    ])
      expect(isComputerDemoStep(invalid)).toBe(false);
  });

  it("maps screenshot and element geometry to physical window pixels on a negative-origin monitor", () => {
    expect(resolveComputerGuide(frame(), annotations)).toEqual([
      { kind: "box", bounds: [100, 40, 200, 60], number: 1, label: "点击应用 Apply" },
      { kind: "arrow", from: [400, 200], to: [200, 100], number: 2, label: "下一步" },
    ]);
    expect(
      resolveComputerGuide(frame(), [
        { kind: "box", x: 0, y: 0, width: 500, height: 250, label: "Full" },
      ])[0],
    ).toMatchObject({ bounds: [0, 0, 1000, 500] });
  });

  it("rejects outside, stale element, collapsed arrow and UIA-only targets", () => {
    const o = frame();
    for (const annotation of [
      { kind: "box" as const, x: 490, y: 0, width: 11, height: 10, label: "outside" },
      { kind: "arrow" as const, x: 0, y: 0, toX: 0, toY: 0, label: "empty" },
      { kind: "arrow" as const, x: 0, y: 0, toX: 500, toY: 10, label: "outside" },
      { kind: "box" as const, elementId: "previous", label: "stale" },
    ])
      expect(() => resolveComputerGuide(o, [annotation])).toThrow();
    o.elements[0].bounds[0] = -2000;
    expect(() => resolveComputerGuide(o, annotations)).toThrow("COMPUTER_GUIDE_BOUNDS");
    const { image: _image, ...rest } = frame();
    expect(() => resolveComputerGuide({ ...rest, source: "uia" }, annotations)).toThrow(
      "COMPUTER_GUIDE_FOREGROUND",
    );
  });

  it("requires scoped invalidation identities and a known reason without changing the execution epoch", () => {
    const event = {
      v: 2,
      event: "guideInvalidated",
      epoch: 0,
      atMs: 2,
      guideId: "guide",
      observationId: "1",
      reason: "input",
    };
    expect(parseComputerMessage(event)).toEqual(event);
    for (const invalid of [
      { ...event, guideId: "" },
      { ...event, observationId: undefined },
      { ...event, reason: "key A" },
    ])
      expect(() => parseComputerMessage(invalid)).toThrow();
    expect(isComputerResult("guide", { guideId: "guide", observationId: "1" })).toBe(true);
    expect(isComputerResult("guide", { guideId: "guide" })).toBe(false);
  });
});

describe("Guide step lifecycle", () => {
  it("only accepted feedback for the same live Guide clears the wait without extending sharing or inventing evidence", async () => {
    const f = await fixture();
    const result = f.demo("sdk-call");
    const request = await f.sent;
    await vi.waitFor(() =>
      expect(f.broker.guideVoiceState("s", f.token)).toEqual({
        inputId: "local",
        callId: "sdk-call",
        guideId: request.guideId,
      }),
    );
    expect(f.broker.guideVoiceState("s", {})).toBeUndefined();
    f.broker.releaseGuideVoice("s", f.token, "old-guide");
    expect(f.broker.guideVoiceState("s", f.token)).toBeDefined();
    f.broker.releaseGuideVoice("s", f.token, request.guideId);
    await expect(result).resolves.toMatchObject({
      kind: "demo",
      injected: false,
      guide: { reason: "cleared" },
    });
    expect(f.backend.observe).toHaveBeenCalledTimes(1);
    expect(f.backend.clearGuide).toHaveBeenCalledWith(request.guideId);
    expect(f.broker.snapshot("s")).toMatchObject({ permission: "read", state: "active" });
    expect(f.broker.guideVoiceState("s", f.token)).toBeUndefined();
    f.broker.activity({ sessionId: "s", token: f.token, kind: "settled" });
    expect(f.broker.holds("s")).toBe(false);
    f.broker.releaseGuideVoice("s", f.token, request.guideId);
    expect(f.broker.holds("s")).toBe(false);
  });
  it("releases sharing if the target closes between observation and annotation", async () => {
    const f = await fixture();
    f.backend.windows.mockResolvedValueOnce([]);
    await expect(f.demo()).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
    expect(f.broker.holds("s")).toBe(false);
    expect(f.backend.guide).not.toHaveBeenCalled();
    expect(f.backend.stop).toHaveBeenCalledOnce();
  });

  it.each(["target", "unavailable"] as const)(
    "%s invalidation releases sharing without observing a replacement",
    async (reason) => {
      const f = await fixture();
      const result = f.demo();
      const request = await f.sent;
      f.broker.guideInvalidated({ ...request, reason });
      await expect(result).resolves.toMatchObject({
        kind: "demo",
        injected: false,
        guide: { reason },
      });
      expect(f.broker.holds("s")).toBe(false);
      expect(f.backend.observe).toHaveBeenCalledTimes(1);
      expect(f.backend.stop).toHaveBeenCalledOnce();
    },
  );

  it("keeps the same target through a title change and refreshes the visible sharing title", async () => {
    vi.useFakeTimers();
    const f = await fixture();
    f.backend.windows.mockResolvedValueOnce([
      { target, title: "Updated document", bounds, dpi: 144 },
    ]);
    const result = f.demo();
    const request = await f.sent;
    f.broker.guideInvalidated({ ...request, reason: "content" });
    await vi.advanceTimersByTimeAsync(COMPUTER_GUIDE_LIMITS.settleMs);
    await expect(result).resolves.toMatchObject({ observation: { observationId: "obs-2" } });
    expect(f.broker.snapshot("s")?.title).toBe("Updated document");
    expect(f.broker.holds("s")).toBe(true);
  });

  it("stop during post-input settling prevents a late observation and cannot affect a new task", async () => {
    vi.useFakeTimers();
    const f = await fixture();
    const result = f.demo();
    const rejected = expect(result).rejects.toThrow();
    const request = await f.sent;
    f.broker.guideInvalidated({ ...request, reason: "input" });
    await vi.advanceTimersByTimeAsync(0);
    f.broker.stop("s");
    const { choices } = await f.broker.choices("s");
    const replacement = await f.broker.begin("s", choices[0].id, "foreground", "read");
    const stops = f.backend.stop.mock.calls.length;
    await vi.advanceTimersByTimeAsync(COMPUTER_GUIDE_LIMITS.settleMs);
    await rejected;
    f.broker.guideInvalidated({ ...request, reason: "target" });
    expect(f.broker.snapshot("s")?.id).toBe(replacement.id);
    expect(f.backend.stop).toHaveBeenCalledTimes(stops);
    expect(f.backend.observe).toHaveBeenCalledTimes(1);
  });

  it("waits for the user, ignores stale/duplicate events, clears and independently observes before the next step", async () => {
    vi.useFakeTimers();
    const f = await fixture();
    const result = f.demo();
    const request = await f.sent;
    f.broker.guideInvalidated({ guideId: "old", observationId: "obs-1", reason: "input" });
    await Promise.resolve();
    expect(f.backend.observe).toHaveBeenCalledTimes(1);
    f.broker.guideInvalidated({ ...request, reason: "input" });
    f.broker.guideInvalidated({ ...request, reason: "content" });
    await vi.advanceTimersByTimeAsync(COMPUTER_GUIDE_LIMITS.settleMs);
    await expect(result).resolves.toMatchObject({
      kind: "demo",
      injected: false,
      guide: { state: "changed", reason: "input" },
      observation: { observationId: "obs-2" },
    });
    expect(f.backend.clearGuide).toHaveBeenCalledExactlyOnceWith(request.guideId);
    expect(f.backend.stop).not.toHaveBeenCalled();
    expect(f.broker.holds("s")).toBe(true);
    await expect(f.demo()).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  });

  it("expires the layer without inventing evidence or automatically repeating a step", async () => {
    vi.useFakeTimers();
    const f = await fixture();
    const result = f.demo();
    await f.sent;
    await vi.advanceTimersByTimeAsync(COMPUTER_GUIDE_LIMITS.waitMs);
    await expect(result).resolves.toMatchObject({ guide: { state: "expired", reason: "expired" } });
    expect(f.backend.observe).toHaveBeenCalledTimes(1);
    expect(f.backend.guide).toHaveBeenCalledTimes(1);
    expect(f.broker.snapshot("s")?.guide?.state).toBe("expired");
    await expect(f.demo()).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  });

  it.each(["stopped", "access", "session"])(
    "%s revokes a pending guide and prevents new evidence",
    async (kind) => {
      const f = await fixture();
      const result = f.demo();
      const rejected = expect(result).rejects.toThrow();
      const request = await f.sent;
      if (kind === "access") f.broker.activity({ kind: "access", sessionId: "s" });
      else if (kind === "session") f.broker.viewing("other");
      else f.broker.stop("s");
      f.broker.guideInvalidated({ ...request, reason: "input" });
      await rejected;
      expect(f.backend.stop).toHaveBeenCalled();
      expect(f.backend.observe).toHaveBeenCalledTimes(1);
      expect(f.backend.clearGuide).toHaveBeenCalledWith(request.guideId);
    },
  );

  it("rejects a late show response after cancellation", async () => {
    const f = await fixture();
    const response = deferred<{ guideId: string; observationId: string }>();
    const started = deferred<ComputerNativeGuide>();
    f.backend.guide.mockImplementation(async (request) => {
      started.resolve(request);
      return response.promise;
    });
    const result = f.demo();
    const rejected = expect(result).rejects.toThrow();
    const request = await started.promise;
    f.broker.stop("s");
    response.resolve({ guideId: request.guideId, observationId: request.observationId });
    await rejected;
    expect(f.broker.snapshot("s")).toBeNull();
    expect(f.backend.observe).toHaveBeenCalledTimes(1);
  });

  it("does not claim display when native freshness rejects the old screenshot", async () => {
    const f = await fixture();
    f.backend.guide.mockRejectedValueOnce(new Error("Computer helper: stale_guide"));
    await expect(f.demo()).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
    expect(f.broker.snapshot("s")?.guide).toBeUndefined();
    expect(f.broker.holds("s")).toBe(true);
    expect(f.backend.clearGuide).toHaveBeenCalledOnce();
  });

  it("keeps background suggestions screenshot-free and refuses a screen layer", async () => {
    const f = await fixture(true);
    await expect(f.demo()).rejects.toThrow("COMPUTER_GUIDE_FOREGROUND");
    expect(f.backend.guide).not.toHaveBeenCalled();
    expect(f.backend.observe).not.toHaveBeenCalled();
    expect(f.broker.holds("s")).toBe(true);
  });
});
