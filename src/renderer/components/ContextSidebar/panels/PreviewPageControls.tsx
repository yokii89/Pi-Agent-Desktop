import { ArrowDown, ArrowUp, Copy } from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { useT } from "../../../hooks/useT";
import { parsePreviewPage } from "../../../utils/previewPageKeys";
import { IconButton } from "../../ui/IconButton";
import styles from "./PreviewPageControls.module.css";

interface Props {
  page: number;
  total: number;
  label?: string;
  onChange: ((index: number) => void) | null;
  onCopy: (() => void) | null;
  children?: ReactNode;
}

/** 连续阅读共用的页码与复制入口。滚动同步页码，但不覆盖尚未提交的输入。 */
export function PreviewPageControls({ page, total, label, onChange, onCopy, children }: Props) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const reset = () => {
    setDraft(null);
    setInvalid(false);
  };
  return (
    <div className={styles.toolbar}>
      <div className={styles.group}>
        {total > 1 && (
          <>
            <IconButton
              title={t("panels.files.previousPage")}
              disabled={!onChange || page === 0}
              onClick={() => onChange?.(page - 1)}
            >
              <ArrowUp size={16} weight="regular" />
            </IconButton>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const next = parsePreviewPage(draft ?? String(page + 1), total);
                if (next === null) {
                  setInvalid(true);
                  return;
                }
                reset();
                onChange?.(next);
              }}
            >
              <label>
                {label}
                <input
                  aria-label={t("panels.files.jumpPage")}
                  aria-invalid={invalid || undefined}
                  title={
                    invalid ? t("panels.files.invalidPage", { total }) : t("panels.files.jumpHint")
                  }
                  disabled={!onChange}
                  inputMode="numeric"
                  size={Math.max(3, String(total).length)}
                  value={draft ?? String(page + 1)}
                  onFocus={(event) => event.currentTarget.select()}
                  onBlur={reset}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setInvalid(false);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                      event.stopPropagation();
                      reset();
                    }
                  }}
                />
                <span>/ {total}</span>
              </label>
            </form>
            <IconButton
              title={t("panels.files.nextPage")}
              disabled={!onChange || page === total - 1}
              onClick={() => onChange?.(page + 1)}
            >
              <ArrowDown size={16} weight="regular" />
            </IconButton>
          </>
        )}
        <IconButton
          title={t("panels.files.copyPageText")}
          disabled={!onCopy}
          onClick={onCopy ?? undefined}
        >
          <Copy size={16} weight="regular" />
        </IconButton>
      </div>
      {children && <div className={styles.group}>{children}</div>}
    </div>
  );
}
