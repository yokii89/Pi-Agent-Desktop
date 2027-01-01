import type { ContinuousVoiceSnapshot } from "../../shared/continuousVoice";
import { continuousVoiceService } from "./continuousVoiceService";
import { PcmVoiceCapture } from "./pcmVoiceCapture";

/** App-owned continuous collector; manual dictation uses the same PCM transport. */
export class ContinuousVoiceCapture {
  private id?: string;
  private readonly capture: PcmVoiceCapture;
  constructor(private readonly failed: (error: unknown) => void) {
    continuousVoiceService.setCaptureFinisher(async (id) => {
      if (this.id === id) await this.capture.finish();
    });
    this.capture = new PcmVoiceCapture(continuousVoiceService.batch, (error) => {
      this.failed(error);
      this.dispose(
        true,
        error instanceof Error && error.message === "VOICE_BACKPRESSURE"
          ? "VOICE_BACKPRESSURE"
          : "VOICE_MICROPHONE",
      );
    });
  }
  receive(snapshot: ContinuousVoiceSnapshot): void {
    const listening = snapshot.listening;
    if (this.id && this.id !== listening?.id) this.dispose(false);
    if (listening?.finishing && this.id === listening.id) {
      void continuousVoiceService.stop(listening.id).catch((error) => {
        if (this.id === listening.id) this.failed(error);
      });
      return;
    }
    if (!listening || listening.phase === "preparing" || this.id) return;
    const id = listening.id;
    this.id = id;
    void this.capture.start(id).catch((error) => {
      if (this.id !== id) return;
      this.failed(error);
      this.dispose(true, "VOICE_MICROPHONE");
    });
  }
  dispose(notify = true, error?: "VOICE_MICROPHONE" | "VOICE_BACKPRESSURE"): void {
    const id = this.id;
    this.id = undefined;
    this.capture.cancel();
    if (notify && id) void continuousVoiceService.cancel(id, error).catch(() => {});
  }
}
