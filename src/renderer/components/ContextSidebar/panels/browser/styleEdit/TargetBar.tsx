import {
  ArrowCounterClockwise,
  CheckCircle,
  Copy,
  DotsThree,
  Eraser,
  Eye,
} from "@phosphor-icons/react";
import { useT } from "../../../../../hooks/useT";
import { IconButton } from "../../../../ui/IconButton";
import { Menu, type MenuItem } from "../../../../ui/Menu";
import styles from "./styleEdit.module.css";

interface TargetBarProps {
  target: string;
  targetTitle: string;
  hasDrafts: boolean;
  hasApplied: boolean;
  canCopy: boolean;
  applying: boolean;
  previewEnabled: boolean;
  onPreviewChange: (enabled: boolean) => void;
  onApply: () => void;
  onCopyForAi: () => void;
  onDiscard: () => void;
  onClearAll: () => void;
}

export function TargetBar({
  target,
  targetTitle,
  hasDrafts,
  hasApplied,
  canCopy,
  applying,
  previewEnabled,
  onPreviewChange,
  onApply,
  onCopyForAi,
  onDiscard,
  onClearAll,
}: TargetBarProps) {
  const t = useT();
  const items: MenuItem[] = [
    {
      key: "apply",
      label: t("browser.styles.applyToPreview"),
      icon: <CheckCircle size={16} weight="regular" />,
      disabled: !hasDrafts || applying,
      onSelect: onApply,
    },
    {
      key: "copy-for-ai",
      label: t("browser.styles.copyForAi"),
      icon: <Copy size={16} weight="regular" />,
      disabled: !canCopy || applying,
      onSelect: onCopyForAi,
    },
    {
      key: "discard",
      label: t("browser.styles.discardDrafts"),
      icon: <ArrowCounterClockwise size={16} weight="regular" />,
      disabled: !hasDrafts || applying,
      dividerBefore: true,
      onSelect: onDiscard,
    },
    {
      key: "clear-all",
      label: t("browser.styles.clearAll"),
      icon: <Eraser size={16} weight="regular" />,
      disabled: (!hasApplied && !hasDrafts) || applying,
      dividerBefore: true,
      tone: "danger",
      onSelect: onClearAll,
    },
  ];

  return (
    <div className={styles.targetBar}>
      <code className={styles.targetSelector} title={targetTitle} data-selectable-text>
        {target || t("browser.styles.targetEmpty")}
      </code>
      <div className={styles.targetActions}>
        <IconButton
          title={t("browser.styles.livePreview")}
          active={previewEnabled}
          aria-pressed={previewEnabled}
          disabled={applying}
          onClick={() => onPreviewChange(!previewEnabled)}
        >
          <Eye size={20} weight={previewEnabled ? "fill" : "regular"} />
        </IconButton>
        <Menu
          align="right"
          direction="bottom"
          items={items}
          trigger={({ open, onClick }) => (
            <IconButton
              title={t("browser.styles.actions")}
              active={hasDrafts}
              aria-haspopup="menu"
              aria-expanded={open}
              disabled={(!hasDrafts && !hasApplied) || applying}
              onClick={onClick}
            >
              <DotsThree size={20} weight="regular" />
            </IconButton>
          )}
        />
      </div>
    </div>
  );
}
