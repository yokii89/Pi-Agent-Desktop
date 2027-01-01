import type { ContinuousVoiceBatch } from "./continuousVoice";
import type { IpcResult } from "./ipc";

/** Incremental text belongs to one local draft; it never submits a session input. */
export interface DictationUpdate {
  id: string;
  sequence: number;
  text: string;
  done?: boolean;
  error?: string;
  pending?: number;
  receivedSeconds?: number;
}
export interface DictationApi {
  start(): Promise<IpcResult<{ id: string }>>;
  batch(request: ContinuousVoiceBatch): Promise<IpcResult<void>>;
  finish(id: string): Promise<IpcResult<void>>;
  cancel(id: string): Promise<IpcResult<void>>;
  onChanged(listener: (update: DictationUpdate) => void): () => void;
}
export const DICTATION_IPC = {
  start: "pidesk:dictation:start",
  batch: "pidesk:dictation:batch",
  finish: "pidesk:dictation:finish",
  cancel: "pidesk:dictation:cancel",
  changed: "pidesk:dictation:changed",
} as const;
