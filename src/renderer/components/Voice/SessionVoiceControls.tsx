import { MicrophoneStage, Stop } from "@phosphor-icons/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "../../hooks/useT";
import { continuousVoiceService as service } from "../../services/continuousVoiceService";
import { runtimeService } from "../../services/contributionService";
import { voiceErrorText } from "../../services/voiceService";
import { voiceSetupService } from "../../services/voiceSetupService";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import { VoiceInputButton } from "../SessionArea/VoiceInputButton";
import { Button } from "../ui/Button";
import { GlideChevron } from "../ui/GlideChevron";
import { Popover } from "../ui/Popover";
import styles from "./ContinuousVoiceInput.module.css";

/** Default dictation plus an explicit continuous-input choice; collection is app-owned. */
export function SessionVoiceControls({
  onTranscript,
  disabled,
  onPhaseChange,
  onUndoTranscript,
}: {
  onTranscript: (text: string, id?: string) => void;
  onUndoTranscript?: (id: string) => void;
  disabled: boolean;
  onPhaseChange?: (phase: "idle" | "preparing" | "recording" | "transcribing") => void;
}) {
  const t = useT();
  const { ensureSession, readNavigationRevision, isSessionInputTarget } = useSessionMeta();
  const { showToast } = useUiStore();
  const snapshot = useSyncExternalStore(service.subscribe, service.getSnapshot);
  const [starting, setStarting] = useState(false);
  const [manualPhase, setManualPhase] = useState<
    "idle" | "preparing" | "recording" | "transcribing"
  >("idle");
  useEffect(() => onPhaseChange?.(manualPhase), [onPhaseChange, manualPhase]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const start = async (close: () => void) => {
    if (starting) return;
    const revision = readNavigationRevision();
    let id: string | null = null;
    // Starting the first Runtime remounts the composer; navigation guards still own consent.
    const valid = () =>
      !!id &&
      isSessionInputTarget(id) &&
      readNavigationRevision() <= revision + 1 &&
      !document.hidden;
    setStarting(true);
    try {
      id = await ensureSession("manual");
      if (!valid() || !id) return;
      await runtimeService.noteViewing({ sessionId: id, sessionPage: true });
      if (!valid()) return;
      await service.start(id);
      close();
    } catch (error) {
      if (error instanceof Error && error.message === "VOICE_CANCELLED") return;
      if (id ? !valid() : !mounted.current) return;
      if (error instanceof Error && error.message === "VOICE_MODEL_MISSING") {
        close();
        voiceSetupService.open();
      } else showToast(voiceErrorText(t, error));
    } finally {
      if (mounted.current) setStarting(false);
    }
  };
  const listening = snapshot.listening;
  return (
    <div className={styles.controls}>
      {listening ? (
        <button
          type="button"
          className={styles.listeningButton}
          aria-label={t("voice.continuous.stop")}
          title={t("voice.continuous.stop")}
          aria-pressed
          disabled={listening.finishing}
          onClick={() =>
            void service.stop(listening.id).catch((error) => showToast(voiceErrorText(t, error)))
          }
        >
          <Stop size={16} weight="fill" />
          {t(listening.finishing ? "voice.capture.transcribing" : "voice.continuous.stop")}
        </button>
      ) : (
        <VoiceInputButton
          onTranscript={onTranscript}
          onUndoTranscript={onUndoTranscript}
          onPhaseChange={setManualPhase}
          onSetup={voiceSetupService.open}
          disabled={disabled || starting}
        />
      )}
      <Popover
        direction="top"
        align="right"
        panelClassName={styles.consent}
        trigger={({ onClick, open }) => (
          <button
            type="button"
            className={styles.icon}
            disabled={disabled || starting || !!listening || manualPhase !== "idle"}
            aria-label={t("voice.mode.title")}
            title={t("voice.mode.title")}
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={onClick}
          >
            <GlideChevron size={12} />
          </button>
        )}
      >
        {(close) => (
          <div className={styles.modeChoices} data-selectable-text>
            <strong>{t("voice.mode.dictation")}</strong>
            <p className={styles.note}>{t("voice.mode.dictation.description")}</p>
            <strong className={styles.heading}>
              <MicrophoneStage size={20} weight="regular" />
              {t("voice.continuous.title")}
            </strong>
            <p className={styles.note}>{t("voice.continuous.consent")}</p>
            <p className={styles.note}>{t("voice.continuous.sharing")}</p>
            <Button variant="primary" disabled={starting} onClick={() => void start(close)}>
              {t(starting ? "voice.continuous.preparing" : "voice.continuous.start")}
            </Button>
          </div>
        )}
      </Popover>
    </div>
  );
}
