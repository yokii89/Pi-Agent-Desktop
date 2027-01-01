import { beforeEach, describe, expect, it, vi } from "vitest";
import { DICTATION_IPC } from "../../shared/dictation";
import { VOICE_IPC } from "../../shared/voice";
import type { DesktopVoiceController } from "./desktopVoice";

const fixture = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const events = new Map<string, (...args: unknown[]) => unknown>();
  const permissions = { setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() };
  const contents = {
    id: 17,
    mainFrame: {},
    getURL: () => "file:///pidesk/index.html",
    session: permissions,
    on: vi.fn((name, action) => events.set(name, action)),
    once: vi.fn((name, action) => events.set(name, action)),
  };
  const win = {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: vi.fn(() => false),
    webContents: contents,
    on: vi.fn((name, action) => events.set(name, action)),
  };
  const service = {
    begin: vi.fn(() => ({ id: "clip" })),
    transcribe: vi.fn(async () => "text"),
    cancel: vi.fn(async () => {}),
    install: vi.fn(async () => ({})),
    remove: vi.fn(async () => ({})),
    recordingFor: vi.fn(() => true),
  };
  const dictation = {
    start: vi.fn(async () => ({ id: "dictation" })),
    batch: vi.fn(async () => {}),
    finish: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
  };
  const desktop = {
    ready: vi.fn(() => ({})),
    started: vi.fn(),
    cancelFor: vi.fn(),
    acknowledge: vi.fn(),
    transcribe: vi.fn(async () => {}),
    batch: vi.fn(async () => {}),
  };
  return { handlers, events, permissions, contents, win, service, desktop, dictation };
});
vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      fixture.handlers.set(channel, handler),
  },
}));
vi.mock("../window/createMainWindow", () => ({ getMainWindow: () => fixture.win }));
vi.mock("./voiceHost", () => ({
  getVoiceHost: () => ({
    service: fixture.service,
    dictation: fixture.dictation,
    models: { snapshot: () => ({ models: [] }), cancelDownload: vi.fn() },
  }),
}));

import { registerVoiceIpc } from "./voiceIpc";
import { installVoicePermissions } from "./voicePermissions";

