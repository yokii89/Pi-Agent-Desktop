import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ComputerTechnique } from "../../../shared/computer/tasks";
import { useT } from "../../hooks/useT";
import { computerService } from "../../services/computerService";
import { Button } from "../ui/Button";
import { Select } from "../ui/Select";
import styles from "./NativeFeaturesPanel.module.css";

/** Keep pre-task interaction preferences available independently of live task controls. */
export function ComputerTechniqueSetting() {
  const t = useT();
  const id = useId();
  const [technique, setTechnique] = useState<ComputerTechnique>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const load = useCallback(async () => {
    const current = ++request.current;
    setPending(true);
    setFailed(false);
    try {
      const value = await computerService.technique();
      if (current === request.current) setTechnique(value);
    } catch {
      if (current === request.current) setFailed(true);
    } finally {
      if (current === request.current) setPending(false);
    }
  }, []);
  useEffect(() => {
    void load();
    return () => {
      request.current++;
    };
  }, [load]);

  async function change(value: ComputerTechnique) {
    if (pending || value === technique) return;
    const current = ++request.current;
    setPending(true);
    setFailed(false);
    try {
      const saved = await computerService.technique(value);
      if (current === request.current) setTechnique(saved);
    } catch {
      if (current === request.current) setFailed(true);
    } finally {
      if (current === request.current) setPending(false);
    }
  }

  return (
    <div className={styles.service}>
      {technique ? (
        <>
          <div className={styles.actions}>
            <label htmlFor={id}>{t("computer.technique")}</label>
            <Select
              id={id}
              value={technique}
              onChange={(value) => void change(value as ComputerTechnique)}
              options={[
                { value: "foreground", label: t("computer.windowSharing") },
                { value: "background", label: t("computer.controlsSharing") },
              ]}
              disabled={pending}
              ariaLabel={t("computer.technique")}
            />
          </div>
          <p>
            {t(
              technique === "foreground"
                ? "computer.task.foregroundHint"
                : "computer.task.backgroundHint",
            )}
          </p>
          <p>{t("computer.techniqueChangeHint")}</p>
        </>
      ) : (
        pending && <p role="status">{t("common.loading")}</p>
      )}
      {failed && (
        <div className={styles.line}>
          <p className={styles.error} role="alert">
            {t("native.failed")}
          </p>
          <Button disabled={pending} onClick={() => void load()}>
            {t("common.retry")}
          </Button>
        </div>
      )}
    </div>
  );
}
