import { ArrowUUpLeft, Hourglass, Microphone, Stop, X } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useT } from "../../hooks/useT";
import { useVoiceRecording } from "../../hooks/useVoiceRecording";
import { type Gsap, loadGsap, prefersReducedMotion } from "../../utils/animation";
import { VOICE_PILL_MOTION } from "../../utils/motionTokens";
import styles from "./VoiceInputButton.module.css";
import { VoiceRecordingVisual } from "./VoiceRecordingVisual";

type CapturePhase = ReturnType<typeof useVoiceRecording>["phase"];

/** 输入栏与设置页共用的录音胶囊，转写结果仍交给所属草稿。 */
export function VoiceInputButton({
  onTranscript,
  disabled = false,
  labelled = false,
  onPhaseChange,
  onSetup,
  onUndoTranscript,
}: {
  onTranscript: (text: string, id?: string) => void;
  onUndoTranscript?: (id: string) => void;
  disabled?: boolean;
  labelled?: boolean;
  onPhaseChange?: (phase: CapturePhase) => void;
  onSetup?: () => void;
}) {
  const t = useT();
  const { phase, stream, start, stop, cancel, pending, undo } = useVoiceRecording(
    onTranscript,
    onSetup,
    onUndoTranscript,
  );
  useEffect(() => onPhaseChange?.(phase), [onPhaseChange, phase]);
  const buttonRef = useVoicePillMotion(phase);
  const label =
    phase === "transcribing" && pending > 0
      ? t("voice.capture.pending", { count: pending })
      : t(`voice.capture.${phase}`);
  const active = phase !== "idle";
  return (
    <div className={styles.control}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.button}
        data-phase={phase}
        data-recording={phase === "recording" || undefined}
        title={label}
        aria-label={label}
        aria-pressed={phase === "recording"}
        disabled={(disabled && !active) || phase === "preparing" || phase === "transcribing"}
        onClick={() => {
          void (phase === "recording" ? stop() : start());
        }}
      >
        <span
          className={styles.details}
          data-visible={labelled || phase === "recording" || phase === "transcribing"}
          aria-hidden="true"
        >
          {phase === "recording" ? (
            <VoiceRecordingVisual stream={stream} pending={pending} />
          ) : (
            <span>{label}</span>
          )}
        </span>
        <span className={styles.glyph} aria-hidden="true">
          <span className={styles.mic}>
            <Microphone size={20} weight="regular" />
          </span>
          <span className={styles.stop}>
            <Stop size={16} weight="fill" />
          </span>
          <span className={styles.busy}>
            <Hourglass size={20} weight="regular" />
          </span>
        </span>
      </button>
      <span className={styles.announcement} role="status">
        {active ? label : ""}
      </span>
      {active && phase !== "recording" && (
        <button
          type="button"
          className={styles.cancel}
          title={t("voice.capture.cancel")}
          aria-label={t("voice.capture.cancel")}
          onClick={cancel}
        >
          <X size={16} weight="regular" />
        </button>
      )}
      {!active && undo && (
        <button
          type="button"
          className={styles.cancel}
          title={t("voice.capture.undo")}
          aria-label={t("voice.capture.undo")}
          onClick={undo}
        >
          <ArrowUUpLeft size={16} weight="regular" />
        </button>
      )}
    </div>
  );
}

function useVoicePillMotion(phase: CapturePhase) {
  const ref = useRef<HTMLButtonElement>(null);
  const previous = useRef<{ width: number; mic: number; stop: number; busy: number }>(null);

  useLayoutEffect(() => {
    const button = ref.current;
    if (!button) return;
    const before = previous.current;
    const width = button.offsetWidth;
    const target = {
      mic: Number(phase === "idle"),
      stop: Number(phase === "recording"),
      busy: Number(phase === "preparing" || phase === "transcribing"),
    };
    previous.current = { width, ...target };
    let disposed = false;
    let tween: ReturnType<Gsap["fromTo"]> | undefined;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const clear = () => {
      for (const property of [
        "width",
        "--voice-mic",
        "--voice-stop",
        "--voice-busy",
        "--voice-detail",
      ])
        button.style.removeProperty(property);
    };
    const settle = () => {
      if (!prefersReducedMotion()) return;
      tween?.kill();
      clear();
    };

    if (before && !prefersReducedMotion()) {
      button.style.width = `${before.width}px`;
      void loadGsap()
        .then((gsap) => {
          if (disposed || prefersReducedMotion()) {
            if (!disposed) clear();
            return;
          }
          tween = gsap.fromTo(
            button,
            {
              width: before.width,
              "--voice-mic": before.mic,
              "--voice-stop": before.stop,
              "--voice-busy": before.busy,
              "--voice-detail": 0,
            },
            {
              width,
              "--voice-mic": target.mic,
              "--voice-stop": target.stop,
              "--voice-busy": target.busy,
              "--voice-detail": 1,
              duration: phase === "idle" ? VOICE_PILL_MOTION.close : VOICE_PILL_MOTION.open,
              ease: VOICE_PILL_MOTION.ease,
              onComplete: clear,
            },
          );
        })
        .catch(() => {
          if (!disposed) clear();
        });
    }
    media.addEventListener("change", settle);
    return () => {
      disposed = true;
      // React 可能已提交新内容；仅在补间仍持有宽度时读取中间帧。
      if (button.style.width) {
        previous.current = {
          width: button.getBoundingClientRect().width,
          mic: Number(button.style.getPropertyValue("--voice-mic") || target.mic),
          stop: Number(button.style.getPropertyValue("--voice-stop") || target.stop),
          busy: Number(button.style.getPropertyValue("--voice-busy") || target.busy),
        };
      }
      tween?.kill();
      clear();
      media.removeEventListener("change", settle);
    };
  }, [phase]);

  return ref;
}
