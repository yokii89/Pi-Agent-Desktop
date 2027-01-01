import { randomUUID } from "node:crypto";
import type { ContinuousVoiceBatch } from "../../shared/continuousVoice";
import type { DictationUpdate } from "../../shared/dictation";
import type { PromptDisposition } from "../../shared/ipc";
import { type DesktopVoiceSnapshot, VOICE_LIMITS, type VoiceShortcut } from "../../shared/voice";
import type { ComputerVoiceBinding } from "../computer/taskBroker";
import type { DictationController } from "./dictation";

interface Clip {
  id: string;
  recordingId?: string;
  owner: number;
  gestureId: number;
  binding: ComputerVoiceBinding;
  phase: NonNullable<DesktopVoiceSnapshot["clip"]>["phase"];
  release: () => void;
  timer?: ReturnType<typeof setTimeout>;
  transcript: string;
  sequence: number;
  accepted?: boolean;
  pending?: number;
  receivedSeconds?: number;
}
interface Dependencies {
  dictation: (
    changed: (update: DictationUpdate) => void,
  ) => Pick<DictationController, "start" | "batch" | "finish" | "cancel"> &
    Partial<Pick<DictationController, "dispose">>;
  owner: () => number | undefined;
  binding: () => ComputerVoiceBinding | undefined;
  valid: (binding: ComputerVoiceBinding) => Promise<boolean>;
  submit: (binding: ComputerVoiceBinding, text: string) => Promise<PromptDisposition>;
  pause: (binding: ComputerVoiceBinding) => void;
  retain: () => () => void;
  changed: (snapshot: DesktopVoiceSnapshot) => void;
}

