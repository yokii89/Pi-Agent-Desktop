import { useEffect, useState } from "react";
import type { ComputerTaskSnapshot } from "../../../shared/computer/tasks";
import { useT } from "../../hooks/useT";
import { computerService } from "../../services/computerService";
import { ConfirmDialog } from "../ui/ConfirmDialog";

/** Confirmation is issued and settled by the host, including stop, expiry and session changes. */
export function ComputerActionConfirmation({
  snapshot,
}: {
  snapshot: ComputerTaskSnapshot | null;
}) {
  const t = useT();
  const pending = snapshot?.confirmation;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!pending?.id) return;
    setBusy(false);
    setError(false);
  }, [pending?.id]);
  async function respond(approve: boolean) {
    if (!snapshot || !pending || busy) return;
    setBusy(true);
    try {
      await computerService.confirm(snapshot.sessionId, pending.id, approve);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  if (!snapshot || !pending || snapshot.permission !== "write") return null;
  const a = pending.step.action;
  const actionName = {
    click: "computer.click",
    doubleClick: "computer.doubleClick",
    scroll: "computer.scroll",
    type: "computer.type",
    shortcut: "computer.shortcut",
  } as const;
  return (
    <ConfirmDialog
      key={pending.id}
      open
      tone="danger"
      title={t("computer.confirmTitle")}
      confirmLabel={t("computer.approveAction")}
      cancelLabel={t("computer.rejectAction")}
      busy={busy}
      message={
        <div data-selectable-text>
          <p>{snapshot.title}</p>
          <p>
            {t(
              snapshot.permission === "write"
                ? "computer.writePermission"
                : "computer.readPermission",
            )}
          </p>
          <p>
            {t(
              snapshot.technique === "background"
                ? "computer.backgroundConfirmation"
                : "computer.foregroundMode",
            )}
          </p>
          <p>
            {t(actionName[a.kind])}: {pending.targetLabel}
          </p>
          <p>{pending.step.description}</p>
          {a.kind === "type" && (
            <>
              <p>{t(a.mode === "replace" ? "computer.replaceValue" : "computer.insertValue")}</p>
              <pre>{a.text}</pre>
            </>
          )}
          {a.kind === "shortcut" && <p>{a.shortcut}</p>}
          {a.kind === "scroll" && (
            <p>
              {t(`computer.direction.${a.direction}`)} · {a.amount}
            </p>
          )}
          <p>{t("computer.confirmHint")}</p>
          {error && <p role="alert">{t("computer.confirmError")}</p>}
        </div>
      }
      onConfirm={() => void respond(true)}
      onCancel={() => void respond(false)}
    />
  );
}
