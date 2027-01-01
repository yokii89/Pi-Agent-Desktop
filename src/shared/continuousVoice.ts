import type { IpcResult } from "./ipc";

/** Transport batches are not utterances. Only the local VAD may finalize speech. */
export const CONTINUOUS_VOICE_LIMITS = {
  sampleRate: 16_000,
  batchSamples: 2560,
  inFlightBatches: 2,
  captureTimeoutMs: 5_000,
  sentenceMs: 25_000,
  sentenceWarningMs: 5_000,
  waitingSegments: 2,
  inboxItems: 16,
  minSpeechSeconds: 0.25,
  silenceSeconds: 0.85,
  threshold: 0.6,
} as const;
export type ContinuousVoiceContext = "idle" | "generating" | "guide" | "executing";
export interface ContinuousVoiceItem {
  id: string;
  sessionId: string;
  text: string;
  destination: "waiting" | "sending" | "sent" | "feedback" | "draft" | "saved";
  error?: string;
  canSend?: boolean;
  canInterrupt?: boolean;
}
/** Local main-frame state only. Never forwarded as session events or remote notifications. */
export interface ContinuousVoiceSnapshot {
  revision: number;
  listening?: {
    id: string;
    sessionId: string;
    phase: "preparing" | "listening" | "speaking";
    context: ContinuousVoiceContext;
    transcribing: boolean;
    pending: number;
    longPhrase?: boolean;
  };
  ended?: { sessionId: string; reason: string };
  items: ContinuousVoiceItem[];
}
export interface ContinuousVoiceBatch {
  id: string;
  sequence: number;
  samples: Float32Array;
}
export type ContinuousVoiceAction =
  | "save"
  | "acknowledge"
  | "discard"
  | "interrupt"
  | "send"
  | "edit";
export interface ContinuousVoiceApi {
  snapshot(): Promise<IpcResult<ContinuousVoiceSnapshot>>;
  start(sessionId: string): Promise<IpcResult<ContinuousVoiceSnapshot>>;
  stop(id: string, error?: "VOICE_MICROPHONE" | "VOICE_BACKPRESSURE"): Promise<IpcResult<void>>;
  batch(request: ContinuousVoiceBatch): Promise<IpcResult<void>>;
  action(request: {
    id: string;
    action: ContinuousVoiceAction;
    text?: string;
  }): Promise<IpcResult<void>>;
  onChanged(listener: (snapshot: ContinuousVoiceSnapshot) => void): () => void;
}
export const CONTINUOUS_VOICE_IPC = {
  snapshot: "pidesk:continuousVoice:snapshot",
  start: "pidesk:continuousVoice:start",
  stop: "pidesk:continuousVoice:stop",
  batch: "pidesk:continuousVoice:batch",
  action: "pidesk:continuousVoice:action",
  changed: "pidesk:continuousVoice:changed",
} as const;
