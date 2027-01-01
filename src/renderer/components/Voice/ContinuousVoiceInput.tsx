import { MicrophoneStage, Stop, X } from "@phosphor-icons/react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ContinuousVoiceSnapshot } from "../../../shared/continuousVoice";
import { useT } from "../../hooks/useT";
import { computerService } from "../../services/computerService";
import { ContinuousVoiceCapture } from "../../services/continuousVoiceCapture";
import { continuousVoiceService as service } from "../../services/continuousVoiceService";
import { sessionService } from "../../services/sessionService";
import { voiceErrorText } from "../../services/voiceService";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import { Button } from "../ui/Button";
import styles from "./ContinuousVoiceInput.module.css";

/** App-owned collector and inbox. Unmounting a composer never transfers input to another session. */
export function ContinuousVoiceInput() {
  const t = useT();
  const { bindVoiceDraft, activeSessionId } = useSessionMeta();
  const { showToast, page } = useUiStore();
  const snapshot = useSyncExternalStore(service.subscribe, service.getSnapshot);
  const listeningId = snapshot.listening?.id;
  const listeningSessionId = snapshot.listening?.sessionId;
  const saved = useRef(new Set<string>());
  useEffect(() => {
    let live = true;
    const capture = new ContinuousVoiceCapture((error) => showToast(voiceErrorText(t, error)));
    const receive = (next: ContinuousVoiceSnapshot) => {
      if (!live || next.revision <= service.getSnapshot().revision) return;
      service.receive(next);
      capture.receive(next);
      if (next.listening) bindVoiceDraft(next.listening.sessionId);
      const present = new Set(next.items.map((item) => item.id));
      for (const id of saved.current) if (!present.has(id)) saved.current.delete(id);
      for (const item of next.items) {
        if (item.destination !== "draft") continue;
        if (!saved.current.has(item.id)) {
          saved.current.add(item.id);
          bindVoiceDraft(item.sessionId).enqueue({ kind: "text", text: item.text });
        }
        void service.action(item.id, "acknowledge").catch(() => {});
      }
    };
    const unsubscribe = service.onChanged(receive);
    void service
      .snapshot()
      .then(receive)
      .catch(() => {});
    const cancel = () => {
      capture.dispose();
      const listening = service.getSnapshot().listening;
      if (listening) void service.stop(listening.id).catch(() => {});
    };
    const hidden = () => {
      if (document.hidden) cancel();
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    window.addEventListener("pagehide", cancel);
    window.addEventListener("keydown", onEscape, true);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      live = false;
      unsubscribe();
      cancel();
      window.removeEventListener("pagehide", cancel);
      window.removeEventListener("keydown", onEscape, true);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [bindVoiceDraft, showToast, t]);
  useEffect(() => {
    if (listeningId && (page !== "session" || activeSessionId !== listeningSessionId))
      void service.stop(listeningId).catch(() => {});
  }, [page, activeSessionId, listeningId, listeningSessionId]);
  if (page !== "session") return null;
  const listening = snapshot.listening;
  const items = snapshot.items.filter((item) => item.sessionId === activeSessionId);
  const ended = snapshot.ended?.sessionId === activeSessionId ? snapshot.ended : undefined;
  if (!listening && !items.length && !ended) return null;
  return (
    <ContinuousVoiceStatus
      snapshot={{ ...snapshot, items, ended }}
      onStopAll={() => {
        if (!listening) return;
        void service.stop(listening.id).catch(() => {});
        void computerService.stop(listening.sessionId).catch(() => {});
        sessionService.stop(listening.sessionId);
      }}
      onError={(error) => showToast(voiceErrorText(t, error))}
    />
  );
}

/** Presentational surface also mounted by the existing Chromium verification harness. */
export function ContinuousVoiceStatus({
  snapshot,
  onStopAll,
  onError,
}: {
  snapshot: ContinuousVoiceSnapshot;
  onStopAll: () => void;
  onError: (error: unknown) => void;
}) {
  const t = useT();
  const listening = snapshot.listening;
  const run = (promise: Promise<unknown>) => {
    void promise.catch(onError);
  };
  return (
    <aside className={styles.status} aria-label={t("voice.continuous.title")} data-selectable-text>
      <div className={styles.heading} role="status" aria-live="polite">
        <MicrophoneStage size={20} weight={listening?.phase === "speaking" ? "fill" : "regular"} />
        <strong>
          {t(listening ? `voice.continuous.${listening.phase}` : "voice.continuous.paused")}
        </strong>
        {listening && (
          <button
            type="button"
            className={styles.icon}
            title={t("voice.continuous.stop")}
            aria-label={t("voice.continuous.stop")}
            onClick={() => run(service.stop(listening.id))}
          >
            <Stop size={20} weight="fill" />
          </button>
        )}
      </div>
      {listening && (
        <>
          <p className={styles.note}>{t(`voice.continuous.context.${listening.context}`)}</p>
          <p className={styles.note} role="status">
            {t("voice.continuous.work", {
              count: listening.pending,
              state: t(
                listening.transcribing ? "voice.capture.transcribing" : "voice.continuous.ready",
              ),
            })}
          </p>
          <Button onClick={onStopAll}>{t("voice.continuous.stopAll")}</Button>
        </>
      )}
      {!listening && snapshot.ended && (
        <p className={styles.note} role="status">
          {snapshot.ended.reason === "stopped"
            ? t("voice.continuous.stopped")
            : voiceErrorText(t, snapshot.ended.reason)}
        </p>
      )}
      {snapshot.items.length > 0 && (
        <ol className={styles.items}>
          {snapshot.items.map((item) => (
            <li key={item.id} className={styles.item}>
              <p className={styles.text}>{item.text}</p>
              <span className={styles.note}>
                {t(`voice.continuous.destination.${item.destination}`)}
              </span>
              {item.error && <span className={styles.note}>{voiceErrorText(t, item.error)}</span>}
              <div className={styles.actions}>
                {item.destination === "waiting" && (
                  <>
                    <Button onClick={() => run(service.action(item.id, "save"))}>
                      {t("voice.continuous.save")}
                    </Button>
                    <Button
                      disabled={!item.canInterrupt}
                      onClick={() => run(service.action(item.id, "interrupt"))}
                    >
                      {t("voice.continuous.interrupt")}
                    </Button>
                  </>
                )}
                <button
                  type="button"
                  className={styles.icon}
                  disabled={item.destination === "sending"}
                  title={t("voice.continuous.discard")}
                  aria-label={t("voice.continuous.discard")}
                  onClick={() => run(service.action(item.id, "discard"))}
                >
                  <X size={16} weight="regular" />
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
