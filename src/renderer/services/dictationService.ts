import type { ContinuousVoiceBatch } from "../../shared/continuousVoice";
import type { DictationUpdate } from "../../shared/dictation";
import { unwrap } from "./ipc";
import { pideskApi } from "./pideskApi";

function api() {
  const value = pideskApi()?.dictation;
  if (!value) throw new Error("VOICE_ENGINE");
  return value;
}
export const dictationService = {
  start: async () => unwrap(api().start()),
  batch: async (request: ContinuousVoiceBatch) => unwrap(api().batch(request)),
  finish: async (id: string) => unwrap(api().finish(id)),
  cancel: async (id: string) => unwrap(api().cancel(id)),
  onChanged: (listener: (update: DictationUpdate) => void) =>
    pideskApi()?.dictation?.onChanged(listener) ?? (() => {}),
};
