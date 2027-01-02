import { useEffect, useRef, useState } from "react";
import type { ComputerConsentSnapshot } from "../../../shared/computer/access";
import { useT } from "../../hooks/useT";
import { computerService } from "../../services/computerService";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import styles from "./ComputerControlPanel.module.css";

/** First-use consent is application-wide, including requests from an already-running tool. */
export function ComputerConsentDialog() {
  const t = useT();
  const [snapshot, setSnapshot] = useState<ComputerConsentSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef(snapshot);
  latest.current = snapshot;
  useEffect(() => {
    let live = true;
    let pushed = false;
    const unsubscribe = computerService.onConsentChanged((value) => {
      pushed = true;
      if (live) {
        setSnapshot(value);
        setBusy(false);
        setFailed(false);
      }
    });
    void computerService
      .consentSnapshot()
      .then((value) => {
        if (live && !pushed) setSnapshot(value);
      })
      .catch(() => {});
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);
  async function decide(accept: boolean) {
    const requestId = latest.current?.requestId;
    if (!requestId || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await computerService.decideConsent({ requestId, accept });
    } catch {
      if (latest.current?.requestId === requestId) setFailed(true);
    } finally {
      if (latest.current?.requestId === requestId) setBusy(false);
    }
  }
  return (
    <Modal
      open={!!snapshot?.requestId}
      onClose={() => {
        if (!busy) void decide(false);
      }}
      ariaLabel={t("computer.consent.title")}
      panelClassName={styles.panel}
    >
      <div className={styles.heading}>
        <h2>{t("computer.consent.title")}</h2>
      </div>
      <div className={styles.body} data-selectable-text>
        <p>{t("computer.consent.body")}</p>
        {failed && <p role="alert">{t("computer.consent.failed")}</p>}
      </div>
      <div className={styles.actions}>
        <Button disabled={busy} onClick={() => void decide(false)}>
          {t("computer.consent.decline")}
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void decide(true)}>
          {t("computer.consent.accept")}
        </Button>
      </div>
    </Modal>
  );
}
