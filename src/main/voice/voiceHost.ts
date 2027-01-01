import path from "node:path";
import { app, utilityProcess } from "electron";
import { VOICE_IPC } from "../../shared/voice";
import { getSettings } from "../settings/settings";
import { getMainWindow } from "../window/createMainWindow";
import { disposeContinuousVoiceHost } from "./continuousLifecycle";
import { VoiceModelStore } from "./modelStore";
import { OfflineVoiceRuntime } from "./offlineRuntime";
import { VoiceService } from "./voiceService";

let host:
  | { service: VoiceService; models: VoiceModelStore; runtime: OfflineVoiceRuntime }
  | undefined;
let disposing: Promise<void> | undefined;
let disposed = false;

/** Called only after the existing quit confirmation has accepted exit. */
export function disposeVoiceHost(): Promise<void> | undefined {
  if (!host || disposed) return undefined;
  disposing ??= Promise.resolve(disposeContinuousVoiceHost())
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
  host = { models, runtime, service };
  return host;
}
