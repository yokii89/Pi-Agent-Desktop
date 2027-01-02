import { COMPUTER_COMPLETION_LIMITS, type ComputerCompletionReport } from "./completion";
import { COMPUTER_LIMITS } from "./protocol";
import { COMPUTER_TASK_LIMITS, type ComputerTaskProgress, type ComputerTaskStage } from "./tasks";

export interface ComputerFinishPresentation {
  status: "verified" | "unverified" | "checkpoint";
  title?: string;
  goal?: string;
  progress?: ComputerTaskProgress;
}
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.length <= limit;
const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const reasons: readonly ComputerCompletionReport["reason"][] = [
  "conditions_met",
  "checks_failed",
  "execution_required",
  "visual_unavailable",
  "no_progress",
  "conditions_unmet",
  "review_unavailable",
  "review_timeout",
  "review_invalid",
  "review_expired",
  "evidence_changed",
  "targets_unverified",
  "target_unavailable",
];
function report(value: unknown): ComputerCompletionReport | undefined {
  if (!record(value) || (value.method !== "exact" && value.method !== "model")) return;
  const reason = reasons.find((reason) => reason === value.reason);
  return reason ? { method: value.method, reason } : undefined;
}
function stage(value: unknown): value is ComputerTaskStage {
  return (
    record(value) &&
    text(value.windowId, 128) &&
    value.windowId.length > 0 &&
    text(value.title, 4096) &&
    text(value.summary, COMPUTER_TASK_LIMITS.description) &&
    (value.status === "pending" || value.status === "verified" || value.status === "unverified")
  );
}
function progress(value: unknown): ComputerTaskProgress | undefined {
  if (
    !record(value) ||
    !Array.isArray(value.stages) ||
    value.stages.length > COMPUTER_TASK_LIMITS.recentStages ||
    !value.stages.every(stage) ||
    !count(value.totalStages) ||
    !count(value.verifiedStages) ||
    value.totalStages < value.stages.length ||
    value.verifiedStages > value.totalStages ||
    new Set(value.stages.map((item) => item.windowId)).size !== value.stages.length ||
    (value.activity !== "thinking" &&
      value.activity !== "observing" &&
      value.activity !== "acting" &&
      value.activity !== "verifying")
  )
    return;
  return {
    activity: value.activity,
    totalStages: value.totalStages,
    verifiedStages: value.verifiedStages,
    stages: value.stages.map(({ windowId, title, summary, status }) => ({
      windowId,
      title,
      summary,
      status,
    })),
    verification: report(value.verification),
  };
}

/** Read only bounded display facts from saved computer_finish JSON, including older results. */
export function parseComputerFinishPresentation(
  raw: string | null,
): ComputerFinishPresentation | null {
  if (!raw || raw.length > COMPUTER_LIMITS.responseBytes) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !record(value) ||
    value.kind !== "finish" ||
    (value.status !== "verified" && value.status !== "unverified" && value.status !== "checkpoint")
  )
    return null;
  const task = record(value.task) ? value.task : {};
  const summary = progress(task.progress);
  return {
    status: value.status,
    title: text(task.title, 4096) ? task.title : undefined,
    goal: text(task.goal, COMPUTER_COMPLETION_LIMITS.goal) ? task.goal : undefined,
    progress: summary && {
      ...summary,
      verification: report(value.verification) ?? summary.verification,
    },
  };
}
