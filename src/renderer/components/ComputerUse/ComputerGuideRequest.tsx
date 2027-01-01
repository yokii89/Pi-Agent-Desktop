import { Desktop } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import type {
  ComputerGuideDecision,
  ComputerGuideRequestSnapshot,
} from "../../../shared/computer/guideRequest";
import { useT } from "../../hooks/useT";
import { computerService } from "../../services/computerService";
import { useUiStore } from "../../stores/uiStore";
import { Button } from "../ui/Button";
import { Select } from "../ui/Select";
import styles from "./ComputerGuideRequest.module.css";

/** Ephemeral host UI, deliberately outside the transcript, extension Views and model-generated questions. */
export function ComputerGuideRequest({ sessionId }: { sessionId: string | null }) {
  const t = useT();
  const { openSettings } = useUiStore();
  const [snapshot, setSnapshot] = useState<ComputerGuideRequestSnapshot | null>(null);
  const latest = useRef<ComputerGuideRequestSnapshot | null>(null);
  const [choiceId, setChoiceId] = useState("");
  const [pendingAction, setPendingAction] = useState<ComputerGuideDecision["action"] | null>(null);
  const operation = useRef(0);
  const busy = pendingAction !== null;
  const [error, setError] = useState(false);
  const [dismissed, setDismissed] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let live = true;
    latest.current = null;
    setSnapshot(null);
    operation.current++;
    setPendingAction(null);
    setError(false);
    const receive = (value: ComputerGuideRequestSnapshot | null) => {
      if (
        !live ||
        !value ||
        value.sessionId !== sessionId ||
        value.revision <= (latest.current?.revision ?? -1)
      )
        return;
      if (
        latest.current?.requestId !== value.requestId ||
        !["searching", "choosing", "notFound", "starting"].includes(value.state)
      ) {
        operation.current++;
        setPendingAction(null);
      }
      latest.current = value;
      setSnapshot(value);
      setChoiceId((current) =>
        value.choices.some((choice) => choice.choiceId === current) ? current : "",
      );
      setError(false);
      setNow(Date.now());
    };
    const unsubscribe = computerService.onGuideChanged(receive);
    if (sessionId)
      void computerService
        .guideSnapshot(sessionId)
        .then(receive)
        .catch(() => {});
    return () => {
      live = false;
      unsubscribe();
    };
  }, [sessionId]);
  useEffect(() => {
    if (!snapshot) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, snapshot.expiresAt - Date.now()) + 1,
    );
    return () => clearTimeout(timer);
  }, [snapshot]);
  if (!snapshot || snapshot.sessionId !== sessionId || dismissed === snapshot.requestId)
    return null;
  const pending = ["searching", "choosing", "notFound", "starting"].includes(snapshot.state);
  const expired = pending && now >= snapshot.expiresAt;
  const selected =
    snapshot.choices.find((choice) => choice.choiceId === choiceId) ??
    (snapshot.complete && snapshot.choices.length === 1 ? snapshot.choices[0] : undefined);
  async function decide(action: "approve" | "cancel" | "refresh") {
    const current = latest.current;
    if (
      !current ||
      (busy && (action !== "cancel" || pendingAction === "cancel")) ||
      (action === "approve" && !selected)
    )
      return;
    const decision: ComputerGuideDecision =
      action === "approve"
        ? {
            sessionId: current.sessionId,
            requestId: current.requestId,
            action,
            choiceId: selected?.choiceId ?? "",
          }
        : { sessionId: current.sessionId, requestId: current.requestId, action };
    const activeOperation = ++operation.current;
    setPendingAction(action);
    setError(false);
    try {
      await computerService.guideDecide(decision);
    } catch {
      if (
        operation.current === activeOperation &&
        latest.current?.requestId === current.requestId &&
        latest.current.revision === current.revision
      )
        setError(true);
    } finally {
      if (operation.current === activeOperation) setPendingAction(null);
    }
  }
  const state = expired ? "timedOut" : snapshot.state;
  const actionable = pending && !expired;
  const showSelection = snapshot.state === "choosing" || snapshot.state === "starting";
  return (
    <section
      className={styles.card}
      aria-label={t("computer.guideRequest.title")}
      data-computer-guide={state}
      data-selectable-text
    >
      <h3>
        <Desktop size={20} weight="regular" />
        {t("computer.guideRequest.title")}
      </h3>
      <p>{snapshot.purpose}</p>
      <p role="status">{t(`computer.guideRequest.state.${state}`)}</p>
      {snapshot.modelLabel && <p>{t("computer.model", { model: snapshot.modelLabel })}</p>}
      {showSelection && (
        <>
          {(!snapshot.complete || snapshot.choices.length > 1) && (
            <Select
              value={choiceId}
              options={snapshot.choices.map((choice) => ({
                value: choice.choiceId,
                label:
                  choice.application +
                  " · " +
                  choice.title +
                  " (" +
                  choice.bounds[0] +
                  ", " +
                  choice.bounds[1] +
                  " · " +
                  choice.bounds[2] +
                  "×" +
                  choice.bounds[3] +
                  ")",
              }))}
              onChange={setChoiceId}
              disabled={busy || !actionable || snapshot.state === "starting"}
              ariaLabel={t("computer.target")}
              placeholder={t("computer.guideRequest.choose")}
              matchTriggerWidth
            />
          )}
          {selected && (
            <div className={styles.target}>
              <p>{t("computer.guideRequest.application", { name: selected.application })}</p>
              <p>{t("computer.guideRequest.window", { title: selected.title })}</p>
              {selected.match === "possible" && <p>{t("computer.guideRequest.possible")}</p>}
            </div>
          )}
          {!snapshot.complete && <p>{t("computer.guideRequest.incomplete")}</p>}
          <p>{t("computer.guideRequest.privacy")}</p>
          <p>{t("computer.guideRequest.readOnly")}</p>
        </>
      )}
      {snapshot.reason && !["cancelled", "expired", "occupied"].includes(snapshot.reason) && (
        <p>{t(`computer.guideRequest.reason.${snapshot.reason}`)}</p>
      )}
      {error && <p role="alert">{t("computer.guideRequest.error")}</p>}
      <div className={styles.actions}>
        {actionable ? (
          <>
            <Button disabled={pendingAction === "cancel"} onClick={() => void decide("cancel")}>
              {t("common.cancel")}
            </Button>
            {(snapshot.state === "notFound" ||
              snapshot.reason === "target_changed" ||
              (showSelection && !snapshot.complete)) && (
              <Button
                disabled={busy || snapshot.state === "starting"}
                onClick={() => void decide("refresh")}
              >
                {t("computer.guideRequest.retry")}
              </Button>
            )}
            {showSelection && (
              <Button
                variant="primary"
                disabled={busy || !selected || snapshot.state !== "choosing"}
                onClick={() => void decide("approve")}
              >
                {t("computer.guideRequest.share")}
              </Button>
            )}
          </>
        ) : (
          <>
            {snapshot.reason === "disabled" && (
              <Button onClick={openSettings}>{t("computer.guideRequest.settings")}</Button>
            )}
            {(snapshot.reason === "vision" || snapshot.reason === "access") && (
              <Button
                onClick={() => {
                  const control = document.querySelector<HTMLButtonElement>(
                    '[data-composer-control="' +
                      (snapshot.reason === "vision" ? "model" : "access") +
                      '"]',
                  );
                  control?.focus();
                  control?.click();
                }}
              >
                {t(
                  snapshot.reason === "vision"
                    ? "computer.guideRequest.model"
                    : "computer.guideRequest.access",
                )}
              </Button>
            )}
            <Button onClick={() => setDismissed(snapshot.requestId)}>{t("computer.close")}</Button>
          </>
        )}
      </div>
    </section>
  );
}
