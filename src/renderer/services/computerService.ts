import type {
  ComputerConsentDecision,
  ComputerConsentSnapshot,
} from "../../shared/computer/access";
import type { ComputerCompletionReport } from "../../shared/computer/completion";
import type {
  ComputerTaskReveal,
  ComputerTaskSnapshot,
  ComputerTechnique,
} from "../../shared/computer/tasks";
import { unwrap } from "./ipc";
import { pideskApi } from "./pideskApi";

function api() {
  const computer = pideskApi()?.computer;
  if (!computer) throw new Error("COMPUTER_UNAVAILABLE");
  return computer;
}
/** Map bounded host error codes to the reason the local sharing flow is unavailable. */
export function computerErrorKey(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  const keys: Record<string, string> = {
    COMPUTER_ACCESS_UNRESOLVED: "computer.accessUnresolved",
    COMPUTER_TOOLS: "computer.toolsUnavailable",
    COMPUTER_SESSION: "computer.sessionUnavailable",
    COMPUTER_UNAVAILABLE: "computer.unavailable",
    COMPUTER_PERMISSION: "computer.permissionChanged",
    COMPUTER_SELECTION: "computer.permissionChanged",
    COMPUTER_VISION: "computer.visionRequired",
    COMPUTER_MODE: "computer.techniqueUnavailable",
    COMPUTER_HELPER: "computer.techniqueUnavailable",
    COMPUTER_BUSY: "computer.task.busy",
    COMPUTER_AUTHORITY: "computer.task.endedHint",
    COMPUTER_TARGET: "computer.task.targetMissing",
    COMPUTER_PAUSED: "computer.task.resumeHint",
    COMPUTER_STALE_OBSERVATION: "computer.task.checkAgain",
  };
  return keys[code] ?? "computer.error";
}
export function computerPauseReasonKey(reason?: string): string {
  const keys: Record<string, string> = {
    user_paused: "computer.pause.manual",
    user_takeover: "computer.pause.takeover",
    voice_interrupted: "computer.pause.voice",
    suspended: "computer.pause.suspended",
    renderer_reloaded: "computer.pause.reloaded",
    access_changed: "computer.pause.access",
    technique_changed: "computer.pause.technique",
    status_unavailable: "computer.pause.status",
  };
  return keys[reason ?? ""] ?? "computer.pause.unavailable";
}
export function computerCompletionReasonKey(
  reason: ComputerCompletionReport["reason"],
): string | null {
  const keys: Record<ComputerCompletionReport["reason"], string | null> = {
    conditions_met: null,
    checks_failed: "computer.task.checkFailed",
    execution_required: "computer.task.executionMissing",
    visual_unavailable: "computer.visionRequired",
    no_progress: "computer.task.progressMissing",
    conditions_unmet: "computer.task.checkFailed",
    review_unavailable: "computer.task.reviewIncomplete",
    review_timeout: "computer.task.reviewIncomplete",
    review_invalid: "computer.task.reviewIncomplete",
    review_expired: "computer.task.reviewIncomplete",
    evidence_changed: "computer.task.checkAgain",
    targets_unverified: "computer.task.targetsMissing",
    target_unavailable: "computer.task.targetMissing",
  };
  return keys[reason];
}
export const computerService = {
  consentSnapshot: () => unwrap(api().consentSnapshot()),
  requestConsent: () => unwrap(api().requestConsent()),
  decideConsent: (decision: ComputerConsentDecision) => unwrap(api().decideConsent(decision)),
  resetConsent: () => unwrap(api().resetConsent()),
  onConsentChanged: (listener: (snapshot: ComputerConsentSnapshot) => void) =>
    pideskApi()?.computer?.onConsentChanged?.(listener) ?? (() => {}),
  active: () => unwrap(api().active()),
  pause: (snapshot: ComputerTaskSnapshot) =>
    unwrap(api().pause({ sessionId: snapshot.sessionId, taskId: snapshot.id })),
  endForAdjustment: (snapshot: ComputerTaskSnapshot) =>
    unwrap(api().endForAdjustment({ sessionId: snapshot.sessionId, taskId: snapshot.id })),
  resume: (sessionId: string, taskId?: string) => unwrap(api().resume(sessionId, taskId)),
  technique: (value?: ComputerTechnique) => unwrap(api().technique(value)),
  snapshot: (sessionId: string) => unwrap(api().snapshot(sessionId)),
  stop: (sessionId: string, taskId?: string) => unwrap(api().stop(sessionId, taskId)),
  onChanged: (listener: (snapshot: ComputerTaskSnapshot) => void) =>
    pideskApi()?.computer?.onChanged(listener) ?? (() => {}),
  onReveal: (listener: (request: ComputerTaskReveal) => void) =>
    pideskApi()?.computer?.onReveal(listener) ?? (() => {}),
};

export function computerTaskStatusKey(task: ComputerTaskSnapshot): string {
  if (task.state === "finished") return "computer.task.completed";
  if (task.state === "stopped") return "computer.task.ended";
  if (task.state === "paused") return "computer.paused";
  if (task.state === "armed") return "computer.task.ready";
  return `computer.task.${task.progress?.activity ?? "thinking"}`;
}
export function computerTaskLive(
  task: ComputerTaskSnapshot | null,
): task is ComputerTaskSnapshot & { state: "armed" | "active" | "paused" } {
  return !!task && (task.state === "armed" || task.state === "active" || task.state === "paused");
}
