import { performance } from "node:perf_hooks";
import type { PrefetchNotifyRequest, SessionStartReason } from "../../shared/contribution";

export type PrefetchSkipReason =
  | "disabled"
  | "no-target"
  | "already-running"
  | "quota"
  | "system-busy"
  | "superseded"
  | "setting-disabled";

export interface PrefetchDiagnostic {
  stage:
    | "notified"
    | "scheduled"
    | "skipped"
    | "cancelled"
    | "attempt"
    | "ready"
    | "failed"
    | "runtime-spawn"
    | "runtime-ready";
  sessionId?: string;
  sessionFile?: string | null;
  intent?: PrefetchNotifyRequest["intent"];
  hintId?: number;
  delayMs?: number;
  reason?: PrefetchSkipReason;
  createdBy?: SessionStartReason | null;
}

const listeners = new Set<(event: PrefetchDiagnostic & { mainMs: number }) => void>();

/** Internal, opt-in measurement tap. It has no IPC, storage, or public SDK surface. */
export function subscribePrefetchDiagnostics(
  listener: (event: PrefetchDiagnostic & { mainMs: number }) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Diagnostics must never change scheduling, admission, or error handling. */
export function emitPrefetchDiagnostic(event: PrefetchDiagnostic): void {
  if (!listeners.size) return;
  const timed = { ...event, mainMs: performance.now() };
  for (const listener of listeners) {
    try {
      listener(timed);
    } catch {
      /* Measurement cannot affect a session. */
    }
  }
}
