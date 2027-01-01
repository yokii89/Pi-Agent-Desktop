import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionActivity } from "../session/sessionActivity";

const f = vi.hoisted(() => {
  const windowEvents = new Map<string, () => void>();
  const systemEvents = new Map<string, () => void>();
  const webEvents = new Map<string, () => void>();
  const contents = {
    send: vi.fn(),
    isDestroyed: () => false,
    on: vi.fn((key, fn) => webEvents.set(key, fn)),
    off: vi.fn(),
  };
  const win = {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    webContents: contents,
    on: vi.fn((key, fn) => windowEvents.set(key, fn)),
    off: vi.fn(),
  };
  const service = {
    reserveContinuous: vi.fn(() => ({ id: "listen" })),
    releaseContinuous: vi.fn(async () => {}),
    begin: vi.fn(() => ({ id: "clip" })),
    transcribe: vi.fn(async () => "local words"),
  };
  const vad = {
    start: vi.fn(async () => {}),
    accept: vi.fn(async () => ({ speech: false, segments: [new Float32Array(8000)] })),
    stop: vi.fn(async () => {}),
  };
  const broker = {
    guideVoiceState: vi.fn<() => { inputId: string; callId: string; guideId: string } | undefined>(
      () => undefined,
    ),
    hasExecutingAction: vi.fn(() => false),
    stop: vi.fn(),
    releaseGuideVoice: vi.fn(),
  };
  return {
    windowEvents,
    systemEvents,
    webEvents,
    win,
    service,
    vad,
    broker,
    token: {} as object | null,
    watched: "session" as string | null,
    state: "idle",
    prompt: vi.fn(async () => "started"),
    feedback: vi.fn(async () => {}),
    abort: vi.fn(async () => {}),
    activity: undefined as ((event: SessionActivity) => void) | undefined,
  };
});
vi.mock("electron", () => ({
  app: { getAppPath: () => "app" },
  powerMonitor: { on: (key: string, fn: () => void) => f.systemEvents.set(key, fn), off: vi.fn() },
  utilityProcess: { fork: vi.fn() },
}));
vi.mock("../window/createMainWindow", () => ({ getMainWindow: () => f.win }));
vi.mock("../window/tray", () => ({ setContinuousVoiceTrayStatus: vi.fn() }));
vi.mock("./vadRuntime", () => ({
  VoiceVadRuntime: class {
    start = f.vad.start;
    accept = f.vad.accept;
    stop = f.vad.stop;
  },
}));
vi.mock("./vadModel", () => ({ ensureVoiceVadModel: async () => "pinned.onnx" }));
vi.mock("./voiceHost", () => ({ getVoiceHost: () => ({ service: f.service }) }));
vi.mock("../computer/computerHost", () => ({ getComputerHost: () => ({ broker: f.broker }) }));
vi.mock("../session/piSession", () => ({
  getSessionProcessToken: () => f.token,
  hasPendingSessionRequests: () => false,
  promptSession: f.prompt,
  guideFeedbackSession: f.feedback,
  abortSession: f.abort,
}));
vi.mock("../session/runtimeCoordinator", () => ({
  getRuntimeState: () => f.state,
  getWatchedSession: () => f.watched,
}));
vi.mock("../session/sessionActivity", () => ({
  subscribeSessionActivity: (fn: typeof f.activity) => {
    f.activity = fn;
    return () => {};
  },
}));
vi.mock("../settings/settings", () => ({
  subscribeVoiceSettings: () => () => {},
  subscribeNativeFeatureSettings: () => () => {},
}));

import { continuousVoiceHolds, noteContinuousVoiceViewing } from "./continuousLifecycle";
import { getContinuousVoiceHost } from "./continuousVoiceHost";

beforeEach(() => {
  vi.clearAllMocks();
  f.token = {};
  f.watched = "session";
  f.state = "idle";
  f.broker.guideVoiceState.mockReturnValue(undefined);
  f.broker.hasExecutingAction.mockReturnValue(false);
});
afterEach(async () => {
  await getContinuousVoiceHost().dispose();
});
const tick = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
it("only the viewed real Runtime accepts local idle input, with a second idle gate and no desktop consent", async () => {
  const host = getContinuousVoiceHost();
  await host.controller.start(17, "session");
  expect(continuousVoiceHolds("session")).toBe(true);
  await host.controller.batch(17, { id: "listen", sequence: 1, samples: new Float32Array(2560) });
  await tick();
  expect(f.prompt).toHaveBeenCalledWith("session", "local words", {
    source: "local",
    requireIdle: true,
    timeoutMs: 10000,
  });
  expect(f.broker.stop).not.toHaveBeenCalled();
  f.token = {};
  host.controller.reconcile();
  expect(host.controller.snapshot().listening).toBeUndefined();
  expect(continuousVoiceHolds("session")).toBe(false);
});
it("rechecks the same Guide and wakes it only after the SDK acknowledges steering", async () => {
  const host = getContinuousVoiceHost();
  f.state = "running";
  f.broker.guideVoiceState.mockReturnValue({
    inputId: "original",
    callId: "call",
    guideId: "guide",
  });
  await host.controller.start(17, "session");
  let accept!: () => void;
  f.feedback.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        accept = resolve;
      }),
  );
  await host.controller.batch(17, { id: "listen", sequence: 1, samples: new Float32Array(2560) });
  await tick();
  expect(f.feedback).toHaveBeenCalledWith("session", f.token, "original", "call", "local words");
  expect(f.broker.releaseGuideVoice).not.toHaveBeenCalled();
  accept();
  await tick();
  expect(f.broker.releaseGuideVoice).toHaveBeenCalledWith("session", f.token, "guide");
  expect(f.prompt).not.toHaveBeenCalled();
});
it.each([
  "hide",
  "minimize",
  "closed",
  "did-start-loading",
  "render-process-gone",
  "suspend",
  "lock-screen",
])("%s releases listening and cannot resume on its own", async (event) => {
  const host = getContinuousVoiceHost();
  await host.controller.start(17, "session");
  (f.windowEvents.get(event) ?? f.webEvents.get(event) ?? f.systemEvents.get(event))?.();
  expect(host.controller.snapshot().listening).toBeUndefined();
  expect(f.service.releaseContinuous).toHaveBeenCalledWith(17, "listen");
});
it("leaving the session or changing its access mode stops local input without granting a window", async () => {
  const host = getContinuousVoiceHost();
  await host.controller.start(17, "session");
  noteContinuousVoiceViewing(null);
  expect(host.controller.snapshot().listening).toBeUndefined();
  await host.controller.start(17, "session");
  f.activity?.({ kind: "access", sessionId: "session" });
  expect(host.controller.snapshot().ended?.reason).toBe("VOICE_IDENTITY");
  expect(f.prompt).not.toHaveBeenCalled();
  expect(f.feedback).not.toHaveBeenCalled();
});
