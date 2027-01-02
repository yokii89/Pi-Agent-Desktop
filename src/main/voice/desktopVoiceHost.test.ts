import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DictationUpdate } from "../../shared/dictation";
import { DEFAULT_VOICE_SETTINGS } from "../../shared/voice";
import type { ComputerHelperClient } from "../computer/helperClient";
import type { ComputerTaskBroker, ComputerVoiceBinding } from "../computer/taskBroker";

const f = vi.hoisted(() => ({
  register: vi.fn(),
  unregister: vi.fn(),
  settings: {} as { voice: typeof DEFAULT_VOICE_SETTINGS; nativeFeatures: { computer: boolean } },
  changed: undefined as (() => void) | undefined,
  token: {},
  binding: undefined as ComputerVoiceBinding | undefined,
  begin: vi.fn(),
  transcribe: vi.fn(),
  cancel: vi.fn(),
  voiceUpdate: undefined as ((update: DictationUpdate) => void) | undefined,
  prompt: vi.fn(),
  interrupt: vi.fn(),
  win: {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    webContents: { id: 7, send: vi.fn() },
  },
}));
vi.mock("electron", () => ({ globalShortcut: { register: f.register, unregister: f.unregister } }));
vi.mock("../settings/settings", () => ({
  getSettings: () => f.settings,
  subscribeVoiceSettings: (listener: () => void) => {
    f.changed = listener;
    return () => {
      f.changed = undefined;
    };
  },
}));
vi.mock("../session/piSession", () => ({
  getSessionProcessToken: () => f.token,
  interruptSession: f.interrupt,
  promptSession: f.prompt,
}));
vi.mock("../window/createMainWindow", () => ({ getMainWindow: () => f.win }));
vi.mock("../window/tray", () => ({ setVoiceTrayStatus: vi.fn() }));
vi.mock("./voiceHost", () => ({
  createVoiceDictation: (changed: (update: DictationUpdate) => void) => {
    f.voiceUpdate = changed;
    return { start: f.begin, batch: vi.fn(async () => {}), finish: f.transcribe, cancel: f.cancel };
  },
}));

import { createDesktopVoiceHost } from "./desktopVoiceHost";

