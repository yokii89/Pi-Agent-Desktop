import { app, type BrowserWindow, powerMonitor } from "electron";
import { COMPUTER_IPC, type ComputerPermission } from "../../shared/computer/tasks";
import { getCatalogSnapshot } from "../extension/contributionCatalog";
import {
  fetchSessionState,
  getSessionProcessToken,
  hasPendingSessionRequests,
} from "../session/piSession";
import {
  getRuntimeState,
  getWatchedSession,
  hasModeTransition,
} from "../session/runtimeCoordinator";
import { getSessionComputerWait, subscribeSessionActivity } from "../session/sessionActivity";
import { getSessionCwd } from "../session/sessionCwdRegistry";
import { getSettings, subscribeNativeFeatureSettings } from "../settings/settings";
import { areSessionAccessModesConfirmed } from "../view/viewHost";
import { noteContinuousVoiceContext } from "../voice/continuousLifecycle";
import { createDesktopVoiceHost } from "../voice/desktopVoiceHost";
import { getMainWindow } from "../window/createMainWindow";
import { setComputerTrayStatus } from "../window/tray";
import { registerComputerLifecycle } from "./computerLifecycle";
import { type ComputerHelperClient, startComputerHelper } from "./helperClient";
import { computerHelperPath } from "./helperPath";
import { ComputerTaskBroker } from "./taskBroker";

let host:
  | {
      broker: ComputerTaskBroker;
      voice: ReturnType<typeof createDesktopVoiceHost>["controller"];
      dispose: () => void;
    }
  | undefined;

