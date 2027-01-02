/** Per-work-unit/failure budgets. Live microphones have no overall duration limit. */
export const VOICE_LIMITS = {
  preparationMs: 15_000,
  recordingMs: 30_000, // One encoded/STT clip, never a live microphone timer.
  encodingMs: 5_000,
  audioBytes: 8 * 1024 * 1024,
  transcriptionMs: 30_000,
  localTranscriptionMs: 180_000,
  modelIdleMs: 60_000,
  responseBytes: 64 * 1024,
  textCharacters: 16_000,
} as const;
export type VoiceMimeType = "audio/webm" | "audio/wav";
export interface VoiceAudio {
  mimeType: VoiceMimeType;
  bytes: Uint8Array;
}
export interface VoiceBinding {
  sessionId: string;
  runtimeId: string;
  taskId: string;
  targetId: string;
  epoch: number;
}
export interface VoiceTranscriptionConfig {
  endpoint: string;
  model: string;
  language?: Exclude<VoiceLanguage, "auto">;
  apiKey?: string;
}
export type VoiceDestination = "send" | "draft" | "drop";
export type VoicePhase = "idle" | "recording" | "transcribing";

export const VOICE_LANGUAGES = ["auto", "zh", "en", "de", "es", "fr"] as const;
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number];
export const VOICE_MODEL_IDS = [
  "whisper:small",
  "whisper:small-cuda",
  "whisper:turbo",
  "parakeet:v3",
  "canary:180m-flash",
] as const;
export type VoiceModelId = (typeof VOICE_MODEL_IDS)[number];
export const VOICE_MODELS: readonly {
  id: VoiceModelId;
  title: string;
  bytes: number;
  languages: readonly VoiceLanguage[];
  languageNote: "multilingual" | "european" | "four";
}[] = [
  {
    id: "whisper:small",
    title: "Whisper small",
    bytes: 375485327,
    languages: VOICE_LANGUAGES,
    languageNote: "multilingual",
  },
  {
    id: "whisper:small-cuda",
    title: "Whisper small · NVIDIA CUDA",
    bytes: 3009101187,
    languages: VOICE_LANGUAGES,
    languageNote: "multilingual",
  },
  {
    id: "whisper:turbo",
    title: "Whisper turbo",
    bytes: 1036613791,
    languages: VOICE_LANGUAGES,
    languageNote: "multilingual",
  },
  {
    id: "parakeet:v3",
    title: "Parakeet v3",
    bytes: 671607391,
    languages: ["auto", "en", "de", "es", "fr"],
    languageNote: "european",
  },
  {
    id: "canary:180m-flash",
    title: "Canary 180M Flash",
    bytes: 207170046,
    languages: ["en", "de", "es", "fr"],
    languageNote: "four",
  },
];

export const VOICE_SHORTCUTS = ["Control+Shift+Space", "Control+Shift+F9", "Alt+Shift+F9"] as const;
export type VoiceShortcut = (typeof VOICE_SHORTCUTS)[number];
export function isVoiceShortcut(value: unknown): value is VoiceShortcut {
  return VOICE_SHORTCUTS.some((shortcut) => shortcut === value);
}

export interface VoiceSettings {
  provider: "local" | "whisper-local";
  localModel: VoiceModelId;
  endpoint: string;
  model: string;
  language: VoiceLanguage;
  holdToTalk: boolean;
  shortcut: VoiceShortcut;
}
export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  provider: "local",
  localModel: "whisper:small",
  endpoint: "http://127.0.0.1:8178/v1/audio/transcriptions",
  model: "whisper-1",
  language: "auto",
  holdToTalk: false,
  shortcut: "Control+Shift+Space",
};
export function isVoiceModelId(value: unknown): value is VoiceModelId {
  return typeof value === "string" && VOICE_MODEL_IDS.some((id) => id === value);
}

