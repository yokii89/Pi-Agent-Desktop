import type { DesktopVoiceSnapshot } from "../../shared/voice";
import { VoiceCapture } from "./voiceCapture";
import { voiceService, voiceWav } from "./voiceService";

interface Capture {
  id: string;
  controller: AbortController;
  microphone: VoiceCapture;
  released: boolean;
}

/** The application shell owns this collector; composer and session panel lifetimes do not. */
export class DesktopVoiceCapture {
  private active?: Capture;
  constructor(private readonly error: (error: unknown) => void) {}
  receive(snapshot: DesktopVoiceSnapshot): void {
    const clip = snapshot.clip;
    if (this.active?.id !== clip?.id) this.clear();
    if (!clip) return;
    if (!this.active && clip.phase === "preparing") {
      const capture: Capture = {
        id: clip.id,
        controller: new AbortController(),
        microphone: new VoiceCapture(() => this.failed(capture, new Error("VOICE_MICROPHONE"))),
        released: false,
      };
      this.active = capture;
      void capture.microphone
        .start(capture.controller.signal)
        .then(async () => {
          if (this.active === capture && !capture.controller.signal.aborted)
            await voiceService.desktopStarted(capture.id);
        })
        .catch(() => this.failed(capture, new Error("VOICE_MICROPHONE")));
    }
    const capture = this.active;
    if (capture && clip.phase === "encoding" && !capture.released) {
      capture.released = true;
      void this.release(capture);
    }
  }
  dispose(): void {
    const id = this.active?.id;
    this.clear();
    if (id) void voiceService.desktopCancel(id).catch(() => {});
  }
  private clear(): void {
    const capture = this.active;
    this.active = undefined;
    capture?.controller.abort();
    capture?.microphone.cancel();
  }
  private failed(capture: Capture, error: unknown): void {
    if (this.active !== capture || capture.controller.signal.aborted) return;
    this.error(error);
    this.dispose();
  }
  private async release(capture: Capture): Promise<void> {
    try {
      const audio = await voiceWav(await capture.microphone.stop(), capture.controller.signal);
      if (this.active === capture && !capture.controller.signal.aborted)
        await voiceService.desktopRelease(capture.id, audio);
    } catch (error) {
      this.failed(capture, error);
    }
  }
}
