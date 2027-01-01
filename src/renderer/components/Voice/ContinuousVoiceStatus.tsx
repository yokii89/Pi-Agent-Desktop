import { MicrophoneStage } from "@phosphor-icons/react";
import { useSyncExternalStore } from "react";
import type { ContinuousVoiceSnapshot } from "../../../shared/continuousVoice";
import { useT } from "../../hooks/useT";
import { computerService } from "../../services/computerService";
import { continuousVoiceService as service } from "../../services/continuousVoiceService";
import { sessionService } from "../../services/sessionService";
import { voiceErrorText } from "../../services/voiceService";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import { Button } from "../ui/Button";
import styles from "./ContinuousVoiceInput.module.css";
import { VoiceTranscriptItem } from "./VoiceTranscriptItem";

/** Composer-local presentation. Audio collection remains mounted in the application shell. */
export function SessionContinuousVoice() {
  const { activeSessionId, activeSessionFile, allSessions } = useSessionMeta();
  const { showToast, page } = useUiStore();
  const t = useT();
  const snapshot = useSyncExternalStore(service.subscribe, service.getSnapshot);
  if (page !== "session" || !activeSessionId) return null;
  const listening =
    snapshot.listening?.sessionId === activeSessionId ? snapshot.listening : undefined;
  const items = snapshot.items.filter((item) => item.sessionId === activeSessionId);
  const ended = snapshot.ended?.sessionId === activeSessionId ? snapshot.ended : undefined;
  if (!listening && !items.length && !ended) return null;
  const session = allSessions.find((item) => item.file === activeSessionFile);
  return (
    <ContinuousVoiceStatus
      key={activeSessionId}
      snapshot={{ ...snapshot, listening, items, ended }}
      sessionTitle={
        session?.sessionName ||
        session?.firstUserMessage?.slice(0, 60) ||
        t("voice.continuous.currentSession")
      }
      onStopTask={() => {
        void computerService.stop(activeSessionId).catch(() => {});
        sessionService.stop(activeSessionId);
      }}
      onError={(error) => showToast(voiceErrorText(t, error))}
    />
  );
}

/** Also mounted by the existing Chromium verification harness. */
export function ContinuousVoiceStatus({
  snapshot,
  sessionTitle,
  onStopTask,
  onError,
}: {
  snapshot: ContinuousVoiceSnapshot;
  sessionTitle?: string;
  onStopTask: () => void;
  onError: (error: unknown) => void;
}) {
  const t = useT();
  const listening = snapshot.listening;
  const pending = snapshot.items.filter((item) =>
    ["waiting", "sending", "draft"].includes(item.destination),
  );
  const completed = snapshot.items.filter((item) => !pending.includes(item));
  const hasPendingItems = pending.length > 0;
  if (!listening && !hasPendingItems) return null;
  return (
    <aside className={styles.status} aria-label={t("voice.continuous.title")} data-selectable-text>
      <div className={styles.heading}>
        <MicrophoneStage size={20} weight={listening?.phase === "speaking" ? "fill" : "regular"} />
        <strong role="status">
          {t(
            listening?.finishing
              ? "voice.capture.transcribing"
              : listening
                ? `voice.continuous.${listening.phase}`
                : "voice.continuous.title",
          )}
        </strong>
        {listening && (
          <Button
            aria-label={t("voice.continuous.stop")}
            onClick={() =>
              void (
                listening.finishing ? service.cancel(listening.id) : service.stop(listening.id)
              ).catch(onError)
            }
          >
            {t(listening.finishing ? "voice.capture.cancel" : "voice.continuous.stop")}
          </Button>
        )}
        {listening && listening.context !== "idle" && (
          <Button onClick={onStopTask}>{t("voice.continuous.stopTask")}</Button>
        )}
      </div>
      {sessionTitle && (
        <p className={styles.target} title={sessionTitle}>
          {t("voice.continuous.target", { title: sessionTitle })}
        </p>
      )}
      {listening && (
        <>
          {listening.transcript && <p className={styles.text}>{listening.transcript}</p>}
          <p className={styles.note} role="status">
            {t(`voice.continuous.context.${listening.context}`)}
          </p>
          {(listening.transcribing || listening.pending > 0) && (
            <p className={styles.note} role="status">
              {t("voice.continuous.work", {
                count: listening.pending,
                state: t(
                  listening.transcribing ? "voice.capture.transcribing" : "voice.continuous.ready",
                ),
              })}
            </p>
          )}
        </>
      )}
      {!listening && snapshot.ended && snapshot.ended.reason !== "stopped" && (
        <p className={styles.note} role="status">
          {voiceErrorText(t, snapshot.ended.reason)}
        </p>
      )}
      {hasPendingItems && (
        <>
          <strong className={styles.note} role="status">
            {t("voice.continuous.pending", { count: pending.length })}
          </strong>
          <ol className={styles.items}>
            {pending.map((item) => (
              <VoiceTranscriptItem key={item.id} item={item} onError={onError} />
            ))}
          </ol>
        </>
      )}
      {completed.length > 0 && (
        <details className={styles.history}>
          <summary>{t("voice.continuous.history", { count: completed.length })}</summary>
          <ol className={styles.items}>
            {completed.map((item) => (
              <VoiceTranscriptItem key={item.id} item={item} onError={onError} />
            ))}
          </ol>
        </details>
      )}
    </aside>
  );
}
