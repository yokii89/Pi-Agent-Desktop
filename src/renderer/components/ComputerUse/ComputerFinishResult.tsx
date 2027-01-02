import type { ComputerFinishPresentation } from "../../../shared/computer/taskResult";
import { useT } from "../../hooks/useT";
import styles from "./ComputerTaskCard.module.css";
import { ComputerTaskSummary } from "./ComputerTaskSummary";

/** Saved outcome uses the same checked stages as the live task, inside the existing tool row. */
export function ComputerFinishResult({ result }: { result: ComputerFinishPresentation }) {
  const t = useT();
  return (
    <div className={styles.results} data-computer-result={result.status} data-selectable-text>
      <strong>
        {t(
          result.status === "verified"
            ? "computer.task.completed"
            : result.status === "checkpoint"
              ? "computer.task.checkpoint"
              : "computer.task.unverified",
        )}
      </strong>
      {result.goal && <p className={styles.goal}>{result.goal}</p>}
      {result.progress ? (
        <ComputerTaskSummary progress={result.progress} terminal={result.status !== "checkpoint"} />
      ) : (
        <p>{t("computer.task.legacyResult")}</p>
      )}
    </div>
  );
}
