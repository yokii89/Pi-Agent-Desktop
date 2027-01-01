import { useCallback, useEffect, useRef, useState } from "react";
import { VOICE_LIMITS } from "../../shared/voice";
import { VoiceCapture } from "../services/voiceCapture";
import { voiceErrorText, voiceService, voiceWav } from "../services/voiceService";
import { useUiStore } from "../stores/uiStore";
import { cleanVoiceTranscript } from "../utils/voiceTranscript";
import { useT } from "./useT";

interface Recording {
  id?: string;
  deliver: (text: string) => void;
  capture: VoiceCapture;
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
}

export function useVoiceRecording(onTranscript: (text: string) => void) {
  const t = useT();
  const { showToast } = useUiStore();
  const [phase, setPhase] = useState<"idle" | "preparing" | "recording" | "transcribing">("idle");
  const [stream, setStream] = useState<MediaStream>();
  const active = useRef<Recording | undefined>(undefined);
  const mounted = useRef(true);

  const cancel = useCallback(() => {
    const recording = active.current;
    active.current = undefined;
    recording?.controller.abort();
    recording?.capture.cancel();
    clearTimeout(recording?.timer);
    if (recording?.id) void voiceService.cancel(recording.id).catch(() => {});
    if (mounted.current) {
      setStream(undefined);
      setPhase("idle");
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const hidden = () => {
      if (document.hidden) cancel();
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && active.current) {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("pagehide", cancel);
    return () => {
      mounted.current = false;
      cancel();
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("pagehide", cancel);
    };
  }, [cancel]);

  const start = async () => {
    if (active.current) return;
    const recording: Recording = {
      deliver: onTranscript,
      capture: new VoiceCapture(),
      controller: new AbortController(),
    };
    active.current = recording;
    setPhase("preparing");
    recording.timer = setTimeout(cancel, VOICE_LIMITS.recordingMs);
    try {
      const { id } = await voiceService.begin();
      recording.id = id;
      if (recording.controller.signal.aborted || active.current !== recording) {
        await voiceService.cancel(id);
        return;
      }
      try {
        const stream = await recording.capture.start(recording.controller.signal);
        if (active.current === recording) setStream(stream);
      } catch {
        throw new Error("VOICE_MICROPHONE");
      }
      if (active.current === recording) setPhase("recording");
    } catch (error) {
      if (!recording.controller.signal.aborted && active.current === recording) {
        showToast(voiceErrorText(t, error));
        cancel();
      }
    }
  };

  const stop = async () => {
    const recording = active.current;
    if (!recording?.id || phase !== "recording") return;
    clearTimeout(recording.timer);
    setStream(undefined);
    setPhase("transcribing");
    try {
      const audio = await voiceWav(await recording.capture.stop(), recording.controller.signal);
      const text = cleanVoiceTranscript(await voiceService.transcribe(recording.id, audio));
      if (active.current === recording && !recording.controller.signal.aborted) {
        if (text) recording.deliver(text);
        else showToast(t("voice.empty"));
      }
    } catch (error) {
      if (active.current === recording && !recording.controller.signal.aborted)
        showToast(voiceErrorText(t, error));
    } finally {
      if (active.current === recording) cancel();
    }
  };
  return { phase, stream, start, stop, cancel };
}
