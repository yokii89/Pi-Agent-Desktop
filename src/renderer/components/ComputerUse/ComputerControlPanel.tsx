import { Desktop, X } from "@phosphor-icons/react";
import type { ComputerTaskSnapshot } from "../../../shared/computer/tasks";
import { useT } from "../../hooks/useT";
import { IconButton } from "../ui/IconButton";
import { Modal } from "../ui/Modal";
import styles from "./ComputerControlPanel.module.css";
import { ComputerTaskCard } from "./ComputerTaskCard";

interface ComputerControlPanelProps {
  open: boolean;
  snapshot: ComputerTaskSnapshot;
  onClose: () => void;
  onReturn?: () => void;
}

/** Live task details share the same task card as the original conversation. */
export function ComputerControlPanel(props: ComputerControlPanelProps) {
  const t = useT();
  const { open, snapshot, onClose, onReturn } = props;
  return (
    <Modal
      open={open}
      onClose={onClose}
      ariaLabel={t("computer.title")}
      panelClassName={styles.panel}
    >
      <div className={styles.heading}>
        <span className={styles.headingIcon} aria-hidden="true">
          <Desktop size={24} />
        </span>
        <h2 className={styles.headingText}>{t("computer.title")}</h2>
        <IconButton title={t("computer.close")} onClick={onClose}>
          <X size={20} />
        </IconButton>
      </div>
      <div className={styles.body} data-selectable-text>
        <ComputerTaskCard snapshot={snapshot} onReturn={onReturn} variant="panel" />
      </div>
    </Modal>
  );
}
