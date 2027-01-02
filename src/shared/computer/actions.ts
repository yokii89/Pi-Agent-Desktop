import {
  COMPUTER_COMPLETION_LIMITS,
  type ComputerCompletionCriterion,
  isComputerCompletionCriterion,
} from "./completion";

/** Private single-window actions. No held keys, clipboard access or arbitrary key chords. */
export const COMPUTER_SHORTCUTS = [
  "Enter",
  "Escape",
  "Tab",
  "Shift+Tab",
  "Backspace",
  "Delete",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Ctrl+A",
  "Ctrl+Z",
  "Ctrl+Y",
  "Ctrl+F",
  "Ctrl+S",
  "Ctrl+Home",
  "Ctrl+End",
  "Shift+Home",
  "Shift+End",
] as const;
export type ComputerShortcut = (typeof COMPUTER_SHORTCUTS)[number];
export type ComputerActionTarget = { elementId: string } | { x: number; y: number };
export type ComputerAction =
  | ({ kind: "click" | "doubleClick" } & ComputerActionTarget)
  | ({
      kind: "scroll";
      direction: "up" | "down" | "left" | "right";
      amount: number;
    } & ComputerActionTarget)
  | { kind: "type"; elementId: string; text: string; mode: "replace" | "insert" }
  | { kind: "shortcut"; elementId: string; shortcut: ComputerShortcut };
export interface ComputerActionStep {
  observationId: string;
  description: string;
  action: ComputerAction;
}
export interface ComputerReceipt {
  taskId: string;
  generation: string;
  sequence: number;
  status: "executed" | "rejected" | "cancelled" | "uncertain";
  verification: "passed" | "failed" | "unknown";
  method: "uia" | "input" | "none";
  reason?: string;
  startedAtMs: number;
  finishedAtMs: number;
}
export interface ComputerFinishTarget {
  windowId: string;
  observationId: string;
  summary: string;
  checks?: { elementId: string; property: "name" | "value"; equals: string }[];
  criteria?: ComputerCompletionCriterion[];
}
export interface ComputerFinish extends Omit<ComputerFinishTarget, "windowId"> {
  windowId?: string;
  /** Validate a phase without ending the task; final completion rechecks every saved phase. */
  checkpoint?: boolean;
  targets?: ComputerFinishTarget[];
}
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
export const computerId = (v: unknown, max = 80): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max;
const only = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).every((k) => keys.includes(k));

/** Reject extra fields so displayed, authorized and executed parameters have one meaning. */
export function isComputerAction(value: unknown): value is ComputerAction {
  if (!record(value)) return false;
  const a = value;
  const element = computerId(a.elementId) && a.x === undefined && a.y === undefined;
  const point =
    a.elementId === undefined &&
    typeof a.x === "number" &&
    Number.isFinite(a.x) &&
    a.x >= 0 &&
    typeof a.y === "number" &&
    Number.isFinite(a.y) &&
    a.y >= 0;
  switch (a.kind) {
    case "click":
    case "doubleClick":
      return (element || point) && only(a, ["kind", "elementId", "x", "y"]);
    case "scroll":
      return (
        (element || point) &&
        ["up", "down", "left", "right"].includes(String(a.direction)) &&
        Number.isInteger(a.amount) &&
        Number(a.amount) >= 1 &&
        Number(a.amount) <= 5 &&
        only(a, ["kind", "elementId", "x", "y", "direction", "amount"])
      );
    case "type":
      return (
        element &&
        (a.mode === "replace" || a.mode === "insert") &&
        typeof a.text === "string" &&
        a.text.length > 0 &&
        a.text.length <= 1024 &&
        [...a.text].every(
          (c) => (c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127) || c === "\n" || c === "\t",
        ) &&
        only(a, ["kind", "elementId", "text", "mode"])
      );
    case "shortcut":
      return (
        element &&
        COMPUTER_SHORTCUTS.some((s) => s === a.shortcut) &&
        only(a, ["kind", "elementId", "shortcut"])
      );
    default:
      return false;
  }
}
export function isComputerActionStep(value: unknown): value is ComputerActionStep {
  return (
    record(value) &&
    computerId(value.observationId, 64) &&
    computerId(value.description, 500) &&
    value.description.trim().length > 0 &&
    isComputerAction(value.action) &&
    only(value, ["observationId", "description", "action"])
  );
}
function finishConditions(value: unknown): value is ComputerFinish {
  return (
    record(value) &&
    computerId(value.observationId, 64) &&
    computerId(value.summary, 500) &&
    value.summary.trim().length > 0 &&
    (value.checks === undefined ||
      (Array.isArray(value.checks) &&
        value.checks.length <= 4 &&
        value.checks.every(
          (c) =>
            record(c) &&
            computerId(c.elementId) &&
            (c.property === "name" || c.property === "value") &&
            typeof c.equals === "string" &&
            c.equals.length <= 1024 &&
            only(c, ["elementId", "property", "equals"]),
        ))) &&
    (value.criteria === undefined ||
      (Array.isArray(value.criteria) &&
        value.criteria.length > 0 &&
        value.criteria.length <= COMPUTER_COMPLETION_LIMITS.criteria &&
        value.criteria.every(isComputerCompletionCriterion))) &&
    ((Array.isArray(value.checks) && value.checks.length > 0) ||
      (Array.isArray(value.criteria) && value.criteria.length > 0))
  );
}
export function isComputerFinish(value: unknown): value is ComputerFinish {
  return (
    finishConditions(value) &&
    record(value) &&
    (value.windowId === undefined || computerId(value.windowId, 64)) &&
    (value.checkpoint === undefined || typeof value.checkpoint === "boolean") &&
    (value.targets === undefined ||
      (Array.isArray(value.targets) &&
        value.targets.length <= 4 &&
        value.targets.every(
          (target) =>
            record(target) &&
            computerId(target.windowId, 64) &&
            finishConditions(target) &&
            only(target, ["windowId", "observationId", "summary", "checks", "criteria"]),
        ))) &&
    only(value, [
      "observationId",
      "summary",
      "checks",
      "criteria",
      "windowId",
      "checkpoint",
      "targets",
    ])
  );
}
