import { afterEach, beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  sessionId: "first",
  token: {},
  enabled: true,
  confirmed: true,
  transitioning: false,
  state: {} as Record<string, unknown>,
  fetchState: vi.fn<() => Promise<Record<string, unknown>>>(),
  settingsChanged: undefined as (() => void) | undefined,
  retain: undefined as (() => () => void) | undefined,
  helper: {
    ready: Promise.resolve({ fixtureInput: false, capabilities: ["continuousDesktop"] }),
    stop: vi.fn(async () => ({ epoch: 1, stoppedAtMs: 1 })),
    dispose: vi.fn(),
    request: vi.fn(async () => [
      { title: "Selected app", target: { pid: 1, hwnd: "2", created: "3" } },
    ]),
    onClosed: vi.fn(),
    subscribe: vi.fn(),
  },
  window: {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    on: vi.fn(),
    off: vi.fn(),
    focus: vi.fn(),
    show: vi.fn(),
    restore: vi.fn(),
    webContents: {
      isDestroyed: () => false,
      on: vi.fn(),
      off: vi.fn(),
      send: vi.fn(),
    },
  },
  tray: vi.fn<
    (status?: {
      title: string;
      pause?: () => void;
      resume?: () => void;
      reveal?: () => void;
      stop: () => void;
    }) => void
  >(),
}));
vi.mock("electron", () => ({
  app: { isPackaged: false, getAppPath: () => "fixture", getPath: () => "fixture" },
  powerMonitor: { on: vi.fn(), off: vi.fn() },
}));
vi.mock("./helperClient", () => ({ startComputerHelper: () => f.helper }));
vi.mock("./helperPath", () => ({ computerHelperPath: () => "fixture" }));
vi.mock("./computerLifecycle", () => ({ registerComputerLifecycle: () => () => {} }));
vi.mock("../session/piSession", () => ({
  getSessionProcessToken: () => f.token,
  hasPendingSessionRequests: () => false,
  fetchSessionState: () => f.fetchState(),
}));
vi.mock("../session/runtimeCoordinator", () => ({
  getRuntimeState: () => "ready",
  getWatchedSession: () => f.sessionId,
  hasModeTransition: () => f.transitioning,
}));
vi.mock("../view/viewHost", () => ({ areSessionAccessModesConfirmed: () => f.confirmed }));
vi.mock("../extension/contributionCatalog", () => ({
  getCatalogSnapshot: () => ({ entries: [] }),
}));
vi.mock("../session/sessionCwdRegistry", () => ({ getSessionCwd: () => undefined }));
vi.mock("../session/sessionActivity", () => ({
  subscribeSessionActivity: () => () => {},
  revokeSessionComputerInput: vi.fn(),
}));
vi.mock("../settings/settings", () => ({
  getSettings: () => ({ nativeFeatures: { computer: f.enabled }, computerConsentVersion: 1 }),
  subscribeNativeFeatureSettings: (listener: () => void) => {
    f.settingsChanged = listener;
    return () => {
      f.settingsChanged = undefined;
    };
  },
}));
vi.mock("../window/createMainWindow", () => ({ getMainWindow: () => f.window }));
vi.mock("../window/tray", () => ({ setComputerTrayStatus: f.tray }));
vi.mock("../voice/desktopVoiceHost", () => ({
  createDesktopVoiceHost: (deps: { retain: () => () => void }) => {
    f.retain = deps.retain;
    return {
      controller: {},
      viewing: vi.fn(),
      refresh: vi.fn(),
      changed: vi.fn(),
      activity: vi.fn(),
      event: vi.fn(),
      cancel: vi.fn(),
      close: vi.fn(),
    };
  },
}));

import { getComputerHost } from "./computerHost";

beforeEach(() => {
  vi.clearAllMocks();
  f.sessionId = "first";
  f.token = {};
  f.enabled = true;
  f.confirmed = true;
  f.transitioning = false;
  f.state = {
    isStreaming: false,
    isCompacting: false,
    isRetrying: false,
    pendingMessageCount: 0,
    activeTaskCount: 0,
    computerAvailable: true,
    computerPermission: "read",
    model: { input: ["image"], name: "Fixture" },
  };
  f.fetchState.mockImplementation(async () => f.state);
});
afterEach(async () => {
  getComputerHost().dispose();
  for (let i = 0; i < 8; i++) await Promise.resolve();
});
async function begin() {
  const host = getComputerHost();
  const {
    choices: [choice],
  } = await host.broker.choices(f.sessionId);
  await host.broker.begin(f.sessionId, choice.id, "foreground", "read");
  if (!f.retain) throw new Error("Missing voice retention");
  return { host, release: f.retain() };
}
it("reveals the original task when tray resume fails and ignores callbacks from an ended task", async () => {
  const { host } = await begin();
  host.broker.pause("user_paused");
  const callbacks = f.tray.mock.lastCall?.[0];
  expect(callbacks).toBeTruthy();
  f.state.model = { input: [], name: "Text only" };
  callbacks?.resume?.();
  await vi.waitFor(() =>
    expect(f.window.webContents.send).toHaveBeenCalledWith(
      "pidesk:computer:reveal",
      expect.objectContaining({ sessionId: f.sessionId, error: "COMPUTER_VISION" }),
    ),
  );
  expect(host.broker.active()?.state).toBe("paused");
  expect(f.window.show).toHaveBeenCalled();
  f.state.model = { input: ["image"], name: "Fixture" };
  host.broker.stop(f.sessionId);
  await begin();
  const replacement = host.broker.active();
  const sends = f.window.webContents.send.mock.calls.length;
  callbacks?.pause?.();
  callbacks?.stop();
  callbacks?.reveal?.();
  callbacks?.resume?.();
  expect(host.broker.active()?.id).toBe(replacement?.id);
  expect(host.broker.active()?.state).toBe("armed");
  expect(f.window.webContents.send.mock.calls.length).toBe(sends);
});

