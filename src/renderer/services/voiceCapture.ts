import { VOICE_LIMITS, type VoiceAudio } from "../../shared/voice";

interface Recording {
  stream: MediaStream;
  recorder: MediaRecorder;
  chunks: Blob[];
  bytes: number;
  timer: ReturnType<typeof setTimeout>;
  done: Promise<VoiceAudio>;
  reject: (error: Error) => void;
  cleanup: () => void;
}

/** Capture starts only after host authorization, never on import or component mount. */
export class VoiceCapture {
  constructor(
    private readonly interrupted?: () => void,
    private readonly limitReached?: () => void,
  ) {}
  private generation = 0;
  private recording: Recording | undefined;
  private preparing = false;

  async start(signal?: AbortSignal): Promise<MediaStream> {
    this.cancel();
    const generation = ++this.generation;
    this.preparing = true;
    if (!MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) {
      this.preparing = false;
      throw new Error("Opus recording unavailable");
    }
    const abort = () => {
      if (this.generation === generation) {
        this.cancel();
        this.interrupted?.();
      }
    };
    signal?.addEventListener("abort", abort, { once: true });
    window.addEventListener("pagehide", abort, { once: true });
    const permissionTimer = setTimeout(abort, VOICE_LIMITS.preparationMs);
    let stream: MediaStream | undefined;
    try {
      if (signal?.aborted) throw new Error("Recording cancelled");
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true },
        video: false,
      });
      if (this.generation !== generation || signal?.aborted) throw new Error("Recording cancelled");
      const recorder = new MediaRecorder(stream, {
        mimeType: "audio/webm;codecs=opus",
        audioBitsPerSecond: 32_000,
      });
      let resolve!: (audio: VoiceAudio) => void;
      let reject!: (error: Error) => void;
      const done = new Promise<VoiceAudio>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      // Cancellation can precede the key-up consumer attaching to done.
      void done.catch(() => {});
      const recording: Recording = {
        stream,
        recorder,
        chunks: [],
        bytes: 0,
        done,
        reject,
        timer: setTimeout(() => {
          if (generation !== this.generation) return;
          if (this.limitReached) this.limitReached();
          else abort();
        }, VOICE_LIMITS.recordingMs),
        cleanup: () => {
          clearTimeout(recording.timer);
          signal?.removeEventListener("abort", abort);
          window.removeEventListener("pagehide", abort);
          for (const track of recording.stream.getTracks()) track.stop();
          if (this.recording === recording) this.recording = undefined;
        },
      };
      recorder.ondataavailable = (event) => {
        if (generation !== this.generation) return;
        recording.bytes += event.data.size;
        if (recording.bytes > VOICE_LIMITS.audioBytes) {
          abort();
          return;
        }
        if (event.data.size) recording.chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (generation === this.generation) {
          recording.reject(new Error("Microphone recording failed"));
          abort();
        }
      };
      for (const track of stream.getAudioTracks())
        track.addEventListener("ended", abort, { once: true });
      recorder.onstop = () => {
        recording.cleanup();
        if (generation !== this.generation) {
          recording.chunks.length = 0;
          return;
        }
        const blob = new Blob(recording.chunks, { type: "audio/webm;codecs=opus" });
        recording.chunks.length = 0;
        if (blob.size === 0 || blob.size > VOICE_LIMITS.audioBytes) {
          reject(new Error("Invalid recording size"));
          return;
        }
        void blob.arrayBuffer().then(
          (bytes) => {
            if (generation !== this.generation) reject(new Error("Recording cancelled"));
            else resolve({ mimeType: "audio/webm", bytes: new Uint8Array(bytes) });
          },
          () => reject(new Error("Recording encoding failed")),
        );
      };
      this.recording = recording;
      recorder.start(250);
      return stream;
    } catch (error) {
      if (this.generation === generation) this.cancel();
      for (const track of stream?.getTracks() ?? []) track.stop();
      signal?.removeEventListener("abort", abort);
      window.removeEventListener("pagehide", abort);
      throw error;
    } finally {
      clearTimeout(permissionTimer);
      if (this.generation === generation) this.preparing = false;
    }
  }

  stop(): Promise<VoiceAudio> {
    const recording = this.recording;
    if (!recording || this.preparing) {
      this.cancel();
      return Promise.reject(new Error("Recording not ready"));
    }
    if (recording.recorder.state !== "inactive") recording.recorder.stop();
    return recording.done;
  }

  cancel(): void {
    this.generation++;
    this.preparing = false;
    const recording = this.recording;
    if (!recording) return;
    recording.reject(new Error("Recording cancelled"));
    if (recording.recorder.state !== "inactive") recording.recorder.stop();
    recording.cleanup();
    recording.chunks.length = 0;
  }
}
