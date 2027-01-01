import path from "node:path";
import { app, powerMonitor, utilityProcess } from "electron";
import { CONTINUOUS_VOICE_IPC } from "../../shared/continuousVoice";
import { getComputerHost } from "../computer/computerHost";
import {
  abortSession,
  getSessionProcessToken,
  guideFeedbackSession,
  hasPendingSessionRequests,
  promptSession,
} from "../session/piSession";
import { getRuntimeState, getWatchedSession } from "../session/runtimeCoordinator";
import { subscribeSessionActivity } from "../session/sessionActivity";
import { subscribeNativeFeatureSettings, subscribeVoiceSettings } from "../settings/settings";
import { getMainWindow } from "../window/createMainWindow";
import { setContinuousVoiceTrayStatus } from "../window/tray";
import { registerContinuousVoiceLifecycle } from "./continuousLifecycle";
import { type ContinuousVoiceBinding, ContinuousVoiceController } from "./continuousVoice";
import { ensureVoiceVadModel } from "./vadModel";
import { VoiceVadRuntime } from "./vadRuntime";
import { getVoiceHost } from "./voiceHost";

let host: { controller: ContinuousVoiceController; dispose: () => Promise<void> } | undefined;

/** Construction never acquires audio or starts a helper/model. All permissions begin at start(). */
export function getContinuousVoiceHost() {
  if (host) return host;
  const current = (binding: ContinuousVoiceBinding) => {
    const win = getMainWindow();
    return (
      !!win &&
      !win.isDestroyed() &&
      win.isVisible() &&
      !win.isMinimized() &&
      getWatchedSession() === binding.sessionId &&
      getSessionProcessToken(binding.sessionId) === binding.token
    );
  };
  const vad = new VoiceVadRuntime(() => {
    const env: NodeJS.ProcessEnv = {};
    for (const key of [
      "SystemRoot",
      "WINDIR",
      "SystemDrive",
      "PATH",
      "TEMP",
      "TMP",
      "USERPROFILE",
      "LOCALAPPDATA",
      "APPDATA",
    ])
      if (process.env[key]) env[key] = process.env[key];
    return utilityProcess.fork(path.join(__dirname, "vadWorker.js"), [], {
      serviceName: "PiDesk Speech Activity",
      env,
      stdio: "ignore",
    });
  });
  const controller = new ContinuousVoiceController({
    service: getVoiceHost().service,
    vad,
    model: () => ensureVoiceVadModel(app.getAppPath()),
    bind: (sessionId) => {
      const token = getSessionProcessToken(sessionId);
      if (!token || !current({ sessionId, token })) throw new Error("VOICE_IDENTITY");
      return { sessionId, token };
    },
    current,
    context: (binding) => {
      const broker = getComputerHost().broker;
      const guide = broker.guideVoiceState(binding.sessionId, binding.token);
      if (guide) return { kind: "guide", ...guide };
      if (broker.hasExecutingAction(binding.sessionId, binding.token)) return { kind: "executing" };
      const state = getRuntimeState(binding.sessionId);
      return {
        kind:
          (state === "idle" || state === "ready") && !hasPendingSessionRequests(binding.sessionId)
            ? "idle"
            : "generating",
      };
    },
    submit: async (binding, text) => {
      if (!current(binding)) throw new Error("VOICE_IDENTITY");
      const result = await promptSession(binding.sessionId, text, {
        source: "local",
        requireIdle: true,
        timeoutMs: 10_000,
      });
      if (result !== "started" && result !== "handled") throw new Error("VOICE_SESSION_BUSY");
    },
    feedback: async (binding, state, text) => {
      if (!current(binding)) throw new Error("VOICE_IDENTITY");
      const broker = getComputerHost().broker;
      const guide = broker.guideVoiceState(binding.sessionId, binding.token);
      if (!guide || guide.guideId !== state.guideId || guide.inputId !== state.inputId)
        throw new Error("VOICE_GUIDE_CHANGED");
      await guideFeedbackSession(
        binding.sessionId,
        binding.token,
        guide.inputId,
        guide.callId,
        text,
      );
      broker.releaseGuideVoice(binding.sessionId, binding.token, guide.guideId);
    },
    interrupt: async (binding) => {
      if (!current(binding)) throw new Error("VOICE_IDENTITY");
      getComputerHost().broker.stop(binding.sessionId);
      await abortSession(binding.sessionId);
    },
    changed: (snapshot) => {
      const listening = snapshot.listening;
      setContinuousVoiceTrayStatus(
        listening ? { phase: listening.phase, stop: () => controller.stop() } : undefined,
      );
      const win = getMainWindow();
      if (win && !win.isDestroyed()) win.webContents.send(CONTINUOUS_VOICE_IPC.changed, snapshot);
    },
  });
  const stop = () => controller.stop("VOICE_CAPTURE_LOST");
  const win = getMainWindow();
  win?.on("hide", stop);
  win?.on("minimize", stop);
  win?.on("closed", stop);
  win?.webContents.on("did-start-loading", stop);
  win?.webContents.on("render-process-gone", stop);
  powerMonitor.on("suspend", stop);
  powerMonitor.on("lock-screen", stop);
  const unactivity = subscribeSessionActivity((event) => {
    if (controller.snapshot().listening?.sessionId !== event.sessionId) return;
    if (["access", "reload", "exit", "model"].includes(event.kind))
      controller.stop("VOICE_IDENTITY");
    else controller.reconcile();
  });
  const unvoice = subscribeVoiceSettings(() => controller.stop("VOICE_SETTINGS"));
  const unnative = subscribeNativeFeatureSettings(() => controller.stop("VOICE_IDENTITY"));
  const unlife = registerContinuousVoiceLifecycle({
    viewing: (id) => {
      const active = controller.snapshot().listening;
      if (active && active.sessionId !== id) controller.stop("VOICE_IDENTITY");
    },
    holds: (id) => controller.snapshot().listening?.sessionId === id,
    contextChanged: (id) => {
      if (controller.snapshot().listening?.sessionId === id) controller.reconcile();
    },
    dispose: () => dispose(),
  });
  async function dispose() {
    controller.stop();
    unactivity();
    unvoice();
    unnative();
    unlife();
    win?.off("hide", stop);
    win?.off("minimize", stop);
    win?.off("closed", stop);
    if (win && !win.webContents.isDestroyed()) {
      win.webContents.off("did-start-loading", stop);
      win.webContents.off("render-process-gone", stop);
    }
    powerMonitor.off("suspend", stop);
    powerMonitor.off("lock-screen", stop);
    await vad.stop();
    host = undefined;
  }
  host = { controller, dispose };
  return host;
}
