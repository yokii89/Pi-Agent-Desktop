import type { ComponentProps, ReactNode } from "react";
import { useAsyncFeedback } from "../../hooks/useAsyncFeedback";
import { useT } from "../../hooks/useT";
import { ActionFeedbackIcon } from "./ActionFeedbackIcon";
import styles from "./ActionFeedbackIcon.module.css";
import { Button } from "./Button";

type AsyncActionButtonProps = Omit<ComponentProps<typeof Button>, "children" | "onClick"> & {
  loading?: boolean;
  loadingLabel?: string;
  successLabel?: string;
  resetKey?: unknown;
  onAction: () => Promise<boolean>;
  onError: (error: unknown) => void;
  icon: ReactNode;
  children: string;
};

/** 文本按钮以真实结果确认成功；文案占位保持等待与完成时的按钮宽度。 */
export function AsyncActionButton({
  loading = false,
  loadingLabel,
  successLabel,
  resetKey,
  onAction,
  onError,
  icon,
  disabled,
  children,
  ...rest
}: AsyncActionButtonProps) {
  const t = useT();
  const { state, run } = useAsyncFeedback(resetKey);
  const feedbackState = loading ? "loading" : state;
  const labels = {
    idle: children,
    loading: loadingLabel ?? t("common.loading"),
    success: successLabel ?? t("common.done"),
  };
  const busy = feedbackState === "loading";
  const handleClick = (): void => {
    if (disabled || busy) return;
    void run(onAction).catch(onError);
  };

  return (
    <Button
      {...rest}
      aria-label={rest["aria-label"] ?? labels[feedbackState]}
      disabled={disabled && !busy}
      aria-disabled={disabled || busy || undefined}
      aria-busy={busy || undefined}
      data-feedback-state={feedbackState}
      onClick={handleClick}
    >
      <ActionFeedbackIcon state={feedbackState} size={16} idleIcon={icon} />
      <span className={styles.labels}>
        {(["idle", "loading", "success"] as const).map((key) => (
          <span
            key={key}
            className={styles.label}
            data-current={feedbackState === key}
            aria-hidden={feedbackState !== key}
          >
            {labels[key]}
          </span>
        ))}
      </span>
      <span className={styles.status} role="status">
        {feedbackState === "success" ? labels.success : ""}
      </span>
    </Button>
  );
}
