import { useRef, useState, useSyncExternalStore } from "react";
import { useT } from "../../hooks/useT";
import {
  computerErrorKey,
  computerService,
  computerTaskLive,
} from "../../services/computerService";
import { computerTaskState } from "../../services/computerTaskState";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import { Button } from "../ui/Button";
import { ComputerTaskCard } from "./ComputerTaskCard";
import styles from "./ComputerTaskCard.module.css";

/** The original conversation owns editing and all later local submissions. */
export function ComputerSessionTask() {
  const t = useT();
  const { activeSessionId, bindVoiceDraft } = useSessionMeta();
  const { showToast } = useUiStore();
  const tasks = useSyncExternalStore(computerTaskState.subscribe, computerTaskState.getSnapshot);
  const task = activeSessionId ? tasks.recent.get(activeSessionId) : undefined;
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const activeRef = useRef(activeSessionId);
  activeRef.current = activeSessionId;
  if (!task) return null;
  const current = task;
  async function adjust() {
    if (busy) return;
    setBusy(true);
    try {
      if (current.state !== "paused") await computerService.pause(current);
      const task = computerTaskState.getSnapshot().active;
      if (
        task?.id !== current.id ||
        task.state !== "paused" ||
        activeRef.current !== current.sessionId
      )
        return;
      if (editing !== current.id) setText("");
      setEditing(current.id);
    } catch (error) {
      showToast(t(computerErrorKey(error)));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const task = computerTaskState.getSnapshot().active;
      if (
        editing !== current.id ||
        task?.id !== current.id ||
        task.sessionId !== current.sessionId ||
        task.state !== "paused" ||
        activeRef.current !== current.sessionId
      )
        throw new Error("COMPUTER_AUTHORITY");
      // Explicit user action ends the old run; the editable draft is never auto-submitted.
      await computerService.endForAdjustment(current);
      const draft = bindVoiceDraft(current.sessionId);
      draft.enqueue({
        kind: "text",
        text: [
          current.goal ? `${t("computer.task.originalGoal")}\n${current.goal}` : "",
          t("computer.task.continuePrompt"),
          text.trim(),
        ]
          .filter(Boolean)
          .join("\n\n"),
      });
      draft.enqueue({ kind: "focus", text: "" });
      setEditing(null);
      setText("");
      showToast(t("computer.task.adjustDraft"));
    } catch (error) {
      showToast(t(computerErrorKey(error)));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.session}>
      <ComputerTaskCard
        key={current.id}
        snapshot={current}
        compact
        onSupplement={computerTaskLive(current) ? () => void adjust() : undefined}
      />
      {editing === current.id && current.state === "paused" && (
        <div className={styles.card} data-selectable-text>
          <label htmlFor={`computer-adjust-${current.id}`}>{t("computer.task.supplement")}</label>
          <p>{t("computer.task.adjustHint")}</p>
          <textarea
            id={`computer-adjust-${current.id}`}
            value={text}
            maxLength={4000}
            rows={3}
            onChange={(event) => setText(event.target.value)}
          />
          <div className={styles.actions}>
            <Button onClick={() => setEditing(null)}>{t("common.cancel")}</Button>
            <Button variant="primary" disabled={busy || !text.trim()} onClick={() => void save()}>
              {t("computer.task.adjustSave")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
