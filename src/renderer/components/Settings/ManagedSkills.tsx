import { useCallback, useEffect, useState } from "react";
import {
  type SkillOperation,
  type SkillsRequest,
  type SkillsSnapshot,
  skillOperations,
} from "../../../shared/nativeServices";
import { useT } from "../../hooks/useT";
import { extensionService } from "../../services/extensionService";
import { Button } from "../ui/Button";
import styles from "./NativeFeaturesPanel.module.css";

export function ManagedSkills() {
  const t = useT();
  const [state, setState] = useState<SkillsSnapshot>();
  const [preview, setPreview] = useState<{ name: string; operation: SkillOperation }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const send = useCallback(async (req: SkillsRequest) => {
    setBusy(true);
    setError(false);
    setSaved(false);
    try {
      const next = await extensionService.skills(req);
      setState(next);
      setPreview(req.action === "preview" ? req : undefined);
      setSaved(req.action === "apply");
    } catch {
      setError(true);
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void send({ action: "list" });
  }, [send]);
  return (
    <div className={styles.service}>
      {state?.skills.map(({ name, installed }) => (
        <div className={styles.actions} key={name}>
          <strong>{name}</strong>
          {skillOperations
            .filter((op) => (op === "install") !== installed)
            .map((operation) => (
              <Button
                key={operation}
                disabled={busy}
                onClick={() => void send({ action: "preview", operation, name })}
              >
                {t(`native.skills.${operation}`)}
              </Button>
            ))}
        </div>
      ))}
      {preview && state?.plan && (
        <div className={styles.service}>
          <p>
            {t(`native.skills.${preview.operation}`)} · {state.plan.target} ·{" "}
            {t("native.skills.files", { count: state.plan.files })}
          </p>
          {state.plan.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          <div className={styles.actions}>
            <Button disabled={busy} onClick={() => setPreview(undefined)}>
              {t("common.cancel")}
            </Button>
            {state.plan.canApply && (
              <Button
                variant={preview.operation === "uninstall" ? "danger" : "primary"}
                disabled={busy}
                onClick={() =>
                  void send({ ...preview, action: "apply", revision: state.plan?.revision })
                }
              >
                {t("common.confirm")}
              </Button>
            )}
          </div>
        </div>
      )}
      {state?.diagnostics.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {saved && <p role="status">{t("native.skills.saved")}</p>}
      {error && (
        <p className={styles.error} role="alert">
          {t("native.serviceError")}
        </p>
      )}
      <div>
        <Button disabled={busy} onClick={() => void send({ action: "list" })}>
          {t("native.skills.doctor")}
        </Button>
      </div>
    </div>
  );
}
