import { ChartBar } from "@phosphor-icons/react";
import type { PiContextUsage } from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { useSessionContextUsage, useSessionMeta } from "../../stores/sessionStore";
import { formatCost, formatTokens } from "../../utils/formatTokens";
import { Popover } from "../ui/Popover";
import styles from "./ContextUsageChip.module.css";
import { ContextUsagePanel } from "./ContextUsagePanel";
import { ContextUsagePie } from "./ContextUsagePie";

function resolveWindow(usage: PiContextUsage | null, contextWindow: number | null): number | null {
  const window_ = usage?.contextWindow ?? contextWindow;
  return window_ != null && window_ > 0 ? window_ : null;
}

/** 上下文用量饼图：悬停快览，点开当前会话的用量详情。 */
export function ContextUsageChip() {
  const t = useT();
  const { activeSessionId, processAlive, refreshContextUsage } = useSessionMeta();
  const { sessionStats, contextWindow, autoCompactionEnabled } = useSessionContextUsage();

  const contextUsage = sessionStats?.contextUsage ?? null;
  const window_ = resolveWindow(contextUsage, contextWindow);
  const tokens = sessionStats?.tokens;
  const cost = sessionStats?.cost;
  const totals = [
    tokens ? t("session.usage.totalTokens", { count: tokens.total.toLocaleString() }) : null,
    cost !== undefined ? [t("settings.usage.cost"), formatCost(cost)].join(" ") : null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (!processAlive || (window_ === null && !totals)) return null;

  const percent = contextUsage?.percent ?? null;
  const usedTokens = contextUsage?.tokens ?? null;
  const remaining = percent != null ? 100 - percent : null;

  const title =
    window_ === null
      ? t("session.usage.totals")
      : autoCompactionEnabled
        ? `${t("session.context.tooltip")} ${t("session.context.auto")}`
        : t("session.context.tooltip");
  const main =
    percent != null && remaining != null
      ? t("session.context.usedPct", {
          used: percent.toFixed(1),
          remaining: remaining.toFixed(1),
        })
      : t("session.context.unknown");
  const detail =
    window_ === null
      ? null
      : t("session.context.usedTokens", {
          used: usedTokens != null ? formatTokens(usedTokens) : "?",
          total: formatTokens(window_),
        });
  const aria =
    window_ === null
      ? title
      : t("session.context.aria", {
          value: usedTokens != null ? `${formatTokens(usedTokens)}/${formatTokens(window_)}` : "?",
        });

  return (
    <Popover
      key={activeSessionId}
      panelClassName={styles.popover}
      direction="top"
      align="right"
      trigger={({ open, onClick }) => (
        <button
          type="button"
          className={`${styles.chip} ${open ? styles.chipOpen : ""}`}
          title={title}
          aria-label={[aria, totals].filter(Boolean).join(" · ")}
          aria-expanded={open}
          onClick={() => {
            if (!open) void refreshContextUsage();
            onClick();
          }}
        >
          {window_ === null ? (
            <ChartBar size={16} weight="regular" />
          ) : (
            <ContextUsagePie percent={percent} size={16} />
          )}
          <span role="tooltip" className={styles.tooltip}>
            <span className={styles.tooltipTitle}>{title}</span>
            <span className={styles.tooltipMain}>{window_ === null ? totals : main}</span>
            {detail && <span className={styles.tooltipDetail}>{detail}</span>}
          </span>
        </button>
      )}
    >
      <ContextUsagePanel />
    </Popover>
  );
}
