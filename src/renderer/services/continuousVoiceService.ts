import type {
  ContinuousVoiceAction,
  ContinuousVoiceBatch,
  ContinuousVoiceSnapshot,
} from "../../shared/continuousVoice";
import { unwrap } from "./ipc";
import { pideskApi } from "./pideskApi";

const listeners = new Set<() => void>();
let snapshot: ContinuousVoiceSnapshot = { revision: -1, items: [] };
let finishCapture: ((id: string) => Promise<void>) | undefined;
let closing: { id: string; done: Promise<void> } | undefined;
function api() {
  const value = pideskApi()?.continuousVoice;
  if (!value) throw new Error("VOICE_ENGINE");
  return value;
}
/** Shared only within the main renderer; the host is authoritative for every destination. */
export const continuousVoiceService = {
  getSnapshot: () => snapshot,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  receive(next: ContinuousVoiceSnapshot) {
    if (next.revision <= snapshot.revision) return;
    snapshot = next;
    for (const listener of listeners) listener();
  },
  snapshot: () => unwrap(api().snapshot()),
  start: async (sessionId: string) => {
    await unwrap(api().start(sessionId));
  },
  setCaptureFinisher: (finish: (id: string) => Promise<void>) => {
    finishCapture = finish;
  },
  stop: (id: string, error?: "VOICE_MICROPHONE" | "VOICE_BACKPRESSURE"): Promise<void> => {
    if (error || !finishCapture) return unwrap(api().stop(id, error));
    if (closing?.id === id) return closing.done;
    // The collector closes tracks synchronously, before either IPC is awaited.
    const drained = finishCapture(id);
    const done = Promise.all([drained, unwrap(api().close(id))])
      .then(() => unwrap(api().finish(id)))
      .catch(async (failure) => {
        await unwrap(api().stop(id, "VOICE_MICROPHONE"));
        throw failure;
      })
      .finally(() => {
        if (closing?.id === id) closing = undefined;
      });
    closing = { id, done };
    return done;
  },
  cancel: (id: string, error?: "VOICE_MICROPHONE" | "VOICE_BACKPRESSURE") =>
    unwrap(api().stop(id, error)),
  batch: (request: ContinuousVoiceBatch) => unwrap(api().batch(request)),
  action: (id: string, action: ContinuousVoiceAction, text?: string) =>
    unwrap(api().action({ id, action, ...(text === undefined ? {} : { text }) })),
  onChanged: (listener: (next: ContinuousVoiceSnapshot) => void) =>
    pideskApi()?.continuousVoice?.onChanged(listener) ?? (() => {}),
};
