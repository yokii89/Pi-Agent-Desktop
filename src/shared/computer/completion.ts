import type { ComputerObservation } from "./protocol";

/** Private completion review, separate from action authorization and the native protocol. */
export const COMPUTER_COMPLETION_LIMITS = {
  criteria: 4,
  condition: 500,
  evidence: 500,
  goal: 8000,
  response: 8192,
  inferenceMs: 20_000,
  reviewMs: 30_000,
} as const;
export interface ComputerCompletionCriterion {
  kind: "visual" | "semantic";
  condition: string;
}
type CompletionState = "met" | "not_met" | "uncertain";
export interface ComputerCompletionVerdict {
  goal: CompletionState;
  criteria: { before: CompletionState; after: CompletionState; evidence: string }[];
}
export interface ComputerCompletionReview {
  id: string;
  summary: string;
  criteria: ComputerCompletionCriterion[];
  baseline: ComputerObservation;
  observation: ComputerObservation;
  scope?: "stage" | "task";
  stages?: ComputerCompletionStage[];
}
export interface ComputerCompletionStage {
  windowId: string;
  title: string;
  summary: string;
  conditions: string[];
  evidence: string[];
}
export type ComputerCompletionDecision =
  | { status: "reviewed"; verdict: ComputerCompletionVerdict }
  | { status: "unavailable" | "timeout" | "invalid" };
export interface ComputerCompletionReport {
  method: "exact" | "model";
  reason:
    | "conditions_met"
    | "checks_failed"
    | "execution_required"
    | "visual_unavailable"
    | "no_progress"
    | "conditions_unmet"
    | "review_unavailable"
    | "review_timeout"
    | "review_invalid"
    | "review_expired"
    | "evidence_changed"
    | "targets_unverified"
    | "target_unavailable";
  criteria?: ComputerCompletionVerdict["criteria"];
  goal?: CompletionState;
}
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const only = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).every((key) => keys.includes(key));
const text = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.trim().length > 0 && v.length <= max;

export function isComputerCompletionCriterion(
  value: unknown,
): value is ComputerCompletionCriterion {
  return (
    record(value) &&
    (value.kind === "visual" || value.kind === "semantic") &&
    text(value.condition, COMPUTER_COMPLETION_LIMITS.condition) &&
    only(value, ["kind", "condition"])
  );
}
export function isComputerCompletionVerdict(value: unknown): value is ComputerCompletionVerdict {
  const state = (v: unknown) => v === "met" || v === "not_met" || v === "uncertain";
  return (
    record(value) &&
    state(value.goal) &&
    Array.isArray(value.criteria) &&
    value.criteria.length > 0 &&
    value.criteria.length <= COMPUTER_COMPLETION_LIMITS.criteria &&
    value.criteria.every(
      (c) =>
        record(c) &&
        state(c.before) &&
        state(c.after) &&
        text(c.evidence, COMPUTER_COMPLETION_LIMITS.evidence) &&
        only(c, ["before", "after", "evidence"]),
    ) &&
    only(value, ["goal", "criteria"])
  );
}
export function isComputerCompletionDecision(value: unknown): value is ComputerCompletionDecision {
  if (!record(value)) return false;
  return value.status === "reviewed"
    ? isComputerCompletionVerdict(value.verdict) && only(value, ["status", "verdict"])
    : (value.status === "unavailable" ||
        value.status === "timeout" ||
        value.status === "invalid") &&
        only(value, ["status"]);
}
