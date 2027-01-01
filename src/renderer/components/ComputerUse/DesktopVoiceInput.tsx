import { Microphone, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import type { DesktopVoiceSnapshot } from "../../../shared/voice";
import { useT } from "../../hooks/useT";
import { DesktopVoiceCapture } from "../../services/desktopVoiceCapture";
import { voiceErrorText, voiceService } from "../../services/voiceService";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import styles from "./DesktopVoiceInput.module.css";

/** Persistent collector and delivery bridge, mounted above navigable pages and composers. */
export function DesktopVoiceInput() {
  const t = useT();
  const { bindVoiceDraft } = useSessionMeta();
  const { showToast } = useUiStore();
  const [snapshot, setSnapshot] = useState<DesktopVoiceSnapshot | null>(null);
  const deliveredRef = useRef(new Set<string>());
  useEffect(() => {
    let live = true;
    let revision = -1;
    let notice: string | undefined;
    const delivered = deliveredRef.current;
    const capture = new DesktopVoiceCapture((error) => showToast(voiceErrorText(t, error)));
    const receive = (next: DesktopVoiceSnapshot) => {
      if (!live || next.revision <= revision) return;
      revision = next.revision;
      setSnapshot(next);
      if (next.clip) bindVoiceDraft(next.clip.sessionId);
      capture.receive(next);
      for (const draft of next.drafts) {
        if (!delivered.has(draft.id)) {
          delivered.add(draft.id);
          bindVoiceDraft(draft.sessionId).enqueue({ kind: "text", text: draft.text });
          showToast(t(draft.interrupted ? "voice.desktop.interrupted" : "voice.desktop.draft"));
        }
        void voiceService.desktopAcknowledge(draft.id).catch(() => {});
      }
      if (next.notice && next.notice.id !== notice) {
        notice = next.notice.id;
        showToast(
          next.notice.code === "empty" ? t("voice.empty") : voiceErrorText(t, next.notice.code),
        );
      }
    };
    const unsubscribe = voiceService.onDesktopChanged(receive);
    void voiceService
      .desktopReady()
      .then(receive)
      .catch(() => {});
    const cancel = () => capture.dispose();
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
      capture.dispose();
      window.removeEventListener("pagehide", cancel);
      window.removeEventListener("keydown", onEscape, true);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [bindVoiceDraft, showToast, t]);
  const clip = snapshot?.clip;
  if (!snapshot || (!clip && !["ready", "conflict", "unavailable"].includes(snapshot.availability)))
    return null;
  return (
    <aside className={styles.status} aria-live="polite" data-selectable-text>
      <Microphone size={20} weight={clip?.phase === "recording" ? "fill" : "regular"} />
      <div className={styles.content}>
        <span>
          {clip
            ? t(`voice.desktop.${clip.phase}`)
            : t(`voice.desktop.${snapshot.availability}`, {
                shortcut: snapshot.shortcut.replaceAll("Control", "Ctrl"),
              })}
        </span>
        {clip && <span className={styles.target}>{clip.title}</span>}
        {clip?.transcript && <p className={styles.transcript}>{clip.transcript}</p>}
      </div>
      {clip && (
        <button
          type="button"
          className={styles.cancel}
          aria-label={t("voice.capture.cancel")}
          title={t("voice.capture.cancel")}
          onClick={() => void voiceService.desktopCancel(clip.id).catch(() => {})}
        >
          <X size={20} weight="regular" />
        </button>
      )}
    </aside>
  );
}
