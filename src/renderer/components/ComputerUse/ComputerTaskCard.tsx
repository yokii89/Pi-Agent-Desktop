import { Desktop, Pause, Play, Stop } from "@phosphor-icons/react";
import { useState } from "react";
import type { ComputerTaskSnapshot } from "../../../shared/computer/tasks";
import { useT } from "../../hooks/useT";
import {
  computerErrorKey,
  computerPauseReasonKey,
  computerService,
  computerTaskLive,
  computerTaskStatusKey,
} from "../../services/computerService";
import { Button } from "../ui/Button";
import styles from "./ComputerTaskCard.module.css";
import { ComputerTaskSummary } from "./ComputerTaskSummary";

export function ComputerTaskCard({
  snapshot,
  onReturn,
  onSupplement,
  compact = false,
  variant = "default",
}: {
  snapshot: ComputerTaskSnapshot;
  onReturn?: () => void;
  onSupplement?: () => void;
  compact?: boolean;
  variant?: "default" | "panel";
}) {
  const t = useT();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const live = computerTaskLive(snapshot);
  const panel = variant === "panel";
  async function control(action: "pause" | "resume") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (action === "pause") await computerService.pause(snapshot);
      else await computerService.resume(snapshot.sessionId, snapshot.id);
    } catch (error) {
      setError(t(computerErrorKey(error)));
    } finally {
      setBusy(false);
    }
  }
  const actions = (onReturn || live) && (
    <div className={styles.actions}>
      {onReturn && <Button onClick={onReturn}>{t("computer.task.return")}</Button>}
      {live && (
        <>
          <Button
            disabled={busy}
            variant={snapshot.state === "paused" ? "primary" : "default"}
            onClick={() => void control(snapshot.state === "paused" ? "resume" : "pause")}
          >
            {panel &&
              (snapshot.state === "paused" ? (
                <Play size={16} aria-hidden="true" />
              ) : (
                <Pause size={16} aria-hidden="true" />
              ))}
            {t(snapshot.state === "paused" ? "computer.resume" : "computer.task.pause")}
          </Button>
          {onSupplement && <Button onClick={onSupplement}>{t("computer.task.supplement")}</Button>}
          <Button
            variant="danger"
            className={panel ? styles.stop : undefined}
            onClick={() => {
              setError("");
              void computerService
                .stop(snapshot.sessionId, snapshot.id)
                .catch((error) => setError(t(computerErrorKey(error))));
            }}
          >
            {panel && <Stop size={16} aria-hidden="true" />}
            {t("computer.stop")}
          </Button>
        </>
      )}
    </div>
  );
  return (
    <aside
      className={[styles.card, compact ? styles.compact : "", panel ? styles.panel : ""].join(" ")}
      data-computer-task={snapshot.id}
      data-state={snapshot.state}
      data-selectable-text
    >
      <div className={styles.heading}>
        {panel ? (
          <span className={styles.eyebrow}>
            {t(live ? "computer.task.current" : "computer.task.latest")}
          </span>
        ) : (
          <Desktop size={16} />
        )}
        <strong role="status" className={panel ? styles.state : undefined}>
          {t(computerTaskStatusKey(snapshot))}
        </strong>
        {!panel && (
          <span className={styles.target} title={snapshot.title}>
            {snapshot.title}
          </span>
        )}
      </div>
      {snapshot.goal && <p className={styles.goal}>{snapshot.goal}</p>}
      {panel && (
        <div className={styles.window}>
          <Desktop size={16} aria-hidden="true" />
          <span>{t("computer.target")}</span>
          <strong className={styles.target} title={snapshot.title}>
            {snapshot.title}
          </strong>
        </div>
      )}
      {panel && actions}
      {onReturn && <p>{t("computer.task.otherSession")}</p>}
      {snapshot.state === "paused" ? (
        <>
          <p>{t(computerPauseReasonKey(snapshot.reason))}</p>
          <p className={styles.caption}>{t("computer.task.resumeHint")}</p>
        </>
      ) : snapshot.state === "armed" ? (
        <p>{t("computer.armed")}</p>
      ) : (
        live && (
          <p className={styles.caption}>
            {snapshot.progress?.description ||
              t(
                snapshot.permission === "read"
                  ? "computer.task.readHint"
                  : "computer.task.controlHint",
              )}
          </p>
        )
      )}
      <ComputerTaskSummary progress={snapshot.progress} terminal={!live} compact={compact} />
      {error && <p role="alert">{error}</p>}
      {!panel && actions}
      {!compact && snapshot.steps.length > 0 && (
        <details className={styles.details}>
          <summary>
            {t("computer.task.steps", { count: snapshot.totalSteps ?? snapshot.steps.length })}
          </summary>
          <ol>
            {snapshot.steps.map((step) => (
              <li key={step.id}>{step.description}</li>
            ))}
          </ol>
        </details>
      )}
    </aside>
  );
}