/** Construction is cheap. The helper is started only when the local target picker is opened. */
export function getComputerHost() {
  if (host) return host;
  let helper: ComputerHelperClient | undefined;
  let window: BrowserWindow | null = null;
  let retained = 0;
  let deferredDrop = false;
  let voiceHost: ReturnType<typeof createDesktopVoiceHost> | undefined;
  const dropHelper = () => {
    if (retained > 0 && helper) {
      deferredDrop = true;
      const current = helper;
      void current.stop().catch(() => current.dispose());
      return;
    }
    deferredDrop = false;
    const previous = helper;
    helper = undefined;
    if (previous)
      void previous
        .stop()
        .catch(() => {})
        .finally(() => previous.dispose());
  };
  const backend = async () => {
    // A new picker/task can reuse the monitor while an older recording still retains it.
    deferredDrop = false;
    if (!helper) {
      const created = startComputerHelper(
        computerHelperPath({
          packaged: app.isPackaged,
          appPath: app.getAppPath(),
          resourcesPath: process.resourcesPath,
        }),
      );
      helper = created;
      created.onClosed(() => {
        if (helper === created) {
          helper = undefined;
          voiceHost?.cancel();
          broker.invalidate("helper_exit");
        }
      });
      created.subscribe((event) => {
        if (helper !== created) return;
        if (event.event === "guideInvalidated") broker.guideInvalidated(event);
        else voiceHost?.event(event);
      });
      try {
        const hello = await created.ready;
        if (hello.fixtureInput || helper !== created) throw new Error("COMPUTER_UNAVAILABLE");
      } catch {
        if (helper === created) dropHelper();
        throw new Error("COMPUTER_UNAVAILABLE");
      }
    }
    if (!helper) throw new Error("COMPUTER_UNAVAILABLE");
    return helper;
  };
  const modeConfirmed = (sessionId: string) =>
    !hasModeTransition(sessionId) &&
    areSessionAccessModesConfirmed(
      sessionId,
      getCatalogSnapshot(getSessionCwd(sessionId) ?? null)
        .entries.filter((entry) => entry.placement === "access-mode")
        .map((entry) => entry.key),
    );
  const access = async (sessionId: string, token: object): Promise<ComputerPermission | null> => {
    if (getSessionProcessToken(sessionId) !== token || !modeConfirmed(sessionId)) return null;
    const state = await fetchSessionState(sessionId, 5000);
    if (
      getSessionProcessToken(sessionId) !== token ||
      !modeConfirmed(sessionId) ||
      !state ||
      typeof state !== "object"
    )
      return null;
    if ((state as Record<string, unknown>).computerAvailable !== true) return null;
    const permission = (state as Record<string, unknown>).computerPermission;
    return permission === "read" || permission === "write" ? permission : null;
  };
  const broker = new ComputerTaskBroker({
    backend: {
      windows: async (signal) => (await backend()).request("windows", undefined, signal),
      guideWindows: async (signal) => {
        const client = await backend();
        const hello = await client.ready;
        if (!hello.capabilities.includes("guideWindowSearch")) throw new Error("COMPUTER_HELPER");
        return client.request("guideWindows", undefined, signal);
      },
      observe: async (target, signal) => (await backend()).request("observe", target, signal),
      observeControls: async (target, signal) =>
        (await backend()).request("observeControls", target, signal),
      act: async (request, signal) => (await backend()).request("act", request, signal),
      guide: async (request, signal) => (await backend()).request("guide", request, signal),
      clearGuide: async (guideId) => {
        await helper?.request("clearGuide", { guideId });
      },
      watch: async (enabled) => {
        await (await backend()).request("watch", { enabled });
      },
      // Stop and guardian cleanup are independent of a blocked UIA worker.
      stop: dropHelper,
    },
    enabled: () => getSettings().nativeFeatures.computer,
    visible: (sessionId) => {
      const win = getMainWindow();
      return (
        !!win &&
        !win.isDestroyed() &&
        win.isVisible() &&
        !win.isMinimized() &&
        getWatchedSession() === sessionId
      );
    },
    currentToken: getSessionProcessToken,
    access,
    guideWait: (binding) =>
      getSessionComputerWait(binding.sessionId, binding.token, binding.inputId, binding.callId),
    guideChanged: (snapshot) => {
      const win = getMainWindow();
      if (win && !win.isDestroyed()) win.webContents.send(COMPUTER_IPC.guideChanged, snapshot);
    },
    async owner(sessionId) {
      const token = getSessionProcessToken(sessionId);
      if (!token) throw new Error("COMPUTER_SESSION");
      if (!modeConfirmed(sessionId)) throw new Error("COMPUTER_ACCESS_UNRESOLVED");
      const state = await fetchSessionState(sessionId, 5000);
      const s = state && typeof state === "object" ? (state as Record<string, unknown>) : {};
      const model =
        s.model && typeof s.model === "object" ? (s.model as Record<string, unknown>) : {};
      const runtimeState = getRuntimeState(sessionId);
      if (!modeConfirmed(sessionId)) throw new Error("COMPUTER_ACCESS_UNRESOLVED");
      const permission = s.computerPermission;
      if (s.computerAvailable !== true) throw new Error("COMPUTER_TOOLS");
      if (permission !== "read" && permission !== "write") throw new Error("COMPUTER_TOOLS");
      return {
        token,
        permission,
        guideAvailable: s.computerGuideAvailable === true,
        idle:
          (runtimeState === "ready" || runtimeState === "idle") &&
          !hasPendingSessionRequests(sessionId) &&
          s.isStreaming === false &&
          s.isCompacting === false &&
          s.isRetrying !== true &&
          s.pendingMessageCount === 0 &&
          s.activeTaskCount === 0 &&
          s.computerAvailable === true,
        vision: Array.isArray(model.input) && model.input.includes("image"),
        modelLabel: typeof model.name === "string" ? model.name : String(model.id ?? ""),
      };
    },
    changed: (snapshot) => {
      voiceHost?.changed(snapshot);
      noteContinuousVoiceContext(snapshot.sessionId);
      setComputerTrayStatus(
        snapshot.state === "armed" || snapshot.state === "active"
          ? { title: snapshot.title, stop: () => broker.stop(snapshot.sessionId) }
          : undefined,
      );
      const win = getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send(COMPUTER_IPC.changed, snapshot);
        if (snapshot.confirmation) win.focus();
      }
    },
  });
  voiceHost = createDesktopVoiceHost({
    broker,
    helper: () => helper,
    retain: () => {
      retained++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        retained--;
        if (retained === 0 && deferredDrop) dropHelper();
      };
    },
  });
  const invalidate = () => {
    voiceHost?.cancel();
    broker.invalidate("window_hidden");
    dropHelper();
  };
  const unlisten = subscribeSessionActivity((event) => {
    voiceHost?.activity(event);
    broker.activity(event);
  });
  const unsettings = subscribeNativeFeatureSettings(() => {
    if (!getSettings().nativeFeatures.computer) {
      voiceHost?.cancel();
      broker.invalidate("disabled");
      dropHelper();
    }
    voiceHost?.refresh();
  });
  const suspend = () => {
    voiceHost?.cancel();
    broker.invalidate("suspended");
    dropHelper();
  };
  powerMonitor.on("suspend", suspend);
  powerMonitor.on("lock-screen", suspend);
  const bindWindow = () => {
    const next = getMainWindow();
    if (window === next) return;
    if (window) unbindWindow();
    window = next;
    window?.on("hide", invalidate);
    window?.on("minimize", invalidate);
    window?.on("closed", invalidate);
    window?.webContents.on("did-start-loading", disconnect);
    window?.webContents.on("render-process-gone", disconnect);
  };
  const unbindWindow = () => {
    window?.off("hide", invalidate);
    window?.off("minimize", invalidate);
    window?.off("closed", invalidate);
    if (window && !window.webContents.isDestroyed()) {
      window.webContents.off("did-start-loading", disconnect);
      window.webContents.off("render-process-gone", disconnect);
    }
    window = null;
  };
  const disconnect = () => {
    voiceHost?.cancel(true);
    invalidate();
  };
  bindWindow();
  const unlife = registerComputerLifecycle({
    holds: (id) => broker.holds(id),
    viewing: (id) => {
      voiceHost?.viewing(id);
      broker.viewing(id);
    },
    dispose: () => host?.dispose(),
  });
  host = {
    broker,
    voice: voiceHost.controller,
    dispose: () => {
      host = undefined;
      voiceHost?.close();
      unlife();
      broker.close();
      dropHelper();
      unlisten();
      unsettings();
      unbindWindow();
      powerMonitor.off("suspend", suspend);
      powerMonitor.off("lock-screen", suspend);
    },
  };
  return host;
}
