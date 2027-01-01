import { randomUUID } from "node:crypto";
import type { PromptDisposition } from "../../shared/ipc";
import {
  type DesktopVoiceSnapshot,
  VOICE_LIMITS,
  type VoiceAudio,
  type VoiceShortcut,
} from "../../shared/voice";
import type { ComputerVoiceBinding } from "../computer/taskBroker";
import type { VoiceService } from "./voiceService";

interface Clip {
  id: string;
  owner: number;
  gestureId: number;
  binding: ComputerVoiceBinding;
  phase: NonNullable<DesktopVoiceSnapshot["clip"]>["phase"];
  release: () => void;
  timer?: ReturnType<typeof setTimeout>;
  transcript?: string;
}
interface Dependencies {
  service: Pick<VoiceService, "begin" | "transcribe" | "cancel">;
  owner: () => number | undefined;
  binding: () => ComputerVoiceBinding | undefined;
  valid: (binding: ComputerVoiceBinding) => Promise<boolean>;
  submit: (binding: ComputerVoiceBinding, text: string) => Promise<PromptDisposition>;
  pause: (binding: ComputerVoiceBinding) => void;
  retain: () => () => void;
  changed: (snapshot: DesktopVoiceSnapshot) => void;
}

/** One physical gesture, one host binding, and at most one prompt. Transcription grants no authority. */
export class DesktopVoiceController {
  private clip?: Clip;
  private readyOwner?: number;
  private state: DesktopVoiceSnapshot = {
    revision: 0,
    shortcut: "Control+Shift+Space",
    availability: "disabled",
    drafts: [],
  };
  constructor(private readonly deps: Dependencies) {}

  snapshot(): DesktopVoiceSnapshot {
    return structuredClone(this.state);
  }
  ready(owner: number): DesktopVoiceSnapshot {
    this.readyOwner = owner;
    return this.snapshot();
  }
  availability(shortcut: VoiceShortcut, availability: DesktopVoiceSnapshot["availability"]): void {
    if (this.state.shortcut === shortcut && this.state.availability === availability) return;
    this.state.shortcut = shortcut;
    this.state.availability = availability;
    this.emit();
  }
  press(gestureId: number): void {
    if (this.clip || this.state.availability !== "ready") return;
    const owner = this.deps.owner();
    const binding = this.deps.binding();
    if (owner === undefined || this.readyOwner !== owner || !binding) return;
    if (this.state.drafts.length >= 16) {
      this.notice("VOICE_BUSY");
      return;
    }
    try {
      const { id } = this.deps.service.begin(owner);
      const clip: Clip = {
        id,
        owner,
        gestureId,
        binding,
        phase: "preparing",
        release: this.deps.retain(),
      };
      this.clip = clip;
      clip.timer = setTimeout(() => {
        this.notice("VOICE_TIMEOUT");
        this.cancel();
      }, VOICE_LIMITS.recordingMs);
      clip.timer.unref?.();
      // Revocation and native input release happen before microphone acquisition can start.
      if (binding.interrupted) this.deps.pause(binding);
      this.emit();
    } catch (error) {
      this.cancel();
      this.notice(error instanceof Error ? error.message : "VOICE_ENGINE");
    }
  }
  started(owner: number, id: string): void {
    const clip = this.owned(owner, id);
    if (clip.phase !== "preparing") throw new Error("VOICE_CANCELLED");
    clip.phase = "recording";
    this.emit();
  }
  released(gestureId: number): void {
    const clip = this.clip;
    if (!clip || clip.gestureId !== gestureId) return;
    if (clip.phase === "preparing") {
      this.cancel();
      return;
    }
    if (clip.phase !== "recording") return;
    clearTimeout(clip.timer);
    clip.phase = "encoding";
    clip.timer = setTimeout(() => {
      this.notice("VOICE_AUDIO");
      this.cancel();
    }, VOICE_LIMITS.encodingMs);
    clip.timer.unref?.();
    clip.release();
    clip.release = () => {};
    this.emit();
  }
  cancelled(gestureId: number): void {
    if (this.clip?.gestureId === gestureId) this.cancel();
  }
  async transcribe(owner: number, id: string, audio: VoiceAudio): Promise<void> {
    const clip = this.owned(owner, id);
    if (clip.phase !== "encoding") throw new Error("VOICE_CANCELLED");
    clearTimeout(clip.timer);
    clip.phase = "transcribing";
    this.emit();
    try {
      const text = (await this.deps.service.transcribe(owner, id, audio)).trim();
      if (this.clip !== clip) return;
      if (text.length > VOICE_LIMITS.textCharacters) throw new Error("VOICE_RESPONSE");
      if (!text) {
        this.notice("empty");
        return;
      }
      clip.transcript = text;
      const valid = !clip.binding.interrupted && (await this.deps.valid(clip.binding));
      if (this.clip !== clip) return;
      if (valid) {
        clip.phase = "submitting";
        this.emit();
        try {
          const disposition = await this.deps.submit(clip.binding, text);
          if (disposition === "started" || disposition === "handled") return;
          // The Runtime rejects busy voice prompts before invoking SDK queueing.
          throw new Error("VOICE_SESSION_BUSY");
        } catch {
          // Never retry an uncertain submission; preserve text for explicit user review.
          if (this.clip !== clip) return;
        }
      }
      if (this.clip === clip)
        this.state.drafts.push({
          id,
          sessionId: clip.binding.sessionId,
          text,
          interrupted: clip.binding.interrupted,
        });
    } catch (error) {
      if (this.clip === clip) this.notice(error instanceof Error ? error.message : "VOICE_ENGINE");
    } finally {
      if (this.clip === clip) this.finish(clip);
    }
  }
  cancelFor(owner: number, id: string): void {
    if (this.clip?.owner === owner && this.clip.id === id) this.cancel();
  }
  acknowledge(id: string): void {
    const drafts = this.state.drafts.filter((draft) => draft.id !== id);
    if (drafts.length === this.state.drafts.length) return;
    this.state.drafts = drafts;
    this.emit();
  }
  /** A lost renderer/OS session cannot resume recording when the window returns. */
  disconnect(): void {
    this.readyOwner = undefined;
    this.cancel();
  }
  cancel(): void {
    const clip = this.clip;
    if (!clip) return;
    if (clip.phase === "submitting") this.deps.pause(clip.binding);
    this.finish(clip);
    void this.deps.service.cancel(clip.owner, clip.id).catch(() => {});
  }
  get retaining(): boolean {
    return this.clip?.phase === "preparing" || this.clip?.phase === "recording";
  }
  private owned(owner: number, id: string): Clip {
    const clip = this.clip;
    if (!clip || clip.owner !== owner || clip.id !== id) throw new Error("VOICE_CANCELLED");
    return clip;
  }
  private finish(clip: Clip): void {
    this.clip = undefined;
    clearTimeout(clip.timer);
    clip.release();
    this.emit();
  }
  private notice(code: string): void {
    this.state.notice = {
      id: randomUUID(),
      code: /^VOICE_[A-Z_]+$/.test(code) || code === "empty" ? code : "VOICE_ENGINE",
    };
    this.emit();
  }
  private emit(): void {
    const clip = this.clip;
    this.state.clip = clip
      ? {
          id: clip.id,
          sessionId: clip.binding.sessionId,
          title: clip.binding.title,
          phase: clip.phase,
          ...(clip.transcript ? { transcript: clip.transcript } : {}),
        }
      : undefined;
    this.state.revision++;
    this.deps.changed(this.snapshot());
  }
}
