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
    flush: vi.fn(async () => ({ speech: false, segments: [] })),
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
    flush = f.vad.flush;
  },
}));
vi.mock("./vadModel", () => ({ ensureVoiceVadModel: async () => "pinned.onnx" }));
vi.mock("./voiceHost", () => ({
  getVoiceHost: () => ({
    service: f.service,
    audio: {
      create: async () => ({
        write: async () => "audio",
        read: async () => ({ mimeType: "audio/wav", bytes: new Uint8Array() }),
        remove: async () => {},
        dispose: async () => {},
      }),
    },
  }),
}));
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
  f.vad.accept.mockResolvedValue({ speech: false, segments: [] });
  f.broker.guideVoiceState.mockReturnValue(undefined);
  f.broker.hasExecutingAction.mockReturnValue(false);
});
afterEach(async () => {
  await getContinuousVoiceHost().dispose();
});
const tick = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
it("host disposal waits for the controller to retire its audio resources", async () => {
  const host = getContinuousVoiceHost();
  await host.controller.start(17, "session");
  let release!: () => void;
  f.service.releaseContinuous.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  let disposed = false;
  const disposing = host.dispose().then(() => {
    disposed = true;
  });
  await tick();
  expect(disposed).toBe(false);
  expect(host.controller.snapshot().listening).toBeUndefined();
  release();
  await disposing;
  expect(disposed).toBe(true);
});
async function finishExpression(
  controller: ReturnType<typeof getContinuousVoiceHost>["controller"],
) {
  f.vad.accept.mockResolvedValueOnce({ speech: false, segments: [new Float32Array(8000)] });
  await controller.batch(17, { id: "listen", sequence: 1, samples: new Float32Array(2560) });
  f.vad.accept.mockResolvedValue({ speech: false, segments: [] });
  for (let sequence = 2; sequence <= 14; sequence++)
    await controller.batch(17, { id: "listen", sequence, samples: new Float32Array(2560) });
  await tick();
}
it("only the viewed real Runtime accepts local idle input, with a second idle gate and no desktop consent", async () => {
  const host = getContinuousVoiceHost();
  await host.controller.start(17, "session");
  expect(continuousVoiceHolds("session")).toBe(true);
  await finishExpression(host.controller);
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
  await finishExpression(host.controller);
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
it("activity after microphone closure updates the send action without automatically submitting", async () => {
  const host = getContinuousVoiceHost();
  f.state = "running";
  await host.controller.start(17, "session");
  await finishExpression(host.controller);
  host.controller.stop();
  expect(host.controller.snapshot().items[0].canInterrupt).toBe(true);
  f.state = "idle";
  f.activity?.({ kind: "settled", sessionId: "session", token: f.token as object });
  const snapshot = f.win.webContents.send.mock.lastCall?.[1];
  expect(snapshot.items[0]).toMatchObject({ canSend: true, canInterrupt: false });
  expect(f.prompt).not.toHaveBeenCalled();
  await host.controller.action(snapshot.items[0].id, "send", "edited local words");
  expect(f.prompt).toHaveBeenCalledExactlyOnceWith("session", "edited local words", {
    source: "local",
    requireIdle: true,
    timeoutMs: 10000,
  });
  expect(f.broker.stop).not.toHaveBeenCalled();
});
it("a retained item's session cannot stop listening in another session when its permissions change", async () => {
  const host = getContinuousVoiceHost();
  f.state = "running";
  await host.controller.start(17, "session");
  await finishExpression(host.controller);
  host.controller.stop();
  f.watched = "another";
  await host.controller.start(17, "another");
  f.activity?.({ kind: "access", sessionId: "session" });
  expect(host.controller.snapshot().listening?.sessionId).toBe("another");
  expect(f.prompt).not.toHaveBeenCalled();
});
it.each(["hide", "access", "viewing"])(
  "%s during a stopped-listener abort cannot start a new input",
  async (reason) => {
    const host = getContinuousVoiceHost();
    f.state = "running";
    await host.controller.start(17, "session");
    await finishExpression(host.controller);
    host.controller.stop();
    let finish!: () => void;
    f.abort.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const sending = host.controller.action(
      host.controller.snapshot().items[0].id,
      "interrupt",
      "correction",
    );
    if (reason === "hide") f.windowEvents.get("hide")?.();
    else if (reason === "access") f.activity?.({ kind: "access", sessionId: "session" });
    else {
      noteContinuousVoiceViewing(null);
      noteContinuousVoiceViewing("session");
    }
    finish();
    await sending;
    expect(f.prompt).not.toHaveBeenCalled();
    expect(host.controller.snapshot().items[0]).toMatchObject({
      destination: "waiting",
      text: "correction",
    });
  },
);
