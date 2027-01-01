export interface TrialConfig {
  id: string;
  round: number;
  scenario: "new" | "history";
  enabled: boolean;
  dwellMs: number;
  thinking: "collapsed" | "expand";
  root: string;
  directory: string;
  profile: string;
  workspace: string;
  historyFile: string;
}

export interface ClockSync {
  rendererMs: number;
  offsetMs: number;
  uncertaintyMs: number;
}

export interface RendererResult {
  marks: Record<string, number>;
  clocks: ClockSync[];
  assistantId: string;
  historicalAssistantIds: string[];
  thinkingReason: string | null;
  visibleText: string;
  frames: { count: number; maxGapMs: number };
  hiddenDuringTrial: boolean;
}

export interface TraceEvent {
  trialId: string;
  stage: string;
  mainMs: number;
  rendererMs?: number;
  sessionId?: string;
  inputId?: string;
  hintId?: number;
  intent?: "open" | "idle";
  reason?: string;
  createdBy?: string | null;
  state?: string;
  delayMs?: number;
  disposition?: string;
}

export interface ResourceSample {
  mainMs: number;
  collectionMs?: number;
  label: string;
  processes: number;
  workingSetMiB: number;
  privateMiB: number;
  runtimes: { sessionId: string; pid: number; workingSetMiB: number; privateMiB: number }[];
}

export interface TrialResult {
  config: Omit<TrialConfig, "root" | "directory" | "profile" | "workspace" | "historyFile">;
  status: "passed" | "failed";
  error?: string;
  environment: { electron: string; chromium: string; node: string };
  renderer?: RendererResult;
  trace: TraceEvent[];
  resources: ResourceSample[];
  metrics?: {
    inputUsableMs: number;
    actualDwellMs: number;
    sendToRuntimeReadyMs: number;
    sendToAcceptedMs: number;
    sendToThinkingIndicatorMs: number | null;
    sendToVisibleThinkingMs: number | null;
    sendToVisibleAnswerMs: number;
    sendToCompleteMs: number;
    openToCompleteMs: number;
    clockUncertaintyMs: number;
    clockDriftMs: number;
  };
  prefetch?: {
    outcome: "hit-ready" | "waited-inflight" | "cold";
    reason: string;
    attempted: boolean;
    skipped: boolean;
    skipReasons: string[];
    runtimeAtClick: "ready" | "starting" | "absent";
    startupMs: number | null;
    prefetchStartupMs: number | null;
    runtimeCountBeforeSend: number;
    runtimeWorkingSetBeforeSendMiB: number;
    runtimePrivateBeforeSendMiB: number;
    peakRuntimeWorkingSetMiB: number;
    peakRuntimePrivateMiB: number;
    idleRuntimePrivateMiBSeconds: number;
    extraProcessSecondsBeforeSend: number;
  };
  server: { requests: number; historyVerified: boolean; timings: Record<string, number> };
}
