import { ArrowsIn, Gauge, HardDrives, Info } from "@phosphor-icons/react";
import { type ReactNode, useMemo } from "react";
import { useT } from "../../hooks/useT";
import { sessionService } from "../../services/sessionService";
import { useSessionEntries, useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import { deriveContextUsageMetrics } from "../../utils/contextUsageMetrics";
import { formatCost } from "../../utils/formatTokens";
import { AsyncActionButton } from "../ui/AsyncActionButton";
import styles from "./ContextUsagePanel.module.css";
import { ContextUsagePie, getContextUsageTone } from "./ContextUsagePie";

/** 用量浮窗使用设计稿的紧凑单位，不影响应用其它位置既有的 token 格式。 */
function formatUsageTokens(value: number | null | undefined): string {
  if (value == null) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(Math.round(value));
}

/** 小额成本保留三位，避免设计稿中的 $0.009 被显示成 $0.0090。 */
function formatUsageCost(value: number | null | undefined): string {
  if (value == null || value <= 0) return "—";
  return value < 0.01 ? `$${value.toFixed(3)}` : formatCost(value);
}

function MetricRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.metricRow}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function UsageMeter({
  label,
  value,
  cache = false,
}: {
  label: string;
  value: number | null;
  cache?: boolean;
}) {
  return (
    <meter
      className={`${styles.meter} ${cache ? styles.cacheMeter : ""}`}
      aria-label={label}
      min={0}
      max={100}
      value={Math.min(100, Math.max(0, value ?? 0))}
      aria-valuetext={value == null ? "—" : undefined}
    />
  );
}

