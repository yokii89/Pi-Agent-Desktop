import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ContinuousVoiceSnapshot } from "../../../shared/continuousVoice";
import { useT } from "../../hooks/useT";
import { ContinuousVoiceCapture } from "../../services/continuousVoiceCapture";
import { continuousVoiceService as service } from "../../services/continuousVoiceService";
import { voiceErrorText } from "../../services/voiceService";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";

export { ContinuousVoiceStatus } from "./ContinuousVoiceStatus";

/** App-owned collector and inbox. Unmounting a composer never transfers input to another session. */
export function ContinuousVoiceInput() {
  const t = useT();
  const { bindVoiceDraft, activeSessionId } = useSessionMeta();
  const { showToast, page } = useUiStore();
  const snapshot = useSyncExternalStore(service.subscribe, service.getSnapshot);
  const listeningId = snapshot.listening?.id;
  const listeningSessionId = snapshot.listening?.sessionId;
  const saved = useRef(new Set<string>());
  const lastEnded = useRef<ContinuousVoiceSnapshot["ended"]>(undefined);
  useEffect(() => {
    let live = true;
    const capture = new ContinuousVoiceCapture((error) => showToast(voiceErrorText(t, error)));
    const receive = (next: ContinuousVoiceSnapshot) => {
      if (!live || next.revision <= service.getSnapshot().revision) return;
      service.receive(next);
      capture.receive(next);
      const ended = next.ended;
      if (
        ended &&
        ended.reason !== "stopped" &&
        (ended.sessionId !== lastEnded.current?.sessionId ||
          ended.reason !== lastEnded.current?.reason)
      )
        showToast(voiceErrorText(t, ended.reason));
      lastEnded.current = ended;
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
      if (listening) void service.cancel(listening.id).catch(() => {});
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
      void service.cancel(listeningId).catch(() => {});
  }, [page, activeSessionId, listeningId, listeningSessionId]);
  return null;
}