/** One physical gesture, one original task and at most one prompt after its final audio drains. */
export class DesktopVoiceController {
  private clip?: Clip;
  private readyOwner?: number;
  private readonly dictation: ReturnType<Dependencies["dictation"]>;
  private state: DesktopVoiceSnapshot = {
    revision: 0,
    shortcut: "Control+Shift+Space",
    availability: "disabled",
    drafts: [],
  };
  constructor(private readonly deps: Dependencies) {
    this.dictation = deps.dictation((update) => this.recognized(update));
  }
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
    const clip: Clip = {
      id: randomUUID(),
      owner,
      gestureId,
      binding,
      phase: "preparing",
      release: this.deps.retain(),
      transcript: "",
      sequence: 0,
    };
    this.clip = clip;
    // Revoke native input before microphone acquisition can start.
    if (binding.interrupted) this.deps.pause(binding);
    clip.timer = setTimeout(() => {
      if (this.clip !== clip) return;
      this.notice("VOICE_TIMEOUT");
      this.cancel();
    }, VOICE_LIMITS.preparationMs);
    clip.timer.unref?.();
    this.emit();
    void this.prepare(clip);
  }
  private async prepare(clip: Clip): Promise<void> {
    try {
      const { id } = await this.dictation.start(clip.owner);
      if (this.clip !== clip) {
        await this.dictation.cancel(clip.owner, id);
        return;
      }
      clip.recordingId = id;
      this.emit();
    } catch (error) {
      if (this.clip !== clip) return;
      this.notice(error instanceof Error ? error.message : "VOICE_ENGINE");
      this.cancel();
    }
  }
  started(owner: number, id: string): void {
    const clip = this.owned(owner, id);
    if (clip.phase !== "preparing" || !clip.recordingId) throw new Error("VOICE_CANCELLED");
    clearTimeout(clip.timer);
    clip.phase = "recording";
    this.emit();
  }
  async batch(owner: number, request: ContinuousVoiceBatch): Promise<void> {
    const clip = this.owned(owner, request.id);
    if (!clip.recordingId || !["preparing", "recording", "encoding"].includes(clip.phase))
      throw new Error("VOICE_CANCELLED");
    await this.dictation.batch(owner, { ...request, id: clip.recordingId });
  }
  released(gestureId: number): void {
    const clip = this.clip;
    if (!clip || clip.gestureId !== gestureId) return;
    if (clip.phase === "preparing") {
      this.cancel();
      return;
    }
    if (clip.phase !== "recording") return;
    clip.phase = "encoding";
    clip.timer = setTimeout(() => {
      if (this.clip !== clip) return;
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
  async transcribe(owner: number, id: string): Promise<void> {
    const clip = this.owned(owner, id);
    if (clip.phase !== "encoding" || !clip.recordingId) throw new Error("VOICE_CANCELLED");
    clearTimeout(clip.timer);
    clip.phase = "transcribing";
    this.emit();
    try {
      await this.dictation.finish(owner, clip.recordingId);
      if (this.clip !== clip) return;
      const text = clip.transcript.trim();
      if (!text) {
        this.notice("empty");
        return;
      }
      const valid = !clip.binding.interrupted && (await this.deps.valid(clip.binding));
      if (this.clip !== clip) return;
      if (valid) {
        clip.phase = "submitting";
        this.emit();
        try {
          const disposition = await this.deps.submit(clip.binding, text);
          if (disposition === "started" || disposition === "handled") clip.accepted = true;
        } catch {
          // An uncertain submission is never retried. Keep the original text reviewable.
        }
      }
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
  disconnect(): void {
    this.readyOwner = undefined;
    this.cancel();
  }
  cancel(): void {
    const clip = this.clip;
    if (!clip) return;
    this.clip = undefined;
    if (clip.phase === "submitting") this.deps.pause(clip.binding);
    this.finish(clip);
    void this.dictation.cancel().catch(() => {});
  }
  get retaining(): boolean {
    return this.clip?.phase === "preparing" || this.clip?.phase === "recording";
  }
  dispose(): void {
    this.disconnect();
    void this.dictation.dispose?.().catch(() => {});
  }
  taskChanged(snapshot: import("../../shared/computer/tasks").ComputerTaskSnapshot): void {
    const clip = this.clip;
    if (!clip || snapshot.sessionId !== clip.binding.sessionId) return;
    if (
      clip.phase === "submitting" &&
      ["input_changed", "accepted", "settled"].includes(snapshot.reason ?? "")
    )
      return;
    if (snapshot.id !== clip.binding.taskId) {
      this.cancel();
      return;
    }
    if (snapshot.state !== "stopped" && snapshot.state !== "finished") return;
    if (
      clip.binding.interrupted &&
      ["voice_interrupted", "user_takeover"].includes(snapshot.reason ?? "")
    )
      return;
    this.cancel();
  }
  private recognized(update: DictationUpdate): void {
    const clip = this.clip;
    if (!clip || clip.recordingId !== update.id || update.sequence <= clip.sequence) return;
    clip.sequence = update.sequence;
    clip.pending = update.pending;
    clip.receivedSeconds = update.receivedSeconds;
    if (update.text) clip.transcript += (clip.transcript ? " " : "") + update.text;
    if (update.error) {
      this.notice(update.error);
      this.cancel();
    } else this.emit();
  }
  private owned(owner: number, id: string): Clip {
    const clip = this.clip;
    if (!clip || clip.owner !== owner || clip.id !== id) throw new Error("VOICE_CANCELLED");
    return clip;
  }
  private finish(clip: Clip): void {
    if (!clip.accepted && clip.transcript.trim())
      this.state.drafts.push({
        id: clip.id,
        sessionId: clip.binding.sessionId,
        text: clip.transcript.trim(),
        interrupted: clip.binding.interrupted,
      });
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
          captureReady: !!clip.recordingId,
          pending: clip.pending,
          receivedSeconds: clip.receivedSeconds,
          ...(clip.transcript ? { transcript: clip.transcript } : {}),
        }
      : undefined;
    this.state.revision++;
    this.deps.changed(this.snapshot());
  }
}
