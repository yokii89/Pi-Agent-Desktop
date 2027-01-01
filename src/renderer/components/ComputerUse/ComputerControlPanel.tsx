import { X } from "@phosphor-icons/react";
import type {
  ComputerChoice,
  ComputerPermission,
  ComputerTaskSnapshot,
  ComputerTechnique,
} from "../../../shared/computer/tasks";
import { useT } from "../../hooks/useT";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { Modal } from "../ui/Modal";
import { Segmented } from "../ui/Segmented";
import { Select } from "../ui/Select";
import styles from "./ComputerControlPanel.module.css";

interface ComputerControlPanelProps {
  open: boolean;
  busy: boolean;
  running: boolean;
  snapshot: ComputerTaskSnapshot | null;
  modelLabel: string;
  choices: ComputerChoice[];
  choice: string;
  consent: boolean;
  error: string;
  technique: ComputerTechnique;
  permission: ComputerPermission | null;
  foregroundAvailable: boolean;
  accessReady: boolean;
  onTechniqueChange: (technique: ComputerTechnique) => void;
  onClose: () => void;
  onChoiceChange: (value: string) => void;
  onConsentChange: (value: boolean) => void;
  onRefresh: () => void;
  onBegin: () => void;
  onStop: () => void;
}

/** Window selection and explicit consent stay independent of the titlebar trigger. */
export function ComputerControlPanel({
  open,
  busy,
  running,
  snapshot,
  modelLabel,
  choices,
  choice,
  consent,
  error,
  technique,
  permission,
  foregroundAvailable,
  accessReady,
  onTechniqueChange,
  onClose,
  onChoiceChange,
  onConsentChange,
  onRefresh,
  onBegin,
  onStop,
}: ComputerControlPanelProps) {
  const t = useT();
  const effective = accessReady ? (snapshot?.permission ?? permission) : null;
  const background = (snapshot?.technique ?? technique) === "background";
  const writable = effective === "write";
  const available = effective !== null && (background || foregroundAvailable);
  return (
    <Modal
      open={open}
      onClose={onClose}
      ariaLabel={t("computer.title")}
      panelClassName={styles.panel}
    >
      <div className={styles.heading}>
        <h2>{t("computer.title")}</h2>
        <IconButton title={t("computer.close")} onClick={onClose}>
          <X size={20} weight="regular" />
        </IconButton>
      </div>
      <div className={styles.body} data-selectable-text>
        <Segmented<ComputerTechnique>
          value={snapshot?.technique ?? technique}
          onChange={onTechniqueChange}
          ariaLabel={t("computer.technique")}
          disabled={busy}
          items={[
            { value: "foreground", label: t("computer.foregroundMode") },
            { value: "background", label: t("computer.backgroundMode") },
          ]}
        />
        <p role="status">
          {t(
            effective === null
              ? accessReady
                ? "computer.permissionPending"
                : "computer.accessUnresolved"
              : writable
                ? "computer.writePermission"
                : "computer.readPermission",
          )}
        </p>
        <p>
          {t(
            background
              ? writable
                ? "computer.backgroundNotice"
                : "computer.backgroundReadNotice"
              : writable
                ? "computer.executionNotice"
                : "computer.mode",
          )}
        </p>
        <p>{t("computer.model", { model: snapshot?.modelLabel ?? modelLabel })}</p>
        {!background && !writable && <p>{t("computer.guideHint")}</p>}
        {snapshot ? (
          <>
            <p>
              {t("computer.sharing")} {snapshot.title}
            </p>
            <p role="status">
              {t(
                snapshot.guide
                  ? snapshot.guide.state === "waiting"
                    ? "computer.guideWaiting"
                    : snapshot.guide.state === "expired"
                      ? "computer.guideExpired"
                      : "computer.guideChanged"
                  : snapshot.state === "armed"
                    ? "computer.armed"
                    : "computer.active",
              )}
            </p>
            {snapshot.steps.length > 0 && (
              <ol>
                {snapshot.steps.map((step) => (
                  <li key={step.id}>{step.description}</li>
                ))}
              </ol>
            )}
            <p>{t("computer.endHint")}</p>
          </>
        ) : (
          <>
            <p>{t(background ? "computer.backgroundPrivacy" : "computer.notice")}</p>
            {!background && effective && !foregroundAvailable && (
              <p role="alert">{t("computer.visionRequired")}</p>
            )}
            <Select
              value={choice}
              options={choices.map((item) => ({ value: item.id, label: item.title }))}
              onChange={onChoiceChange}
              disabled={busy || !choices.length}
              ariaLabel={t("computer.target")}
              placeholder={t(busy ? "computer.loading" : "computer.empty")}
              matchTriggerWidth
            />
            <label className={styles.consent}>
              <input
                type="checkbox"
                checked={consent}
                onChange={(event) => onConsentChange(event.target.checked)}
                disabled={busy || !choice || !available || !accessReady}
              />
              <span>
                {t(
                  background
                    ? writable
                      ? "computer.backgroundConsent"
                      : "computer.backgroundReadConsent"
                    : writable
                      ? "computer.executionConsent"
                      : "computer.consent",
                )}
              </span>
            </label>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <div className={styles.actions}>
        {snapshot ? (
          <Button variant="danger" onClick={onStop}>
            {t("computer.stop")}
          </Button>
        ) : (
          <>
            <Button disabled={busy || running} onClick={onRefresh}>
              {t("computer.refresh")}
            </Button>
            <Button
              variant="primary"
              disabled={busy || !choice || !consent || running || !available || !accessReady}
              onClick={onBegin}
            >
              {t("computer.beginSharing")}
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}
