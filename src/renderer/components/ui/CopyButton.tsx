import { Copy } from "@phosphor-icons/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useAsyncFeedback } from "../../hooks/useAsyncFeedback";
import { useT } from "../../hooks/useT";
import { ActionFeedbackIcon } from "./ActionFeedbackIcon";
import styles from "./ActionFeedbackIcon.module.css";

type CopyButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "aria-label" | "children" | "onClick" | "title"
> & {
  title: string;
  /** 操作必须在剪贴板实际写入后 resolve；拒绝时恢复可复制状态。 */
  onCopy: () => Promise<void>;
  onError: (error: unknown) => void;
  resetKey?: unknown;
  idleIcon?: ReactNode;
  iconSize?: number;
  successLabel?: string;
};

/** 复制按钮保留焦点，完成后可立即再次复制，不必等待确认动效结束。 */
export function CopyButton({
  title,
  onCopy,
  onError,
  resetKey,
  idleIcon,
  iconSize = 16,
  successLabel,
  disabled,
  ...rest
}: CopyButtonProps) {
  const t = useT();
  const { state, run } = useAsyncFeedback(resetKey);
  const confirmation = successLabel ?? t("common.copied");
  const label =
    state === "loading" ? t("common.copying") : state === "success" ? confirmation : title;
  const handleClick = (): void => {
    if (disabled) return;
    void run(async () => {
      await onCopy();
      return true;
    }).catch(onError);
  };

  return (
    <button
      {...rest}
      type="button"
      title={label}
      aria-label={label}
      aria-busy={state === "loading" || undefined}
      aria-disabled={disabled || state === "loading" || undefined}
      data-feedback-state={state}
      disabled={disabled}
      onClick={handleClick}
    >
      <ActionFeedbackIcon
        state={state}
        size={iconSize}
        idleIcon={idleIcon ?? <Copy size={iconSize} weight="regular" />}
      />
      <span className={styles.status} role="status">
        {state === "success" ? confirmation : ""}
      </span>
    </button>
  );
}
