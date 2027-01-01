import { MicrophoneStage, Stop } from "@phosphor-icons/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "../../hooks/useT";
import { continuousVoiceService as service } from "../../services/continuousVoiceService";
import { runtimeService } from "../../services/contributionService";
import { voiceErrorText } from "../../services/voiceService";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import { VoiceInputButton } from "../SessionArea/VoiceInputButton";
import { Button } from "../ui/Button";
import { Popover } from "../ui/Popover";
import styles from "./ContinuousVoiceInput.module.css";

/** Composer surface only. Persistent capture, segmentation and delivery belong to the app collector. */
export function SessionVoiceControls({
  onTranscript,
  disabled,
}: {
  onTranscript: (text: string) => void;
  disabled: boolean;
}) {
  const t = useT();
  const { ensureSession, readNavigationRevision, isSessionInputTarget } = useSessionMeta();
  const { showToast } = useUiStore();
  const snapshot = useSyncExternalStore(service.subscribe, service.getSnapshot);
  const [starting, setStarting] = useState(false);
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
    setStarting(true);
    try {
      const id = await ensureSession("manual");
      // ensureSession may bind its own newly started Runtime once. Later navigation cancels consent.
      const valid = () =>
        !!id &&
        isSessionInputTarget(id) &&
        readNavigationRevision() <= revision + 1 &&
        !document.hidden;
      if (!valid() || !id) return;
      await runtimeService.noteViewing({ sessionId: id, sessionPage: true });
      if (!valid()) return;
      await service.start(id);
      close();
    } catch (error) {
      if (mounted.current) showToast(voiceErrorText(t, error));
    } finally {
      if (mounted.current) setStarting(false);
    }
  };
  return (
    <div className={styles.controls}>
      <VoiceInputButton
        onTranscript={onTranscript}
        disabled={disabled || !!snapshot.listening || starting}
      />
      <Popover
        direction="top"
        align="right"
        panelClassName={styles.consent}
        trigger={({ onClick }) => (
          <button
            type="button"
            className={styles.icon}
            disabled={disabled || starting}
            aria-label={t(snapshot.listening ? "voice.continuous.stop" : "voice.continuous.title")}
            title={t(snapshot.listening ? "voice.continuous.stop" : "voice.continuous.title")}
            aria-pressed={!!snapshot.listening}
            onClick={() => {
              if (snapshot.listening) void service.stop(snapshot.listening.id).catch(() => {});
              else onClick();
            }}
          >
            {snapshot.listening ? (
              <Stop size={20} weight="fill" />
            ) : (
              <MicrophoneStage size={20} weight="regular" />
            )}
          </button>
        )}
      >
        {(close) => (
          <div data-selectable-text>
            <strong>{t("voice.continuous.title")}</strong>
            <p>{t("voice.continuous.consent")}</p>
            <p>{t("voice.continuous.sharing")}</p>
            <Button variant="primary" disabled={starting} onClick={() => void start(close)}>
              {t(starting ? "voice.continuous.preparing" : "voice.continuous.start")}
            </Button>
          </div>
        )}
      </Popover>
    </div>
  );
}