/** 仅在浮窗打开时订阅文档流，避免每个流式增量重绘输入栏。 */
export function ContextUsagePanel() {
  const t = useT();
  const { locale, showToast } = useUiStore();
  const {
    activeSessionId,
    activeSessionFile,
    phase,
    processAlive,
    sessionStats,
    contextWindow,
    refreshContextUsage,
  } = useSessionMeta();
  const entries = useSessionEntries();
  const metrics = useMemo(() => deriveContextUsageMetrics(entries), [entries]);
  const usage = sessionStats?.contextUsage;
  const window_ = usage?.contextWindow ?? contextWindow;
  const percent = usage?.percent ?? null;
  const tokens = sessionStats?.tokens;
  const latest = metrics.latest;
  const cache = metrics.latestUsage;
  const speed = (value: number | null) => (value == null ? "—" : `${Math.round(value)} tok/s`);
  const sessionId =
    activeSessionFile
      ?.split(/[\\/]/)
      .at(-1)
      ?.replace(/\.jsonl$/, "")
      .split("_")
      .at(-1) ?? activeSessionId;
  const busy =
    phase === "running" || entries.some((entry) => entry.kind === "notice" && entry.pending);
  const maxSpeed = Math.max(1, ...metrics.recent.map((request) => request.tokensPerSecond));
  const tone = getContextUsageTone(percent);
  const contextTone = tone === "danger" ? styles.danger : tone === "warning" ? styles.warning : "";

  return (
    <div className={styles.panel} data-selectable-text>
      <section
        className={`${styles.section} ${contextTone}`}
        aria-label={t("session.context.heading")}
      >
        <div className={styles.sectionHeader}>
          <h3>
            <ContextUsagePie percent={percent} />
            {t("session.context.heading")}
          </h3>
          <span className={styles.headerValue}>
            {formatUsageTokens(usage?.tokens)} / {formatUsageTokens(window_)}
            {percent != null && ` · ${Math.round(percent)}%`}
          </span>
        </div>
        <UsageMeter label={t("session.context.tooltip")} value={percent} />
        <AsyncActionButton
          className={styles.compactButton}
          icon={<ArrowsIn size={16} weight="regular" />}
          disabled={!processAlive || !activeSessionId || busy || !usage?.tokens}
          resetKey={activeSessionId}
          loadingLabel={t("session.context.compacting")}
          successLabel={t("session.context.compacted")}
          onAction={async () => {
            if (!activeSessionId) return false;
            await sessionService.compact(activeSessionId);
            await refreshContextUsage(activeSessionId);
            return true;
          }}
          onError={() => showToast(t("session.context.compactFailed"))}
        >
          {t("session.context.compactNow")}
        </AsyncActionButton>
      </section>

      <section className={styles.section} aria-label={t("session.context.cache")}>
        <div className={styles.sectionHeader}>
          <h3>
            <HardDrives size={20} weight="regular" />
            {t("session.context.cache")}
          </h3>
          <span className={styles.headerValue}>
            {metrics.cacheHitPercent == null
              ? "—"
              : t("session.context.cacheHitValue", {
                  percent: Math.round(metrics.cacheHitPercent),
                })}
          </span>
        </div>
        <UsageMeter label={t("session.context.cacheHit")} value={metrics.cacheHitPercent} cache />
        <dl className={styles.metrics}>
          <MetricRow label={t("session.context.cacheHit")}>
            {metrics.cacheHitPercent == null
              ? "—"
              : `${Math.round(metrics.cacheHitPercent)}% (${formatUsageTokens(cache?.cacheRead ?? 0)} / ${formatUsageTokens(metrics.promptTokens ?? 0)})`}
          </MetricRow>
          <MetricRow label={t("session.context.cacheRead")}>
            {cache ? formatUsageTokens(cache.cacheRead) : "—"}
          </MetricRow>
          <MetricRow label={t("session.context.uncachedInput")}>
            {cache ? formatUsageTokens(cache.input) : "—"}
          </MetricRow>
          {!!cache?.cacheWrite && (
            <MetricRow label={t("settings.usage.cacheWrite")}>
              {formatUsageTokens(cache.cacheWrite)}
            </MetricRow>
          )}
          <MetricRow label={t("session.context.cacheDuration")}>
            <span className={styles.textValue}>{t("session.context.cacheDurationDynamic")}</span>
          </MetricRow>
          <MetricRow label={t("session.context.lastRequest")}>
            {metrics.lastRequestAt != null
              ? new Date(metrics.lastRequestAt).toLocaleTimeString(locale, {
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "—"}
          </MetricRow>
        </dl>
        <p className={styles.note}>{t("session.context.cacheNote")}</p>
      </section>

      <section className={styles.section} aria-label={t("session.context.outputSpeed")}>
        <div className={styles.sectionHeader}>
          <h3>
            <Gauge size={20} weight="regular" />
            {t("session.context.outputSpeed")}
          </h3>
          <span className={styles.headerValue}>
            {t("session.context.recentRequests", { count: metrics.recent.length })}
          </span>
        </div>
        <div className={styles.speedOverview}>
          <div className={styles.speedMain}>
            <div className={styles.speedValue}>
              {latest ? Math.round(latest.tokensPerSecond) : "—"}
              <span>tok/s</span>
            </div>
            {latest && (
              <p className={styles.note}>
                {t("session.context.requestTiming", {
                  tokens: formatUsageTokens(latest.output),
                  seconds: (latest.durationMs / 1000).toFixed(1),
                })}
              </p>
            )}
          </div>
          <div className={styles.sparkline} role="img" aria-label={t("session.context.speedChart")}>
            {metrics.recent.map((request, index) => (
              <span
                key={request.id}
                className={index === metrics.recent.length - 1 ? styles.latestBar : undefined}
                style={{ height: `${Math.max(8, (request.tokensPerSecond / maxSpeed) * 100)}%` }}
                title={speed(request.tokensPerSecond)}
              />
            ))}
          </div>
        </div>
        <dl className={styles.speedStats}>
          <div>
            <dd>{latest ? `${(latest.firstTokenMs / 1000).toFixed(1)} s` : "—"}</dd>
            <dt>{t("session.context.firstToken")}</dt>
          </div>
          <div>
            <dd>{speed(metrics.turnSpeed)}</dd>
            <dt>{t("session.context.thisTurn")}</dt>
          </div>
          <div>
            <dd>{speed(metrics.sessionSpeed)}</dd>
            <dt>{t("session.context.thisSession")}</dt>
          </div>
        </dl>
      </section>

      <section className={styles.section} aria-label={t("session.context.thisSession")}>
        <div className={styles.sectionHeader}>
          <h3>
            <Info size={20} weight="regular" />
            {t("session.context.thisSession")}
          </h3>
          <span className={styles.headerValue}>{formatUsageCost(sessionStats?.cost)}</span>
        </div>
        <p className={styles.sessionTotals}>
          {t("session.context.sessionTokens", {
            input: formatUsageTokens(tokens?.input),
            cache: formatUsageTokens(tokens?.cacheRead),
            output: formatUsageTokens(tokens?.output),
          })}
        </p>
        {!!tokens?.cacheWrite && (
          <dl className={styles.metrics}>
            <MetricRow label={t("settings.usage.cacheWrite")}>
              {formatUsageTokens(tokens.cacheWrite)}
            </MetricRow>
          </dl>
        )}
        <dl className={styles.metrics}>
          <MetricRow label={t("session.context.sessionId")}>
            <span title={sessionId ?? undefined} className={styles.sessionId}>
              {sessionId ?? "—"}
            </span>
          </MetricRow>
        </dl>
      </section>
    </div>
  );
}
