import type { IpcResult } from "../ipc";
import type { ComputerConsentDecision, ComputerConsentSnapshot } from "./access";
import type { ComputerActionStep, ComputerFinish, ComputerReceipt } from "./actions";
import type {
  ComputerCompletionDecision,
  ComputerCompletionReport,
  ComputerCompletionReview,
} from "./completion";
import type { ComputerLocation, ComputerLocator } from "./controls";
import type { ComputerObservation } from "./protocol";

/** Private host contracts; execution authority never comes from model-supplied identifiers. */
export const COMPUTER_TASK_LIMITS = {
  selectionMs: 30_000,
  observationMs: 30_000,
  recentSteps: 50,
  recentStages: 50,
  description: 500,
} as const;
export interface ComputerChoice {
  id: string;
  title: string;
  application?: string;
}
export interface ComputerWindowPage {
  kind: "windows";
  windows: ComputerChoice[];
  cursor?: string;
}
/** Write allows continuous supported actions for the accepted local task after device consent. */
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
  windowId?: string;
  permission: ComputerPermission;
  technique: ComputerTechnique;
}
export interface ComputerTaskSnapshot {
  id: string;
  sessionId: string;
  title: string;
  modelLabel: string;
  permission: ComputerPermission;
  technique: ComputerTechnique;
  state: "armed" | "active" | "paused" | "stopped" | "finished";
  reason?: string;
  startedAt: number;
  observations: number;
  totalSteps?: number;
  steps: { id: string; description: string; at: number }[];
  lastReceipt?: ComputerReceipt;
  verified?: boolean;
  /** Presentation only; it never establishes execution authority. */
  goal?: string;
  progress?: ComputerTaskProgress;
}
export interface ComputerTaskStage {
  windowId: string;
  title: string;
  summary: string;
  status: "pending" | "verified" | "unverified";
}
export interface ComputerTaskProgress {
  activity: "thinking" | "observing" | "acting" | "verifying";
  description?: string;
  stages: ComputerTaskStage[];
  totalStages: number;
  verifiedStages: number;
  verification?: ComputerCompletionReport;
}
export interface ComputerTaskReveal {
  sessionId: string;
  taskId: string;
  error?: string;
}
export type ComputerServiceRequest = (
  | { action: "windows"; inputId: string; query?: string; cursor?: string }
  | { action: "selectWindow"; inputId: string; windowId: string }
  | { action: "observe"; inputId: string }
  | { action: "locate"; inputId: string; locator: ComputerLocator }
  | { action: "act"; inputId: string; callId: string; step: ComputerActionStep }
  | { action: "finish"; inputId: string; evidence: ComputerFinish }
  | {
      action: "completeReview";
      inputId: string;
      reviewId: string;
      decision: ComputerCompletionDecision;
    }
  | { action: "cancel"; inputId: string }
) & { callId?: string; goal?: string };
export type ComputerServiceResult =
  | ComputerWindowPage
  | (ComputerTaskContext & ComputerTaskResult)
  | { kind: "cancelled" };
export type ComputerTaskResult =
  | ({ kind: "location"; observationId: string } & ComputerLocation)
  | {
      kind: "observation";
      observation: ComputerObservation;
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
      status: "verified" | "unverified" | "checkpoint";
      observation: ComputerObservation;
      verification?: ComputerCompletionReport;
      task?: Pick<ComputerTaskSnapshot, "goal" | "title" | "progress">;
    };
export interface ComputerApi {
  consentSnapshot(): Promise<IpcResult<ComputerConsentSnapshot>>;
  requestConsent(): Promise<IpcResult<ComputerConsentSnapshot>>;
  decideConsent(decision: ComputerConsentDecision): Promise<IpcResult<ComputerConsentSnapshot>>;
  resetConsent(): Promise<IpcResult<ComputerConsentSnapshot>>;
  onConsentChanged(listener: (snapshot: ComputerConsentSnapshot) => void): () => void;
  active(): Promise<IpcResult<ComputerTaskSnapshot | null>>;
  pause(request: { sessionId: string; taskId: string }): Promise<IpcResult<void>>;
  endForAdjustment(request: { sessionId: string; taskId: string }): Promise<IpcResult<void>>;
  resume(sessionId: string, taskId?: string): Promise<IpcResult<void>>;
  /** Omit the value to read the app-lifetime local preference without changing a task. */
  technique(value?: ComputerTechnique): Promise<IpcResult<ComputerTechnique>>;
  choices(sessionId: string): Promise<IpcResult<ComputerSelection>>;
  begin(request: {
    sessionId: string;
    choiceId: string;
    consent: true;
    permission: ComputerPermission;
    technique: ComputerTechnique;
  }): Promise<IpcResult<ComputerTaskSnapshot>>;
  snapshot(sessionId: string): Promise<IpcResult<ComputerTaskSnapshot | null>>;
  stop(sessionId: string, taskId?: string): Promise<IpcResult<void>>;
  onChanged(listener: (snapshot: ComputerTaskSnapshot) => void): () => void;
  onReveal(listener: (request: ComputerTaskReveal) => void): () => void;
}
export const COMPUTER_IPC = {
  consentSnapshot: "pidesk:computer:consentSnapshot",
  requestConsent: "pidesk:computer:requestConsent",
  decideConsent: "pidesk:computer:decideConsent",
  resetConsent: "pidesk:computer:resetConsent",
  consentChanged: "pidesk:computer:consentChanged",
  active: "pidesk:computer:active",
  pause: "pidesk:computer:pause",
  endForAdjustment: "pidesk:computer:endForAdjustment",
  resume: "pidesk:computer:resume",
  technique: "pidesk:computer:technique",
  choices: "pidesk:computer:choices",
  begin: "pidesk:computer:begin",
  snapshot: "pidesk:computer:snapshot",
  stop: "pidesk:computer:stop",
  changed: "pidesk:computer:changed",
  reveal: "pidesk:computer:reveal",
} as const;
