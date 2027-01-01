import { ArrowClockwise, X } from "@phosphor-icons/react";
import { useId } from "react";
import type {
  ComputerChoice,
  ComputerPermission,
  ComputerTaskSnapshot,
  ComputerTechnique,
} from "../../../shared/computer/tasks";
import { useT } from "../../hooks/useT";
import { Button } from "../ui/Button";
import { GlideChevron } from "../ui/GlideChevron";
import { IconButton } from "../ui/IconButton";
import { Menu } from "../ui/Menu";
import { Modal } from "../ui/Modal";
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
  error: string;
  technique: ComputerTechnique;
  permission: ComputerPermission | null;
  foregroundAvailable: boolean;
  accessReady: boolean;
  onTechniqueChange: (technique: ComputerTechnique) => void;
  onClose: () => void;
  onChoiceChange: (value: string) => void;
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
  error,
  technique,
  permission,
  foregroundAvailable,
  accessReady,
  onTechniqueChange,
  onClose,
  onChoiceChange,
  onRefresh,
  onBegin,
  onStop,
}: ComputerControlPanelProps) {
  const t = useT();
  const targetId = useId();
  const effective = accessReady ? (snapshot?.permission ?? permission) : null;
  const sharingTechnique = snapshot?.technique ?? technique;
  const background = sharingTechnique === "background";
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
        {snapshot ? (
          <>
            <div className={styles.target}>
              <span>{t("computer.sharing")}</span>
              <strong>{snapshot.title}</strong>
            </div>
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
          </>
        ) : (
          <>
            <p className={styles.hint}>{t("computer.manualHint")}</p>
            <div className={styles.target}>
              <div className={styles.targetHeading}>
                <label htmlFor={targetId}>{t("computer.target")}</label>
                <IconButton
                  title={t("computer.refresh")}
                  disabled={busy || running || !accessReady}
                  onClick={onRefresh}
                >
                  <ArrowClockwise size={16} weight="regular" />
                </IconButton>
              </div>
              <Select
                id={targetId}
                value={choice}
                options={choices.map((item) => ({ value: item.id, label: item.title }))}
                onChange={onChoiceChange}
                disabled={busy || !choices.length}
                ariaLabel={t("computer.target")}
                placeholder={t(
                  busy
                    ? "computer.loading"
                    : choices.length
                      ? "computer.chooseWindow"
                      : "computer.empty",
                )}
                matchTriggerWidth
              />
            </div>
          </>
        )}
        <div className={styles.scope}>
          <p role="status" className={styles.scopeTitle}>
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
          {effective && (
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
          )}
        </div>
        {(background || snapshot) && (
          <p>
            {t("computer.sharingContent", {
              content: t(background ? "computer.controlsSharing" : "computer.windowSharing"),
            })}
            {background && ` · ${t("computer.noScreenshots")}`}
          </p>
        )}
        <Menu
          direction="bottom"
          trigger={({ open, onClick }) => (
            <button
              type="button"
              className={styles.moreOptions}
              aria-haspopup="menu"
              aria-expanded={open}
              disabled={busy}
              onClick={onClick}
            >
              {t("computer.moreSharingOptions")}
              <GlideChevron />
            </button>
          )}
          items={[
            {
              key: "foreground",
              label: t("computer.windowSharing"),
              hint: t("computer.defaultSharing"),
              selected: sharingTechnique === "foreground",
              disabled: busy,
              onSelect: () => onTechniqueChange("foreground"),
            },
            {
              key: "background",
              label: t("computer.controlsSharing"),
              hint: t("computer.noScreenshots"),
              selected: sharingTechnique === "background",
              disabled: busy,
              onSelect: () => onTechniqueChange("background"),
            },
          ]}
        />
        {!snapshot && !background && effective && !foregroundAvailable && (
          <p role="alert">{t("computer.visionRequired")}</p>
        )}
        <div className={styles.disclosure}>
          <p>{t("computer.model", { model: snapshot?.modelLabel ?? modelLabel })}</p>
          <p>
            {t(
              snapshot
                ? "computer.endHint"
                : background
                  ? "computer.backgroundPrivacy"
                  : "computer.notice",
            )}
          </p>
        </div>
        {!snapshot && running && !error && <p role="status">{t("computer.sessionUnavailable")}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <div className={styles.actions}>
        {snapshot ? (
          <Button variant="danger" onClick={onStop}>
            {t("computer.stop")}
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button
              variant="primary"
              disabled={busy || !choice || running || !available || !accessReady}
              onClick={onBegin}
            >
              {t(writable ? "computer.beginControlSharing" : "computer.beginSharing")}
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}
