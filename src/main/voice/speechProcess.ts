import path from "node:path";
import { utilityProcess } from "electron";
import type { VoiceModelId } from "../../shared/voice";
import { cudaRuntimeDirectory } from "./cudaRuntime";

export function createSpeechProcess(model: VoiceModelId, directory: string, cpuFallback?: true) {
  const cuda = model === "whisper:small-cuda" && !cpuFallback;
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
  if (cuda) {
    // Only our verified DLLs and Windows/driver DLLs; no installed CUDA Toolkit is required.
    env.PATH = [
      cudaRuntimeDirectory(directory),
      path.join(process.env.SystemRoot ?? "C:/Windows", "System32"),
    ].join(path.delimiter);
  }
  if (cpuFallback) env.PIDESK_SPEECH_CPU_FALLBACK = "1";
  return utilityProcess.fork(path.join(__dirname, "offlineWorker.js"), [], {
    serviceName: cuda ? "PiDesk Speech (NVIDIA)" : "PiDesk Speech",
    env,
    stdio: cuda ? ["ignore", "ignore", "pipe"] : "ignore",
  });
}
