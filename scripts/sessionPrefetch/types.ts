export interface TrialConfig {
  id: string;
  round: number;
  scenario: "new" | "history";
  mode: "full" | "plan";
  dwellMs: number;
  thinking: "collapsed" | "expand";
  root: string;
  directory: string;
  profile: string;
  workspace: string;
  historyFile: string;
}

export type Turn = "cold" | "reuse";
export interface ClockSync {
  rendererMs: number;
  offsetMs: number;
  uncertaintyMs: number;
}
export interface RendererResult {
  turn: Turn;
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
  createdBy?: string | null;
  state?: string;
  disposition?: string;
  planActive?: boolean;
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
export interface ServerObservation {
  requests: number;
  historyVerified: boolean;
  modes: boolean[];
  turns: Turn[];
  timings: Record<string, number>;
  error?: string;
}
export interface TrialResult {
  config: Omit<TrialConfig, "root" | "directory" | "profile" | "workspace" | "historyFile">;
  status: "passed" | "failed";
  error?: string;
  environment: { electron: string; chromium: string; node: string };
  renderer: RendererResult[];
  trace: TraceEvent[];
  resources: ResourceSample[];
  metrics?: {
    turn: Turn;
    sendToAcceptedMs: number;
    sendToVisibleAnswerMs: number;
    sendToCompleteMs: number;
  }[];
  server: ServerObservation;
  cleanup?: { runtimePids: number[]; remainingSessions: number; completed: boolean };
}