it.each(["unresolved", "transition"])(
  "rejects %s access before enumerating windows",
  async (state) => {
    f.confirmed = state !== "unresolved";
    f.transitioning = state === "transition";
    await expect(getComputerHost().broker.choices(f.sessionId)).rejects.toThrow(
      "COMPUTER_ACCESS_UNRESOLVED",
    );
    expect(f.fetchState).not.toHaveBeenCalled();
    expect(f.helper.request).not.toHaveBeenCalled();
  },
);

it.each(["runtime", "mode"])("rejects a late state response after %s changes", async (change) => {
  let resolve!: (state: Record<string, unknown>) => void;
  f.fetchState.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const pending = getComputerHost().broker.choices(f.sessionId);
  if (change === "runtime") f.token = {};
  else f.confirmed = false;
  resolve(f.state);
  await expect(pending).rejects.toThrow(
    change === "runtime" ? "COMPUTER_SESSION" : "COMPUTER_ACCESS_UNRESOLVED",
  );
  expect(f.helper.request).not.toHaveBeenCalled();
});

it.each(["read", null])(
  "rejects stale picker permissions when Runtime access becomes %s during enumeration",
  async (permission) => {
    f.state.computerPermission = "write";
    f.helper.request.mockImplementationOnce(async () => {
      // Tool availability can change without a new access-mode View acknowledgement.
      f.state = {
        ...f.state,
        computerAvailable: permission !== null,
        computerPermission: permission,
      };
      return [{ title: "Selected app", target: { pid: 1, hwnd: "2", created: "3" } }];
    });
    const { broker } = getComputerHost();
    await expect(broker.choices(f.sessionId)).rejects.toThrow("COMPUTER_PERMISSION");
    expect(f.helper.stop).toHaveBeenCalled();
    expect(broker.snapshot(f.sessionId)).toBeNull();
  },
);

it("does not let a cancelled permission refresh invalidate a newer window selection", async () => {
  let release!: (state: Record<string, unknown>) => void;
  f.fetchState.mockResolvedValueOnce(f.state).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const { broker } = getComputerHost();
  const pending = broker.choices(f.sessionId);
  const rejected = expect(pending).rejects.toThrow("COMPUTER_CANCELLED");
  await vi.waitFor(() => expect(f.fetchState).toHaveBeenCalledTimes(2));
  broker.stop(f.sessionId);
  const selection = await broker.choices(f.sessionId);
  release({ ...f.state, computerPermission: null, computerAvailable: false });
  await rejected;
  await expect(
    broker.begin(f.sessionId, selection.choices[0].id, "foreground", "read"),
  ).resolves.toMatchObject({ permission: "read", technique: "foreground" });
});

it("allows a text-only model to share readonly background controls", async () => {
  f.state.model = { input: ["text"], name: "Text only" };
  const { broker } = getComputerHost();
  const selection = await broker.choices(f.sessionId);
  expect(selection).toMatchObject({ permission: "read", foregroundAvailable: false });
  await expect(
    broker.begin(f.sessionId, selection.choices[0].id, "foreground", "read"),
  ).rejects.toThrow("COMPUTER_VISION");
  await expect(
    broker.begin(f.sessionId, selection.choices[0].id, "background", "read"),
  ).resolves.toMatchObject({ permission: "read", technique: "background" });
});

it.each(["foreground", "background"] as const)(
  "revokes %s sharing when the single settings switch is disabled",
  async (technique) => {
    const { broker } = getComputerHost();
    const {
      choices: [choice],
    } = await broker.choices(f.sessionId);
    await broker.begin(f.sessionId, choice.id, technique, "read");
    f.enabled = false;
    f.settingsChanged?.();
    expect(broker.active()).toBeNull();
    expect(broker.snapshot(f.sessionId)).toMatchObject({ state: "stopped", reason: "disabled" });
    expect(f.helper.stop).toHaveBeenCalled();
    f.enabled = true;
    f.settingsChanged?.();
    expect(broker.active()).toBeNull();
    await expect(broker.begin(f.sessionId, choice.id, technique, "read")).rejects.toThrow(
      "COMPUTER_SELECTION",
    );
  },
);

it("stops native input immediately, then disposes the revoked task's monitor on voice release", async () => {
  const { host, release } = await begin();
  host.broker.invalidate("session_changed");
  expect(f.helper.stop).toHaveBeenCalledOnce();
  expect(f.helper.dispose).not.toHaveBeenCalled();
  release();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  expect(f.helper.dispose).toHaveBeenCalledOnce();
});

it.each([false, true])(
  "keeps a monitor reused by another session's picker/task when old voice releases (armed: %s)",
  async (armed) => {
    const { host, release } = await begin();
    f.sessionId = "second";
    host.broker.viewing(f.sessionId);
    await expect(host.broker.choices(f.sessionId)).rejects.toThrow("COMPUTER_BUSY");
    host.broker.stop("first");
    const {
      choices: [choice],
    } = await host.broker.choices(f.sessionId);
    if (armed) await host.broker.begin(f.sessionId, choice.id, "foreground", "read");
    release();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(f.helper.dispose).not.toHaveBeenCalled();
    if (!armed) await host.broker.begin(f.sessionId, choice.id, "foreground", "read");
    expect(host.broker.voiceBinding()?.sessionId).toBe("second");
    expect(f.helper.request).toHaveBeenCalledTimes(2);
  },
);
