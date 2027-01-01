import type { BrowserWindow } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

const f = await vi.hoisted(async () => {
  const { EventEmitter } = await import("node:events");
  return {
    app: Object.assign(new EventEmitter(), { quit: vi.fn() }),
    updater: Object.assign(new EventEmitter(), { quitAndInstall: vi.fn() }),
    active: false,
    saveSettings: vi.fn(),
    window: new EventEmitter(),
    stop: vi.fn(),
    pending: null as Promise<void> | null,
    speech: undefined as Promise<void> | undefined,
    disposeSpeech: vi.fn(),
  };
});
vi.mock("electron", () => ({ app: f.app }));
vi.mock("electron-updater", () => ({ autoUpdater: f.updater }));
vi.mock("./createMainWindow", () => ({ getMainWindow: () => null }));
vi.mock("./tray", () => ({
  markQuitting: vi.fn(),
  cancelQuitting: vi.fn(),
  isQuittingApp: () => false,
  ensureTrayForHide: () => true,
}));
vi.mock("../settings/settings", () => ({
  getSettings: () => ({ closeAction: "ask" }),
  isSettingsReadOnly: () => true,
  updateSettings: f.saveSettings,
}));
vi.mock("../proc/procService", () => ({
  procService: { listAllAlive: () => (f.active ? [{ pid: 1, name: "task" }] : []) },
}));
vi.mock("../remote/desktopAuth", () => ({ pendingDesktopRefresh: () => f.pending }));
vi.mock("../remote/remoteService", () => ({ remoteService: { stop: f.stop } }));
vi.mock("../voice/voiceHost", () => ({ disposeVoiceHost: () => f.disposeSpeech() }));
vi.mock("../terminal/terminal", () => ({ liveTerminalCount: () => 0 }));
vi.mock("../session/piSession", () => ({ listLiveSessions: () => [] }));

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  f.active = false;
  f.pending = null;
  f.speech = undefined;
  f.disposeSpeech.mockImplementation(() => f.speech);
  f.app.removeAllListeners();
  f.window.removeAllListeners();
  f.updater.removeAllListeners();
  f.app.quit.mockImplementation(() => {
    const preventDefault = vi.fn();
    f.app.emit("before-quit", { preventDefault });
    if (!preventDefault.mock.calls.length) f.app.emit("quit", {}, 0);
  });
  (await import("./quitLifecycle")).registerQuitLifecycle();
  (await import("../updater/updaterService")).initUpdater();
});

function mainWindow() {
  const send = vi.fn();
  const hide = vi.fn();
  const win = Object.assign(f.window, {
    isDestroyed: () => false,
    isVisible: () => true,
    focus: vi.fn(),
    hide,
    webContents: { isDestroyed: () => false, on: vi.fn(), send },
  }) as unknown as BrowserWindow;
  return { win, send, hide };
}

describe("update installation waits for a confirmed exit", () => {
  it.each(["quit", "tray"])(
    "allows %s without persisting defaults when settings are read-only",
    async (action) => {
      const { attachClosePrompt, decideClosePrompt } = await import("./closePrompt");
      const { win, send, hide } = mainWindow();
      attachClosePrompt(win);
      f.window.emit("close", { preventDefault: vi.fn() });
      decideClosePrompt(win, {
        id: send.mock.calls[0][1].id,
        kind: "window",
        action,
        remember: true,
      });
      expect(f.saveSettings).not.toHaveBeenCalled();
      expect(action === "quit" ? f.app.quit : hide).toHaveBeenCalledOnce();
    },
  );

  it("does not run the installer before download or when exiting with an error", async () => {
    const { installUpdate } = await import("../updater/updaterService");
    expect(installUpdate).toThrow();
    expect(f.app.quit).not.toHaveBeenCalled();
    f.updater.emit("update-downloaded");
    f.app.quit.mockImplementationOnce(() => f.app.emit("quit", {}, 1));
    installUpdate();
    expect(f.updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("leaves the phone connected when the user cancels the process prompt", async () => {
    const { attachClosePrompt, decideClosePrompt } = await import("./closePrompt");
    const { installUpdate } = await import("../updater/updaterService");
    const { win, send } = mainWindow();
    attachClosePrompt(win);
    f.active = true;
    f.updater.emit("update-downloaded");
    installUpdate();
    expect(send.mock.calls[0][1]).toMatchObject({ kind: "process-quit" });
    decideClosePrompt(win, {
      id: send.mock.calls[0][1].id,
      kind: "process-quit",
      action: "cancel",
    });
    expect(f.stop).not.toHaveBeenCalled();
    expect(f.disposeSpeech).not.toHaveBeenCalled();
    expect(f.updater.quitAndInstall).not.toHaveBeenCalled();
    f.active = false;
    f.app.quit();
    expect(f.updater.quitAndInstall).not.toHaveBeenCalled();
    expect(f.updater).toMatchObject({ autoInstallOnAppQuit: true });
  });

  it.each([true, false])(
    "waits for a pending rotation on exit, explicit update = %s",
    async (explicit) => {
      const { installUpdate } = await import("../updater/updaterService");
      f.updater.emit("update-downloaded");
      let finish!: () => void;
      f.pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const quit = vi.fn();
      f.app.once("quit", quit);
      if (explicit) {
        installUpdate();
        installUpdate();
      } else f.app.quit();
      f.app.quit();
      expect(f.stop).toHaveBeenCalledOnce();
      expect(quit).not.toHaveBeenCalled();
      expect(f.updater.quitAndInstall).not.toHaveBeenCalled();
      f.pending = null;
      finish();
      await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
      expect(quit).toHaveBeenCalledOnce();
      if (explicit) expect(f.updater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(false, true);
      else expect(f.updater.quitAndInstall).not.toHaveBeenCalled();
    },
  );

  it("waits for speech cancellation and worker exit before quitting", async () => {
    let finish!: () => void;
    f.speech = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const quit = vi.fn();
    f.app.once("quit", quit);
    f.app.quit();
    expect(quit).not.toHaveBeenCalled();
    f.speech = undefined;
    finish();
    await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
  });
});
