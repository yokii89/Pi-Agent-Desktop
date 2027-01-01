import { useCallback, useEffect, useRef, useState } from "react";
import { VOICE_LIMITS } from "../../shared/voice";
import { dictationService as service } from "../services/dictationService";
import { PcmVoiceCapture } from "../services/pcmVoiceCapture";
import { voiceErrorText } from "../services/voiceService";
import { useUiStore } from "../stores/uiStore";
import { cleanVoiceTranscript } from "../utils/voiceTranscript";
import { useT } from "./useT";

interface Recording {
  id?: string;
  deliver: (text: string, id?: string) => void;
  capture: PcmVoiceCapture;
  controller: AbortController;
  finishing: boolean;
  sequence: number;
  hasText: boolean;
  undo?: (id: string) => void;
  unsubscribe?: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

export function useVoiceRecording(
  onTranscript: (text: string, id?: string) => void,
  onSetup?: () => void,
  onUndoTranscript?: (id: string) => void,
) {
  const t = useT();
  const { showToast } = useUiStore();
  const [phase, setPhase] = useState<"idle" | "preparing" | "recording" | "transcribing">("idle");
  const [stream, setStream] = useState<MediaStream>();
  const [pending, setPending] = useState(0);
  const [undo, setUndo] = useState<(() => void) | undefined>();
  const active = useRef<Recording | undefined>(undefined);
  const mounted = useRef(true);

  const cancel = useCallback(() => {
    const recording = active.current;
    active.current = undefined;
    recording?.unsubscribe?.();
    recording?.controller.abort();
    recording?.capture.cancel();
    clearTimeout(recording?.timer);
    if (recording?.id) void service.cancel(recording.id).catch(() => {});
    if (mounted.current) {
      setStream(undefined);
      setPhase("idle");
      setPending(0);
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
      capture: new PcmVoiceCapture(service.batch, (error) => {
        if (active.current !== recording) return;
        showToast(voiceErrorText(t, error));
        cancel();
      }),
      controller: new AbortController(),
      finishing: false,
      sequence: 0,
      hasText: false,
      undo: onUndoTranscript,
    };
    active.current = recording;
    setPhase("preparing");
    setUndo(undefined);
    recording.unsubscribe = service.onChanged((update) => {
      if (
        active.current !== recording ||
        update.id !== recording.id ||
        update.sequence <= recording.sequence
      )
        return;
      recording.sequence = update.sequence;
      setPending(update.pending ?? 0);
      const text = cleanVoiceTranscript(update.text);
      if (text) {
        recording.hasText = true;
        recording.deliver(text, recording.id);
        if (recording.undo && recording.id)
          setUndo(() => () => {
            if (recording.id) recording.undo?.(recording.id);
            setUndo(undefined);
          });
      }
      if (update.done) {
        if (update.error) showToast(voiceErrorText(t, update.error));
        else if (!recording.hasText) showToast(t("voice.empty"));
        cancel();
      }
    });
    recording.timer = setTimeout(() => {
      if (active.current !== recording) return;
      showToast(t("voice.error.VOICE_TIMEOUT"));
      cancel();
    }, VOICE_LIMITS.preparationMs);
    try {
      const { id } = await service.start();
      recording.id = id;
      if (recording.controller.signal.aborted || active.current !== recording) {
        await service.cancel(id);
        return;
      }
      const microphone = await recording.capture.start(id, recording.controller.signal);
      if (active.current === recording) {
        clearTimeout(recording.timer);
        setStream(microphone);
        setPhase("recording");
      }
    } catch (error) {
      if (!recording.controller.signal.aborted && active.current === recording) {
        cancel();
        if (error instanceof Error && error.message === "VOICE_MODEL_MISSING" && onSetup) onSetup();
        else showToast(voiceErrorText(t, error));
      }
    }
  };
  const stop = async () => {
    const recording = active.current;
    if (!recording?.id || recording.finishing || phase !== "recording") return;
    recording.finishing = true;
    setStream(undefined);
    setPhase("transcribing");
    try {
      await recording.capture.finish();
      if (active.current === recording) await service.finish(recording.id);
    } catch (error) {
      if (active.current === recording && !recording.controller.signal.aborted)
        showToast(voiceErrorText(t, error));
    } finally {
      if (active.current === recording) cancel();
    }
  };
  return { phase, stream, start, stop, cancel, pending, undo };
}
