import { randomUUID } from "node:crypto";
import {
  VOICE_LIMITS,
  type VoiceAudio,
  type VoiceBinding,
  type VoiceDestination,
  type VoicePhase,
  type VoiceTranscriptionConfig,
} from "../../shared/voice";
import { transcribeVoice } from "./transcribe";

interface Segment {
  id: string;
  binding: VoiceBinding;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
  started: number;
  phase: Exclude<VoicePhase, "idle">;
}
interface VoiceDependencies {
  config: () => VoiceTranscriptionConfig;
  destination: (binding: Readonly<VoiceBinding>) => VoiceDestination;
  deliver: (
    binding: Readonly<VoiceBinding>,
    text: string,
    destination: Exclude<VoiceDestination, "drop">,
  ) => void;
  fetch?: typeof fetch;
  now?: () => number;
}

/** Host-owned segment identity, cancellation and once-only delivery. P0 has no renderer IPC. */
export class VoiceSegments {
  private active: Segment | undefined;
  private now: () => number;
  constructor(private deps: VoiceDependencies) {
    this.now = deps.now ?? Date.now;
  }
  get phase(): VoicePhase {
    return this.active?.phase ?? "idle";
  }

  begin(binding: VoiceBinding): string {
    this.cancel();
    const id = randomUUID();
    const segment: Segment = {
      id,
      binding: { ...binding },
      controller: new AbortController(),
      started: this.now(),
      phase: "recording",
      timer: setTimeout(() => this.cancel(id), VOICE_LIMITS.recordingMs),
    };
    this.active = segment;
    return id;
  }

  cancel(id?: string): void {
    const active = this.active;
    if (!active || (id !== undefined && active.id !== id)) return;
    this.active = undefined;
    clearTimeout(active.timer);
    active.controller.abort();
  }

  async release(id: string, audio: VoiceAudio): Promise<"sent" | "draft" | "empty" | "cancelled"> {
    const active = this.active;
    if (!active || active.id !== id || active.phase !== "recording") return "cancelled";
    if (this.now() - active.started > VOICE_LIMITS.recordingMs) {
      this.cancel(id);
      return "cancelled";
    }
    clearTimeout(active.timer);
    active.phase = "transcribing";
    active.timer = setTimeout(() => this.cancel(id), VOICE_LIMITS.transcriptionMs);
    try {
      const text = await transcribeVoice(
        this.deps.config(),
        audio,
        active.controller.signal,
        this.deps.fetch,
      );
      if (this.active !== active || active.controller.signal.aborted) return "cancelled";
      if (!text) return "empty";
      const destination = this.deps.destination(active.binding);
      if (destination === "drop") return "cancelled";
      this.deps.deliver(active.binding, text, destination);
      return destination === "send" ? "sent" : "draft";
    } catch (error) {
      if (this.active !== active || active.controller.signal.aborted) return "cancelled";
      throw error;
    } finally {
      clearTimeout(active.timer);
      if (this.active === active) this.active = undefined;
    }
  }
}
