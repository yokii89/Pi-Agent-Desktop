import { VoiceCapture } from "../../src/renderer/services/voiceCapture";
import type { VoiceAudio } from "../../src/shared/voice";

declare global {
  interface Window {
    voiceProbe: { submit: (audio: VoiceAudio) => Promise<void> };
  }
}

/** Uses Chromium's synthetic microphone; proves encoding/cleanup, not speech accuracy. */
export async function run(): Promise<void> {
  const capture = new VoiceCapture();
  try {
    await capture.start();
    await new Promise((resolve) => setTimeout(resolve, 400));
    const audio = await capture.stop();
    await window.voiceProbe.submit(audio);
    const latePermission = capture.start();
    capture.cancel();
    let rejected = false;
    try {
      await latePermission;
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error("Cancelled microphone acquisition was accepted");
  } finally {
    capture.cancel();
  }
}
