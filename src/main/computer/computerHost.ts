import { join } from "node:path";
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
import {
  getSessionComputerWait,
  revokeSessionComputerInput,
  subscribeSessionActivity,
} from "../session/sessionActivity";
import { getSessionCwd } from "../session/sessionCwdRegistry";
import { getSettings, subscribeNativeFeatureSettings, updateSettings } from "../settings/settings";
import { areSessionAccessModesConfirmed } from "../view/viewHost";
import { noteContinuousVoiceContext } from "../voice/continuousLifecycle";
import { createDesktopVoiceHost } from "../voice/desktopVoiceHost";
import { getMainWindow } from "../window/createMainWindow";
import { ensureTrayForHide, setComputerTrayStatus } from "../window/tray";
import { registerComputerLifecycle } from "./computerLifecycle";
import { ComputerConsentBroker } from "./consentBroker";
import { type ComputerHelperClient, startComputerHelper } from "./helperClient";
import { computerHelperPath } from "./helperPath";
import { ComputerTaskBroker } from "./taskBroker";
import { cleanupComputerTaskEvidence } from "./taskEvidence";

let host:
  | {
      broker: ComputerTaskBroker;
      consent: ComputerConsentBroker;
      voice: ReturnType<typeof createDesktopVoiceHost>["controller"];
      dispose: () => void;
    }
  | undefined;

/** Construction is cheap. The helper is started only when the local target picker is opened. */
export function getComputerHost() {
  if (host) return host;
  const evidenceRoot = join(app.getPath("userData"), "computer-evidence");
  cleanupComputerTaskEvidence(evidenceRoot);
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
          broker.pause("helper_exit");
        }
      });
      created.subscribe((event) => {
        if (helper !== created) return;
        voiceHost?.event(event);
      });
      try {
        const hello = await created.ready;
        if (hello.fixtureInput || helper !== created) throw new Error("COMPUTER_UNAVAILABLE");
        if (!hello.capabilities.includes("continuousDesktop")) throw new Error("COMPUTER_HELPER");
      } catch (error) {
        if (helper === created) dropHelper();
        if (error instanceof Error && error.message === "COMPUTER_HELPER") throw error;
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
  const consent = new ComputerConsentBroker({
    read: () => ({
      enabled: getSettings().nativeFeatures.computer,
      version: getSettings().computerConsentVersion,
    }),
    save: (enabled, version) => {
      updateSettings({
        nativeFeatures: { ...getSettings().nativeFeatures, computer: enabled },
        computerConsentVersion: version,
      });
    },
    changed: (snapshot) => {
      const win = getMainWindow();
      if (win && !win.isDestroyed()) win.webContents.send(COMPUTER_IPC.consentChanged, snapshot);
    },
  });
  const broker = new ComputerTaskBroker({
    backend: {
      windows: async (signal) => (await backend()).request("windows", undefined, signal),
      desktopWindows: async (query, signal) =>
        (await backend()).request("desktopWindows", query, signal),
      window: async (target, signal) => (await backend()).request("desktopWindow", target, signal),
      observe: async (target, signal) => (await backend()).request("observe", target, signal),
      observeControls: async (target, signal) =>
        (await backend()).request("observeControls", target, signal),
      act: async (request, signal) => (await backend()).request("act", request, signal),
      watch: async (enabled) => {
        await (await backend()).request("watch", { enabled });
      },
      // Stop and guardian cleanup are independent of a blocked UIA worker.
      stop: dropHelper,
    },
    enabled: () => consent.allowed,
    ensureConsent: (signal) => consent.ensure(signal),
    toolWait: (binding) =>
      getSessionComputerWait(binding.sessionId, binding.token, binding.inputId, binding.callId),
    revokeInput: revokeSessionComputerInput,
    evidenceRoot,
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
      const current = () => broker.active()?.id === snapshot.id;
      const reveal = (error?: unknown) => {
        if (!current()) return;
        const win = getMainWindow();
        if (!win || win.isDestroyed()) return;
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        win.webContents.send(COMPUTER_IPC.reveal, {
          sessionId: snapshot.sessionId,
          taskId: snapshot.id,
          ...(error instanceof Error ? { error: error.message.slice(0, 128) } : {}),
        });
      };
      setComputerTrayStatus(
        snapshot.state === "armed" || snapshot.state === "active" || snapshot.state === "paused"
          ? {
              title: snapshot.title,
              statusKey:
                snapshot.state === "paused"
                  ? "computer.paused"
                  : snapshot.state === "armed"
                    ? "computer.task.ready"
                    : `computer.task.${snapshot.progress?.activity ?? "thinking"}`,
              paused: snapshot.state === "paused",
              reveal: () => reveal(),
              pause: () => {
                if (current()) broker.pause("user_paused");
              },
              resume: () => {
                if (current()) void broker.resume(snapshot.sessionId).catch(reveal);
              },
              stop: () => {
                if (current()) broker.stop(snapshot.sessionId);
              },
            }
          : undefined,
      );
      const win = getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send(COMPUTER_IPC.changed, snapshot);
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
    consent.cancel();
    if (broker.active() && !ensureTrayForHide()) broker.pause("status_unavailable");
  };
  const unlisten = subscribeSessionActivity((event) => {
    voiceHost?.activity(event);
    broker.activity(event);
  });
  const unsettings = subscribeNativeFeatureSettings(() => {
    consent.refresh();
    if (!consent.allowed) {
      voiceHost?.cancel();
      broker.invalidate("disabled");
      dropHelper();
    }
    voiceHost?.refresh();
  });
  const suspend = () => {
    voiceHost?.cancel();
    consent.cancel();
    broker.pause("suspended");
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
    window?.on("closed", disconnect);
    window?.webContents.on("did-start-loading", disconnect);
    window?.webContents.on("render-process-gone", disconnect);
  };
  const unbindWindow = () => {
    window?.off("hide", invalidate);
    window?.off("minimize", invalidate);
    window?.off("closed", disconnect);
    if (window && !window.webContents.isDestroyed()) {
      window.webContents.off("did-start-loading", disconnect);
      window.webContents.off("render-process-gone", disconnect);
    }
    window = null;
  };
  const disconnect = () => {
    voiceHost?.cancel(true);
    consent.cancel();
    broker.pause("renderer_reloaded");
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
    consent,
    voice: voiceHost.controller,
    dispose: () => {
      host = undefined;
      voiceHost?.close();
      consent.cancel();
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
