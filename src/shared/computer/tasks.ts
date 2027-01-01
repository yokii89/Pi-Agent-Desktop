import type { IpcResult } from "../ipc";
import type { ComputerActionStep, ComputerFinish, ComputerReceipt } from "./actions";
import type {
  ComputerCompletionDecision,
  ComputerCompletionReport,
  ComputerCompletionReview,
} from "./completion";
import type { ComputerLocation, ComputerLocator } from "./controls";
import {
  COMPUTER_GUIDE_LIMITS,
  type ComputerGuideAnnotation,
  type ComputerGuideReason,
  isComputerGuideAnnotation,
} from "./guide";
import type {
  ComputerGuideDecision,
  ComputerGuideQuery,
  ComputerGuideRequestResult,
  ComputerGuideRequestSnapshot,
} from "./guideRequest";
import type { ComputerObservation } from "./protocol";

/** Private host contracts; execution authority never comes from model-supplied identifiers. */
export const COMPUTER_TASK_LIMITS = {
  selectionMs: 30_000,
  taskMs: 10 * 60_000,
  observationMs: 30_000,
  observations: 40,
  steps: 32,
  description: 500,
  confirmationMs: 60_000,
} as const;
export interface ComputerChoice {
  id: string;
  title: string;
}
export type ComputerPermission = "read" | "write";
/** A session's live capability is an upper bound, independent of a task's actual grant. */
export function computerPermissionIncludes(
  capability: ComputerPermission | null,
  grant: ComputerPermission,
): boolean {
  return capability === "write" || capability === grant;
}
export type ComputerTechnique = "foreground" | "background";
export interface ComputerSelection {
  choices: ComputerChoice[];
  permission: ComputerPermission;
  foregroundAvailable: boolean;
}
export interface ComputerTaskContext {
  taskId: string;
  permission: ComputerPermission;
  technique: ComputerTechnique;
}
export interface ComputerDemoStep {
  observationId: string;
  description: string;
  elementId?: string;
  x?: number;
  y?: number;
  annotations?: ComputerGuideAnnotation[];
}
export interface ComputerTaskSnapshot {
  id: string;
  sessionId: string;
  title: string;
  modelLabel: string;
  permission: ComputerPermission;
  technique: ComputerTechnique;
  state: "armed" | "active" | "stopped" | "finished";
  reason?: string;
  startedAt: number;
  observations: number;
  guide?: { id: string; state: "waiting" | "changed" | "expired"; description: string };
  steps: { id: string; description: string; at: number }[];
  confirmation?: { id: string; step: ComputerActionStep; targetLabel: string; expiresAt: number };
  lastReceipt?: ComputerReceipt;
  verified?: boolean;
}
export type ComputerServiceRequest =
  | { action: "requestGuide"; inputId: string; callId: string; query: ComputerGuideQuery }
  | { action: "observe"; inputId: string }
  | { action: "locate"; inputId: string; locator: ComputerLocator }
  | { action: "demo"; inputId: string; callId?: string; step: ComputerDemoStep }
  | { action: "act"; inputId: string; callId: string; step: ComputerActionStep }
  | { action: "finish"; inputId: string; evidence: ComputerFinish }
  | {
      action: "completeReview";
      inputId: string;
      reviewId: string;
      decision: ComputerCompletionDecision;
    }
  | { action: "cancel"; inputId: string };
export type ComputerServiceResult =
  | ComputerGuideRequestResult
  | (ComputerTaskContext & ComputerTaskResult)
  | { kind: "cancelled" };
export type ComputerTaskResult =
  | ({ kind: "location"; observationId: string } & ComputerLocation)
  | {
      kind: "observation";
      observation: ComputerObservation;
    }
  | {
      kind: "demo";
      status: "demonstrated";
      injected: false;
      guide?: { id: string; state: "changed" | "expired"; reason: ComputerGuideReason };
      observation?: ComputerObservation;
    }
  | {
      kind: "action";
      receipt: ComputerReceipt;
      observation?: ComputerObservation;
      requiresObservation: boolean;
      replay?: true;
    }
  | {
      kind: "finishReview";
      review: ComputerCompletionReview;
    }
  | {
      kind: "finish";
      status: "verified" | "unverified";
      observation: ComputerObservation;
      verification?: ComputerCompletionReport;
    };
export interface ComputerApi {
  guideSnapshot(sessionId: string): Promise<IpcResult<ComputerGuideRequestSnapshot | null>>;
  guideDecide(request: ComputerGuideDecision): Promise<IpcResult<void>>;
  onGuideChanged(listener: (snapshot: ComputerGuideRequestSnapshot) => void): () => void;
  choices(sessionId: string): Promise<IpcResult<ComputerSelection>>;
  begin(request: {
    sessionId: string;
    choiceId: string;
    consent: true;
    permission: ComputerPermission;
    technique: ComputerTechnique;
  }): Promise<IpcResult<ComputerTaskSnapshot>>;
  confirm(request: {
    sessionId: string;
    confirmationId: string;
    approve: boolean;
  }): Promise<IpcResult<void>>;
  snapshot(sessionId: string): Promise<IpcResult<ComputerTaskSnapshot | null>>;
  stop(sessionId: string): Promise<IpcResult<void>>;
  onChanged(listener: (snapshot: ComputerTaskSnapshot) => void): () => void;
}
export const COMPUTER_IPC = {
  guideSnapshot: "pidesk:computer:guideSnapshot",
  guideDecide: "pidesk:computer:guideDecide",
  guideChanged: "pidesk:computer:guideChanged",
  choices: "pidesk:computer:choices",
  begin: "pidesk:computer:begin",
  snapshot: "pidesk:computer:snapshot",
  stop: "pidesk:computer:stop",
  changed: "pidesk:computer:changed",
  confirm: "pidesk:computer:confirm",
} as const;

export function isComputerDemoStep(value: unknown): value is ComputerDemoStep {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.observationId === "string" &&
    s.observationId.length > 0 &&
    s.observationId.length <= 64 &&
    typeof s.description === "string" &&
    s.description.trim().length > 0 &&
    s.description.length <= COMPUTER_TASK_LIMITS.description &&
    (s.elementId === undefined ||
      (typeof s.elementId === "string" && s.elementId.length > 0 && s.elementId.length <= 80)) &&
    ((s.x === undefined && s.y === undefined) ||
      (typeof s.x === "number" &&
        Number.isFinite(s.x) &&
        typeof s.y === "number" &&
        Number.isFinite(s.y))) &&
    !(s.elementId !== undefined && s.x !== undefined) &&
    (s.annotations === undefined ||
      (s.elementId === undefined &&
        s.x === undefined &&
        s.y === undefined &&
        Array.isArray(s.annotations) &&
        s.annotations.length >= 1 &&
        s.annotations.length <= COMPUTER_GUIDE_LIMITS.marks &&
        s.annotations.every(isComputerGuideAnnotation)))
  );
}