beforeEach(() => {
  vi.clearAllMocks();
  fixture.handlers.clear();
  fixture.events.clear();
  registerVoiceIpc(undefined, () => fixture.desktop as unknown as DesktopVoiceController);
});
const event = () => ({ sender: fixture.contents, senderFrame: fixture.contents.mainFrame });
describe("voice IPC and microphone boundaries", () => {
  it("starts and drains app-local dictation only for the visible main frame", async () => {
    const call = (channel: string, request?: unknown) =>
      fixture.handlers.get(channel)?.(event(), request);
    fixture.win.isMinimized.mockReturnValueOnce(true);
    expect(await call(DICTATION_IPC.start)).toEqual({
      ok: false,
      error: "VOICE_CAPTURE_LOST",
    });
    expect(fixture.dictation.start).not.toHaveBeenCalled();
    expect(await call(DICTATION_IPC.start)).toEqual({ ok: true, data: { id: "dictation" } });
    expect(fixture.dictation.start).toHaveBeenCalledExactlyOnceWith(17);
    const batch = { id: "dictation", sequence: 1, samples: new Float32Array(128) };
    expect(await call(DICTATION_IPC.batch, batch)).toMatchObject({ ok: true });
    expect(fixture.dictation.batch).toHaveBeenCalledExactlyOnceWith(17, batch);
    expect(await call(DICTATION_IPC.finish, "dictation")).toMatchObject({ ok: true });
    expect(fixture.dictation.finish).toHaveBeenCalledExactlyOnceWith(17, "dictation");
    expect(await call(DICTATION_IPC.cancel, "dictation")).toMatchObject({ ok: true });
    expect(fixture.dictation.cancel).toHaveBeenCalledExactlyOnceWith(17, "dictation");
    expect(await call(DICTATION_IPC.finish, {})).toMatchObject({
      ok: false,
      error: "VOICE_IDENTITY",
    });
  });
  it("owns desktop clip identity in the host and exposes no renderer-chosen task or destination", async () => {
    const call = (channel: string, request?: unknown) =>
      fixture.handlers.get(channel)?.(event(), request);
    expect(await call(VOICE_IPC.desktopStarted, {})).toMatchObject({
      ok: false,
      error: "VOICE_CANCELLED",
    });
    expect(await call(VOICE_IPC.desktopRelease, { id: "clip" })).toMatchObject({
      ok: false,
      error: "VOICE_CANCELLED",
    });
    await call(VOICE_IPC.desktopReady);
    expect(fixture.desktop.ready).toHaveBeenCalledExactlyOnceWith(17);
    await call(VOICE_IPC.desktopStarted, "clip");
    expect(fixture.desktop.started).toHaveBeenCalledExactlyOnceWith(17, "clip");
    const samples = new Float32Array(128);
    await call(VOICE_IPC.desktopBatch, {
      id: "clip",
      samples,
      sequence: 1,
      sessionId: "forged",
      destination: "send",
    });
    expect(fixture.desktop.batch).toHaveBeenCalledWith(
      17,
      expect.objectContaining({ id: "clip", samples, sequence: 1 }),
    );
    await call(VOICE_IPC.desktopRelease, "clip");
    expect(fixture.desktop.transcribe).toHaveBeenCalledExactlyOnceWith(17, "clip");
  });
  it("rejects non-main senders and subframes for every voice operation", async () => {
    for (const handler of fixture.handlers.values()) {
      expect(await handler({ ...event(), senderFrame: {} }, "whisper:small")).toEqual({
        ok: false,
        error: "UNTRUSTED_SENDER",
      });
      expect(await handler({ ...event(), sender: {} }, "whisper:small")).toEqual({
        ok: false,
        error: "UNTRUSTED_SENDER",
      });
    }
    expect(fixture.service.begin).not.toHaveBeenCalled();
    expect(fixture.service.install).not.toHaveBeenCalled();
  });
  it("validates model IDs and encoded request shapes inside the envelope", async () => {
    expect(await fixture.handlers.get(VOICE_IPC.install)?.(event(), "../../escape")).toEqual({
      ok: false,
      error: "VOICE_MODEL",
    });
    expect(await fixture.handlers.get(VOICE_IPC.transcribe)?.(event(), {})).toEqual({
      ok: false,
      error: "VOICE_AUDIO",
    });
    expect(await fixture.handlers.get(VOICE_IPC.begin)?.(event())).toEqual({
      ok: true,
      data: { id: "clip" },
    });
    expect(fixture.service.begin).toHaveBeenCalledWith(fixture.contents.id);
  });
  it("grants only main-window audio during an active capture and cancels on navigation", async () => {
    installVoicePermissions(fixture.win as never);
    const check = fixture.permissions.setPermissionCheckHandler.mock.calls[0][0];
    const request = fixture.permissions.setPermissionRequestHandler.mock.calls[0][0];
    const details = {
      isMainFrame: true,
      requestingUrl: fixture.contents.getURL(),
      mediaType: "audio",
    };
    expect(check(fixture.contents, "media", "", details)).toBe(true);
    for (const patch of [
      { isMainFrame: false },
      { requestingUrl: "https://site.invalid" },
      { mediaType: "video" },
    ])
      expect(check(fixture.contents, "media", "", { ...details, ...patch })).toBe(false);
    expect(check({}, "media", "", details)).toBe(false);
    const callback = vi.fn();
    request(fixture.contents, "media", callback, { ...details, mediaTypes: ["audio", "video"] });
    expect(callback).toHaveBeenCalledWith(false);
    fixture.service.recordingFor.mockReturnValueOnce(false);
    expect(check(fixture.contents, "media", "", details)).toBe(false);
    fixture.events.get("did-start-navigation")?.({}, "file:///elsewhere", false, true);
    expect(fixture.service.cancel).toHaveBeenCalledWith(fixture.contents.id);
  });
});
