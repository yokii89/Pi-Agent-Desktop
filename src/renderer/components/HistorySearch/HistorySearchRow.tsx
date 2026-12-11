import { ChatCircle, Quotes, User } from "@phosphor-icons/react";
import { useEffect, useRef } from "react";
import type { HistorySearchHit } from "../../../shared/historySearch";
import { useT } from "../../hooks/useT";
import { formatMessageTime } from "../../utils/time";
import paletteStyles from "../CommandPalette/CommandPalette.module.css";
import glideStyles from "../ui/GlideList.module.css";
import { IconButton } from "../ui/IconButton";
import styles from "./HistorySearchPalette.module.css";

interface HistorySearchRowProps {
  hit: HistorySearchHit;
  title: string;
  index: number;
  active: boolean;
  optionId: string;
  disabled: boolean;
  onSelect: (detail: number) => void;
  onQuote: () => void;
  onFocusQuote: () => void;
}

/** A palette option with an original-body excerpt and a separate, keyboard-accessible quote action. */
export function HistorySearchRow({
  hit,
  title,
  index,
  active,
  optionId,
  disabled,
  onSelect,
  onQuote,
  onFocusQuote,
}: HistorySearchRowProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const Icon = hit.role === "user" ? User : ChatCircle;
  const start = Math.max(0, Math.min(hit.matchStart, hit.snippet.length));
  const end = Math.min(hit.snippet.length, start + Math.max(0, hit.matchLength));
  const timestamp = hit.timestamp !== null && Number.isFinite(hit.timestamp) ? hit.timestamp : null;

  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <div className={styles.result} role="presentation">
      {/* biome-ignore lint/a11y/useFocusableInteractive: combobox owns keyboard navigation and active descendant */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Enter and arrow keys are handled by the palette input */}
      <div
        ref={ref}
        id={optionId}
        role="option"
        aria-selected={active}
        aria-disabled={disabled}
        data-glide-index={index}
        className={[glideStyles.row, styles.resultMain, active ? paletteStyles.rowActive : ""].join(
          " ",
        )}
        title={t("history.openSource")}
        onClick={(event) => {
          if (disabled || !window.getSelection()?.isCollapsed) return;
          onSelect(event.detail);
        }}
      >
        <Icon size={16} weight="regular" className={paletteStyles.rowIcon} />
        <div className={styles.resultText}>
          <div className={styles.resultHeading}>
            <span className={styles.resultTitle}>{title}</span>
            {timestamp !== null && (
              <time className={paletteStyles.rowMeta} dateTime={new Date(timestamp).toISOString()}>
                {formatMessageTime(timestamp)}
              </time>
            )}
          </div>
          <span className={styles.metadata}>
            {t(hit.role === "user" ? "history.user" : "history.assistant")}
            {hit.archived && <span>{t("history.archived")}</span>}
          </span>
          <span className={styles.snippet} data-selectable-text>
            {hit.snippet.slice(0, start)}
            <mark className={paletteStyles.highlightMark}>{hit.snippet.slice(start, end)}</mark>
            {hit.snippet.slice(end)}
          </span>
        </div>
      </div>
      <IconButton
        className={styles.quote}
        title={t("history.quote")}
        disabled={disabled}
        onFocus={onFocusQuote}
        onClick={onQuote}
      >
        <Quotes size={16} weight="regular" />
      </IconButton>
    </div>
  );
}
