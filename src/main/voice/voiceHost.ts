import path from "node:path";
import { app, powerMonitor, utilityProcess } from "electron";
import type { DictationUpdate } from "../../shared/dictation";
import { DICTATION_IPC } from "../../shared/dictation";
import { VOICE_IPC } from "../../shared/voice";
import { getSettings, subscribeVoiceSettings } from "../settings/settings";
import { getMainWindow } from "../window/createMainWindow";
import { VoiceAudioStore } from "./audioSpool";
import { disposeContinuousVoiceHost } from "./continuousLifecycle";
import { DictationController } from "./dictation";
import { VoiceModelStore } from "./modelStore";
import { OfflineVoiceRuntime } from "./offlineRuntime";
import { ensureVoiceVadModel } from "./vadModel";
import { VoiceVadRuntime } from "./vadRuntime";
import { VoiceService } from "./voiceService";

let host:
  | {
      service: VoiceService;
      models: VoiceModelStore;
      runtime: OfflineVoiceRuntime;
      audio: VoiceAudioStore;
      dictation: DictationController;
      recorders: Set<DictationController>;
      disposeDictation: () => Promise<void>;
    }
  | undefined;
let disposing: Promise<void> | undefined;
let disposed = false;

/** Called only after the existing quit confirmation has accepted exit. */
export function disposeVoiceHost(): Promise<void> | undefined {
  if (!host || disposed) return undefined;
  disposing ??= Promise.resolve(disposeContinuousVoiceHost())
    .then(() => host?.disposeDictation())
    .then(() => host?.service.dispose())
    .finally(() => {
      disposed = true;
    });
  return disposing;
}
export function getVoiceHost() {
  if (host) return host;
  const models = new VoiceModelStore({
    root: path.join(app.getPath("userData"), "voice-models"),
    changed: (snapshot) => getMainWindow()?.webContents.send(VOICE_IPC.changed, snapshot),
  });
  const runtime = new OfflineVoiceRuntime(() => {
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
    ]) {
      if (process.env[key]) env[key] = process.env[key];
    }
    return utilityProcess.fork(path.join(__dirname, "offlineWorker.js"), [], {
      serviceName: "PiDesk Speech",
      env,
      stdio: "ignore",
    });
  });
  const service = new VoiceService({ settings: () => getSettings().voice, models, runtime });
  const audio = new VoiceAudioStore(path.join(app.getPath("userData"), "voice-pending-audio"));
  void audio.initialize().catch(() => {});
  const dictation = new DictationController({
    service,
    vad: createVoiceVadRuntime(),
    model: () => ensureVoiceVadModel(app.getAppPath()),
    audio: () => audio.create(),
    changed: (owner, update) => {
      const win = getMainWindow();
      if (win && !win.isDestroyed() && win.webContents.id === owner)
        win.webContents.send(DICTATION_IPC.changed, update);
    },
  });
  const recorders = new Set([dictation]);
  const cancel = () => {
    for (const recorder of recorders) void recorder.stop().catch(() => {});
  };
  const unvoice = subscribeVoiceSettings(cancel);
  powerMonitor.on("suspend", cancel);
  powerMonitor.on("lock-screen", cancel);
  const disposeDictation = async () => {
    unvoice();
    powerMonitor.off("suspend", cancel);
    powerMonitor.off("lock-screen", cancel);
    await Promise.all([...recorders].map((recorder) => recorder.cancel()));
  };
  host = { models, runtime, service, audio, dictation, recorders, disposeDictation };
  return host;
}

export function createVoiceDictation(
  changed: (update: DictationUpdate) => void,
): DictationController {
  const { service, audio, recorders } = getVoiceHost();
  const recorder = new DictationController({
    service,
    vad: createVoiceVadRuntime(),
    model: () => ensureVoiceVadModel(app.getAppPath()),
    audio: () => audio.create(),
    changed: (_owner, update) => changed(update),
    disposed: () => {
      recorders.delete(recorder);
    },
  });
  recorders.add(recorder);
  return recorder;
}

export function createVoiceVadRuntime(): VoiceVadRuntime {
  return new VoiceVadRuntime(() => {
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
}
