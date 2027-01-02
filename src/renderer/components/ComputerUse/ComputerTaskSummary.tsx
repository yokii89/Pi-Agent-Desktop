import { CheckCircle, Circle, WarningCircle } from "@phosphor-icons/react";
import type { ComputerTaskProgress } from "../../../shared/computer/tasks";
import { useT } from "../../hooks/useT";
import { computerCompletionReasonKey } from "../../services/computerService";
import styles from "./ComputerTaskCard.module.css";

/** The same checked facts are used in the live card and saved tool results. */
export function ComputerTaskSummary({
  progress,
  terminal = false,
  compact = false,
}: {
  progress?: ComputerTaskProgress;
  terminal?: boolean;
  compact?: boolean;
}) {
  const t = useT();
  const reason =
    progress?.verification && computerCompletionReasonKey(progress.verification.reason);
  if (!progress?.stages.length)
    return (
      <>
        {terminal && <p>{t("computer.task.noVerifiedResult")}</p>}
        {reason && <p>{t(reason)}</p>}
      </>
    );
  const count = t("computer.task.stageCount", {
    checked: progress.verifiedStages,
    total: progress.totalStages,
  });
  const outcomes = (
    <>
      <ul className={styles.stages}>
        {progress.stages.map((stage) => (
          <li key={stage.windowId}>
            {stage.status === "verified" ? (
              <CheckCircle size={16} />
            ) : stage.status === "unverified" ? (
              <WarningCircle size={16} />
            ) : (
              <Circle size={16} />
            )}
            <div>
              <span className={styles.stageTitle}>{stage.title}</span>
              <span className={styles.stageStatus}>{t(`computer.task.stage.${stage.status}`)}</span>
              <p>{stage.summary}</p>
            </div>
          </li>
        ))}
      </ul>
      {progress.totalStages > progress.stages.length && (
        <p className={styles.caption}>{t("computer.task.recentStages")}</p>
      )}
    </>
  );
  return (
    <div className={styles.results}>
      {compact ? (
        <details className={styles.details}>
          <summary>{count}</summary>
          {outcomes}
        </details>
      ) : (
        <>
          <p className={styles.caption}>{count}</p>
          {outcomes}
        </>
      )}
      {terminal && progress.verification?.reason !== "conditions_met" && (
        <p>{t("computer.task.partialHint")}</p>
      )}
      {reason && <p>{t(reason)}</p>}
    </div>
  );
}