const hosts: ReturnType<typeof createDesktopVoiceHost>[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  f.settings = {
    voice: { ...DEFAULT_VOICE_SETTINGS, holdToTalk: true },
    nativeFeatures: { computer: true },
  };
  f.token = {};
  f.binding = {
    sessionId: "s",
    token: f.token,
    taskId: "task",
    target: { pid: 1, hwnd: "2", created: "3" },
    generation: "g",
    title: "Selected",
    interrupted: false,
  };
  f.register.mockReturnValue(true);
  f.begin.mockResolvedValue({ id: "clip" });
  f.transcribe.mockImplementation(async () => {
    f.voiceUpdate?.({ id: "clip", sequence: 1, text: "hello" });
  });
  f.cancel.mockResolvedValue(undefined);
  f.prompt.mockResolvedValue("started");
});
afterEach(() => {
  for (const host of hosts.splice(0)) host.close();
  vi.useRealTimers();
});
async function flush() {
  for (let i = 0; i < 24; i++) await Promise.resolve();
}
function fixture() {
  const request = vi.fn(async () => null);
  const helper = { request } as unknown as ComputerHelperClient;
  const release = vi.fn();
  const retain = vi.fn(() => release);
  const broker = {
    voiceBinding: () => f.binding,
    voiceMatches: () => !!f.binding,
    validateVoice: vi.fn(async () => true),
    snapshot: () => ({ id: "task" }),
    active: vi.fn(() => ({ id: "task", sessionId: "s" })),
    pause: vi.fn(() => {
      f.binding = undefined;
    }),
    stop: vi.fn(() => {
      f.binding = undefined;
    }),
  };
  const host = createDesktopVoiceHost({
    broker: broker as unknown as ComputerTaskBroker,
    helper: () => helper,
    retain,
  });
  hosts.push(host);
  host.controller.ready(7);
  return { host, broker, request, retain, release };
}
describe("desktop voice shortcut and monitor lifetime", () => {
  it.each(["viewing", "access", "reload", "exit", "model"] as const)(
    "%s cancels original capture and cannot resume on return",
    async (reason) => {
      const g = fixture();
      g.host.refresh();
      await flush();
      g.host.event({ v: 2, event: "voicePressed", gestureId: 1, epoch: 1, atMs: 1 });
      await flush();
      if (reason === "viewing") g.host.viewing("another");
      else
        g.host.activity(
          reason === "access"
            ? { sessionId: "s", kind: "access" }
            : { sessionId: "s", token: f.token, kind: reason },
        );
      expect(f.cancel).toHaveBeenCalled();
      expect(g.host.controller.snapshot().clip).toBeUndefined();
      g.host.viewing("s");
      expect(g.host.controller.snapshot().clip).toBeUndefined();
      expect(f.prompt).not.toHaveBeenCalled();
    },
  );
  it("reserves only the selected chord while a task is available and unregisters on close", async () => {
    const g = fixture();
    g.host.refresh();
    await flush();
    expect(f.register).toHaveBeenCalledWith("Control+Shift+Space", expect.any(Function));
    expect(g.request).toHaveBeenCalledWith("voiceShortcut", { shortcut: "Control+Shift+Space" });
    expect(g.host.controller.snapshot().availability).toBe("ready");
    g.host.close();
    expect(f.unregister).toHaveBeenCalledWith("Control+Shift+Space");
  });
  it("reports conflicts and never records when reservation or native configuration fails", async () => {
    f.register.mockReturnValue(false);
    const g = fixture();
    g.host.refresh();
    await flush();
    expect(g.host.controller.snapshot().availability).toBe("conflict");
    g.host.event({ v: 2, event: "voicePressed", gestureId: 1, epoch: 1, atMs: 1 });
    expect(f.begin).not.toHaveBeenCalled();
    f.register.mockReturnValue(true);
    g.request.mockRejectedValueOnce(new Error("native unavailable"));
    g.host.refresh();
    await flush();
    expect(f.unregister).toHaveBeenCalled();
  });
  it("stops input on modifier takeover but retains the original target until the chord completes", async () => {
    vi.useFakeTimers();
    const g = fixture();
    g.host.refresh();
    await flush();
    g.host.event({ v: 2, event: "takeover", epoch: 1, atMs: 1 });
    expect(g.broker.pause).toHaveBeenCalledWith("user_takeover");
    expect(g.retain).toHaveBeenCalledOnce();
    expect(g.release).not.toHaveBeenCalled();
    g.host.event({ v: 2, event: "voicePressed", gestureId: 1, epoch: 2, atMs: 2 });
    expect(g.retain).toHaveBeenCalledTimes(2);
    expect(g.release).toHaveBeenCalledOnce();
    expect(g.broker.pause).toHaveBeenCalledWith("voice_interrupted");
    expect(f.interrupt).not.toHaveBeenCalled();
    await flush();
    const id = g.host.controller.snapshot().clip?.id;
    if (!id) throw new Error("Missing clip");
    g.host.controller.started(7, id);
    g.host.event({ v: 2, event: "voiceReleased", gestureId: 1, epoch: 3, atMs: 3 });
    await g.host.controller.transcribe(7, id);
    expect(f.prompt).not.toHaveBeenCalled();
    expect(g.host.controller.snapshot().drafts[0]).toMatchObject({
      sessionId: "s",
      text: "hello",
      interrupted: true,
    });
  });
  it("expires takeover context so an unrelated later chord cannot revive desktop authority", async () => {
    vi.useFakeTimers();
    const g = fixture();
    g.host.refresh();
    await flush();
    g.host.event({ v: 2, event: "takeover", epoch: 1, atMs: 1 });
    await vi.advanceTimersByTimeAsync(1501);
    await flush();
    expect(g.release).toHaveBeenCalledOnce();
    g.host.event({ v: 2, event: "voicePressed", gestureId: 1, epoch: 2, atMs: 2 });
    expect(f.begin).not.toHaveBeenCalled();
    expect(g.host.controller.snapshot().availability).toBe("waiting");
  });
  it("a retained terminal snapshot cannot pause a replacement desktop task", async () => {
    const g = fixture();
    g.host.refresh();
    await flush();
    g.host.event({ v: 2, event: "takeover", epoch: 1, atMs: 1 });
    g.broker.pause.mockClear();
    g.broker.active.mockReturnValue({ id: "replacement", sessionId: "other" });
    g.host.event({ v: 2, event: "voicePressed", gestureId: 1, epoch: 2, atMs: 2 });
    await flush();
    expect(g.broker.pause).not.toHaveBeenCalled();
    expect(f.prompt).not.toHaveBeenCalled();
  });
  it("cancels on global stop and persisted shortcut changes, disabling the previous native chord", async () => {
    const g = fixture();
    g.host.refresh();
    await flush();
    g.host.event({ v: 2, event: "voicePressed", gestureId: 1, epoch: 1, atMs: 1 });
    g.host.event({ v: 2, event: "stopped", epoch: 2, atMs: 2 });
    expect(g.broker.stop).toHaveBeenCalledWith("s");
    expect(f.cancel).toHaveBeenCalled();
    f.settings.voice.shortcut = "Control+Shift+F9";
    f.changed?.();
    await flush();
    expect(f.unregister).toHaveBeenCalledWith("Control+Shift+Space");
    expect(g.request).toHaveBeenCalledWith("voiceShortcut", { shortcut: null });
  });
});
