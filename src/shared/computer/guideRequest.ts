/** Private, turn-bound Guide sharing. Window candidates never cross the model service boundary. */
export const COMPUTER_GUIDE_REQUEST_LIMITS = {
  application: 128,
  title: 256,
  purpose: 160,
  windows: 128,
  waitMs: 120_000,
  transportMs: 150_000,
} as const;

export interface ComputerGuideQuery {
  applicationHint: string;
  titleHint?: string;
  purpose: string;
}
export interface ComputerGuideChoice {
  choiceId: string;
  application: string;
  title: string;
  /** Local display only; helps distinguish otherwise identical titles. */
  bounds: [number, number, number, number];
  match: "strong" | "possible";
}
export type ComputerGuideRequestState =
  | "searching"
  | "choosing"
  | "notFound"
  | "starting"
  | "shared"
  | "cancelled"
  | "timedOut"
  | "unavailable"
  | "busy"
  | "invalidated"
  | "failed";
export type ComputerGuideRequestReason =
  | "disabled"
  | "vision"
  | "access"
  | "tools"
  | "helper"
  | "occupied"
  | "target_changed"
  | "cancelled"
  | "expired"
  | "already_requested"
  | "authority";
export interface ComputerGuideRequestSnapshot {
  requestId: string;
  sessionId: string;
  /** Monotonic host revision, also orders the initial snapshot against pushed updates. */
  revision: number;
  state: ComputerGuideRequestState;
  purpose: string;
  modelLabel: string;
  expiresAt: number;
  choices: ComputerGuideChoice[];
  complete: boolean;
  reason?: ComputerGuideRequestReason;
}
export type ComputerGuideDecision = {
  sessionId: string;
  requestId: string;
} & ({ action: "approve"; choiceId: string } | { action: "cancel" | "refresh"; choiceId?: never });
export type ComputerGuideRequestResult =
  | {
      kind: "guideRequest";
      status: "shared";
      taskId: string;
      permission: "read" | "write";
      technique: "foreground";
      application: string;
      title: string;
      reused: boolean;
    }
  | {
      kind: "guideRequest";
      status: "cancelled" | "timedOut" | "notFound" | "unavailable" | "busy" | "failed";
      reason?: ComputerGuideRequestReason;
    };

export function isComputerGuideQuery(value: unknown): value is ComputerGuideQuery {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const q = value as Record<string, unknown>;
  const text = (v: unknown, max: number) =>
    typeof v === "string" && v.trim().length > 0 && v.length <= max && !/\p{Cc}/u.test(v);
  return (
    Object.keys(q).every((key) => ["applicationHint", "titleHint", "purpose"].includes(key)) &&
    text(q.applicationHint, COMPUTER_GUIDE_REQUEST_LIMITS.application) &&
    (q.titleHint === undefined || text(q.titleHint, COMPUTER_GUIDE_REQUEST_LIMITS.title)) &&
    text(q.purpose, COMPUTER_GUIDE_REQUEST_LIMITS.purpose) &&
    !/[\\/:*?<>|]/.test(String(q.applicationHint))
  );
}

export function isComputerGuideDecision(value: unknown): value is ComputerGuideDecision {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const d = value as Record<string, unknown>;
  const id = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 128;
  return (
    Object.keys(d).every((key) => ["sessionId", "requestId", "action", "choiceId"].includes(key)) &&
    id(d.sessionId) &&
    id(d.requestId) &&
    (d.action === "approve"
      ? id(d.choiceId)
      : (d.action === "cancel" || d.action === "refresh") && d.choiceId === undefined)
  );
}