/** Literal loopback only: never resolve a hostname or send audio through a proxy. */
export function localVoiceEndpoint(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("VOICE_ENDPOINT");
  }
  if (
    value.length > 2048 ||
    !["http:", "https:"].includes(url.protocol) ||
    !["127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("VOICE_ENDPOINT");
  return url;
}

export function parseVoiceSettings(value: unknown): VoiceSettings | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const s = value as Record<string, unknown>;
  if (
    (s.provider !== "local" && s.provider !== "whisper-local") ||
    !isVoiceModelId(s.localModel) ||
    typeof s.endpoint !== "string" ||
    typeof s.model !== "string" ||
    !s.model.trim() ||
    s.model.length > 128 ||
    /[\r\n]/.test(s.model) ||
    !VOICE_LANGUAGES.some((l) => l === s.language) ||
    (s.holdToTalk !== undefined && typeof s.holdToTalk !== "boolean") ||
    (s.shortcut !== undefined && !isVoiceShortcut(s.shortcut))
  )
    return undefined;
  try {
    localVoiceEndpoint(s.endpoint);
  } catch {
    return undefined;
  }
  const language = s.language as VoiceLanguage;
  if (
    s.provider === "local" &&
    !VOICE_MODELS.find((m) => m.id === s.localModel)?.languages.includes(language)
  )
    return undefined;
  return {
    provider: s.provider,
    localModel: s.localModel,
    endpoint: s.endpoint,
    model: s.model.trim(),
    language,
    holdToTalk: s.holdToTalk === true,
    shortcut: isVoiceShortcut(s.shortcut) ? s.shortcut : DEFAULT_VOICE_SETTINGS.shortcut,
  };
}

export interface VoiceModelStatus {
  id: VoiceModelId;
  state: "missing" | "ready" | "downloading" | "verifying" | "error";
  downloaded: number;
  total: number;
  error?: string;
}
export interface VoiceSnapshot {
  models: VoiceModelStatus[];
  notice?: { id: string; code: "cpuFallback" };
}
export interface VoiceReleaseRequest {
  id: string;
  audio: VoiceAudio;
}

/** Application-owned capture state. Native identities and Runtime tokens never enter the UI. */
export interface DesktopVoiceSnapshot {
  revision: number;
  shortcut: VoiceShortcut;
  availability: "disabled" | "waiting" | "ready" | "conflict" | "unavailable";
  clip?: {
    id: string;
    sessionId: string;
    title: string;
    phase: "preparing" | "recording" | "encoding" | "transcribing" | "submitting";
    captureReady?: boolean;
    transcript?: string;
    pending?: number;
    receivedSeconds?: number;
  };
  drafts: { id: string; sessionId: string; text: string; interrupted: boolean }[];
  notice?: { id: string; code: string };
}
export interface VoiceApi {
  snapshot: () => Promise<import("./ipc").IpcResult<VoiceSnapshot>>;
  install: (id: VoiceModelId) => Promise<import("./ipc").IpcResult<VoiceSnapshot>>;
  remove: (id: VoiceModelId) => Promise<import("./ipc").IpcResult<VoiceSnapshot>>;
  cancelDownload: () => Promise<import("./ipc").IpcResult<void>>;
  begin: () => Promise<import("./ipc").IpcResult<{ id: string }>>;
  transcribe: (request: VoiceReleaseRequest) => Promise<import("./ipc").IpcResult<string>>;
  cancel: (id: string) => Promise<import("./ipc").IpcResult<void>>;
  onSnapshot: (listener: (snapshot: VoiceSnapshot) => void) => () => void;
  desktopReady: () => Promise<import("./ipc").IpcResult<DesktopVoiceSnapshot>>;
  desktopStarted: (id: string) => Promise<import("./ipc").IpcResult<void>>;
  desktopBatch: (
    request: import("./continuousVoice").ContinuousVoiceBatch,
  ) => Promise<import("./ipc").IpcResult<void>>;
  desktopRelease: (id: string) => Promise<import("./ipc").IpcResult<void>>;
  desktopCancel: (id: string) => Promise<import("./ipc").IpcResult<void>>;
  desktopAcknowledge: (id: string) => Promise<import("./ipc").IpcResult<void>>;
  onDesktopChanged: (listener: (snapshot: DesktopVoiceSnapshot) => void) => () => void;
}
export const VOICE_IPC = {
  snapshot: "pidesk:voice:snapshot",
  install: "pidesk:voice:install",
  remove: "pidesk:voice:remove",
  cancelDownload: "pidesk:voice:cancelDownload",
  begin: "pidesk:voice:begin",
  transcribe: "pidesk:voice:transcribe",
  cancel: "pidesk:voice:cancel",
  changed: "pidesk:voice:changed",
  desktopReady: "pidesk:voice:desktopReady",
  desktopStarted: "pidesk:voice:desktopStarted",
  desktopBatch: "pidesk:voice:desktopBatch",
  desktopRelease: "pidesk:voice:desktopRelease",
  desktopCancel: "pidesk:voice:desktopCancel",
  desktopAcknowledge: "pidesk:voice:desktopAcknowledge",
  desktopChanged: "pidesk:voice:desktopChanged",
} as const;
