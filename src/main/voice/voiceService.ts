import { randomUUID } from "node:crypto";
import {
  parseVoiceSettings,
  VOICE_LIMITS,
  type VoiceAudio,
  type VoiceModelId,
  type VoiceSettings,
} from "../../shared/voice";
import { validateVoiceAudio } from "./audio";
import { transcribeLocalWhisper } from "./localWhisper";
import type { VoiceModelStore } from "./modelStore";
import type { OfflineVoiceRuntime } from "./offlineRuntime";

interface Capture {
  id: string;
  owner: number;
  settings: VoiceSettings;
  controller: AbortController;
  phase: "recording" | "transcribing";
  timer: ReturnType<typeof setTimeout>;
}
interface VoiceServiceOptions {
  settings: () => VoiceSettings;
  models: Pick<
    VoiceModelStore,
    "snapshot" | "ensure" | "startInstall" | "remove" | "cancelDownload"
  >;
  runtime: Pick<OfflineVoiceRuntime, "transcribe" | "reset">;
  localWhisper?: typeof transcribeLocalWhisper;
}

/** App-level transcription only. Results are editable text, never prompts or computer authority. */
export class VoiceService {
  private active?: Capture;
  private continuous?: { id: string; owner: number };
  private mutatingModels = false;
  private disposed = false;
  constructor(private readonly options: VoiceServiceOptions) {}

  private readySettings(): VoiceSettings {
    const settings = parseVoiceSettings(this.options.settings());
    if (!settings) throw new Error("VOICE_SETTINGS");
    if (
      settings.provider === "local" &&
      this.options.models.snapshot().models.find((m) => m.id === settings.localModel)?.state !==
        "ready"
    )
      throw new Error("VOICE_MODEL_MISSING");
    return settings;
  }

  /** Reserve all three capture entrances while continuous audio and serial STT share this service. */
  reserveContinuous(owner: number): { id: string } {
    if (this.disposed || this.active || this.continuous || this.mutatingModels)
      throw new Error("VOICE_BUSY");
    this.readySettings();
    const id = randomUUID();
    this.continuous = { owner, id };
    return { id };
  }

  async releaseContinuous(owner: number, id: string): Promise<void> {
    if (this.continuous?.owner !== owner || this.continuous.id !== id) return;
    const reservation = this.continuous;
    try {
      const capture = this.active;
      if (capture?.owner === owner) await this.cancel(owner, capture.id);
    } finally {
      if (this.continuous === reservation) this.continuous = undefined;
    }
  }

  begin(owner: number, continuousId?: string): { id: string } {
    if (
      this.disposed ||
      this.active ||
      this.mutatingModels ||
      (this.continuous &&
        (this.continuous.owner !== owner || this.continuous.id !== continuousId)) ||
      (continuousId !== undefined && this.continuous?.id !== continuousId)
    )
      throw new Error("VOICE_BUSY");
    const settings = this.readySettings();
    const id = randomUUID();
    this.active = {
      id,
      owner,
      settings,
      controller: new AbortController(),
      phase: "recording",
      timer: setTimeout(
        () => {
          void this.cancel(owner, id).catch(() => {});
        },
        VOICE_LIMITS.preparationMs + VOICE_LIMITS.recordingMs + VOICE_LIMITS.encodingMs,
      ),
    };
    return { id };
  }

  recordingFor(owner: number): boolean {
    return (
      this.continuous?.owner === owner ||
      (this.active?.owner === owner && this.active.phase === "recording")
    );
  }

  async transcribe(owner: number, id: string, audio: VoiceAudio): Promise<string> {
    const capture = this.active;
    if (!capture || capture.id !== id || capture.owner !== owner || capture.phase !== "recording")
      throw new Error("VOICE_CANCELLED");
    capture.phase = "transcribing";
    clearTimeout(capture.timer);
    const local = capture.settings.provider === "local";
    capture.timer = setTimeout(
      () => capture.controller.abort(new Error("VOICE_TIMEOUT")),
      local ? VOICE_LIMITS.localTranscriptionMs : VOICE_LIMITS.transcriptionMs,
    );
    const { signal } = capture.controller;
    try {
      try {
        if (validateVoiceAudio(audio) !== "clip.wav") throw new Error();
      } catch {
        throw new Error("VOICE_AUDIO");
      }
      const { settings } = capture;
      const text = local
        ? await this.options.runtime.transcribe(
            settings.localModel,
            settings.language,
            await this.options.models.ensure(settings.localModel, signal),
            audio,
            signal,
          )
        : await (this.options.localWhisper ?? transcribeLocalWhisper)(settings, audio, signal);
      signal.throwIfAborted();
      if (this.active !== capture) throw new Error("VOICE_CANCELLED");
      return text;
    } catch (error) {
      if (signal.aborted)
        throw new Error(
          signal.reason instanceof Error && signal.reason.message === "VOICE_TIMEOUT"
            ? "VOICE_TIMEOUT"
            : "VOICE_CANCELLED",
        );
      throw error instanceof Error && /^VOICE_/.test(error.message)
        ? error
        : new Error("VOICE_ENGINE");
    } finally {
      clearTimeout(capture.timer);
      if (this.active === capture) this.active = undefined;
    }
  }

  async cancel(owner: number, id?: string): Promise<void> {
    const capture = this.active;
    if (!capture || capture.owner !== owner || (id !== undefined && capture.id !== id)) return;
    this.active = undefined;
    clearTimeout(capture.timer);
    capture.controller.abort();
    if (capture.phase === "transcribing" && capture.settings.provider === "local")
      await this.options.runtime.reset();
  }

  async install(id: VoiceModelId) {
    if (this.active || this.continuous || this.mutatingModels || this.disposed)
      throw new Error("VOICE_BUSY");
    this.mutatingModels = true;
    try {
      await this.options.runtime.reset();
      return this.options.models.startInstall(id);
    } finally {
      this.mutatingModels = false;
    }
  }

  async remove(id: VoiceModelId) {
    if (this.active || this.continuous || this.mutatingModels || this.disposed)
      throw new Error("VOICE_BUSY");
    this.mutatingModels = true;
    try {
      await this.options.runtime.reset();
      return await this.options.models.remove(id);
    } finally {
      this.mutatingModels = false;
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.continuous = undefined;
    if (this.active) await this.cancel(this.active.owner);
    await Promise.all([this.options.models.cancelDownload(), this.options.runtime.reset()]);
  }
}
