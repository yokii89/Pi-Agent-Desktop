import { ArrowClockwise } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  UsageDaySlice,
  UsageGranularity,
  UsageModelSlice,
  UsageReport,
  UsageScope,
  UsageSource,
} from "../../../shared/usage";
import { usageBucketKey } from "../../../shared/usage";
import { useT } from "../../hooks/useT";
import { usageService } from "../../services/usageService";
import { formatCost, formatTokens } from "../../utils/formatTokens";
import { IconButton } from "../ui/IconButton";
import { Segmented } from "../ui/Segmented";
import { Select } from "../ui/Select";
import { SettingsSection } from "./SettingRow";
import settingsStyles from "./Settings.module.css";
import { UsageHeatLegend, UsageHeatmap } from "./UsageHeatmap";
import styles from "./UsagePanel.module.css";

/**
 * 设置页「用量统计」面板：汇总卡片 + 近期趋势（纯 CSS 堆叠柱；今日档按小时
 * 分桶）+「全部」档年度热力图（当日 output 色阶，可按项目筛选）+ 按项目 / 按模型明细。
 * 数据经 usageService.query 扫描 pi 会话 JSONL 聚合而来，只读不落库。
 */

type UsageRange = "today" | "7d" | "30d" | "all";

const DAY_MS = 86_400_000;
const RANGES: readonly UsageRange[] = ["today", "7d", "30d", "all"];
const RANGE_KEYS: Record<UsageRange, string> = {
  today: "settings.usage.range.today",
  "7d": "settings.usage.range.7d",
  "30d": "settings.usage.range.30d",
  all: "settings.usage.range.all",
};
const SCOPE_KEYS: Record<UsageScope, string> = {
  assistant: "settings.usage.scope.assistant",
  all: "settings.usage.scope.all",
};
const SOURCE_LABEL_KEYS: Record<UsageSource, string> = {
  assistant: "settings.usage.source.assistant",
  tool: "settings.usage.source.tool",
  cache_warm: "settings.usage.source.cacheWarming",
  other_usage: "settings.usage.source.other",
  compaction: "settings.usage.source.compaction",
  branch_summary: "settings.usage.source.branchSummary",
};
/** 项目筛选下拉的「全部项目」哨兵值（select 的 value 需要非空字符串）。 */
const PROJECT_ALL = "__all__";
/** 补零桶的防御上限（月粒度下 100 年也到不了）。 */
const MAX_BUCKETS = 1200;

/** 本地时区当天 00:00（「今日」档的统计起点，按本地日历日切分）。 */
function localMidnight(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function rangeSince(range: UsageRange, now: number): number | null {
  if (range === "today") return localMidnight(now);
  if (range === "7d") return now - 7 * DAY_MS;
  if (range === "30d") return now - 30 * DAY_MS;
  return null;
}

/** hour 桶键形如 `YYYY-MM-DDTHH`（见 usageBucketKey），day/month 按连字符拆分。 */
function parseBucketKey(key: string): Date {
  const hourMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})$/.exec(key);
  if (hourMatch) {
    return new Date(
      Number(hourMatch[1]),
      Number(hourMatch[2]) - 1,
      Number(hourMatch[3]),
      Number(hourMatch[4]),
    );
  }
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

function nextBucketKey(key: string, granularity: UsageGranularity): string {
  const d = parseBucketKey(key);
  const next =
    granularity === "month"
      ? new Date(d.getFullYear(), d.getMonth() + 1, 1)
      : granularity === "hour"
        ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1)
        : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return usageBucketKey(next.getTime(), granularity);
}

function emptySlice(key: string): UsageDaySlice {
  return {
    key,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: 0,
    assistantOutput: 0,
    sessions: 0,
  };
}

/**
 * 主进程只返回有数据的桶；图表按粒度枚举起点→今天的全部桶补零，
 * 否则零用量日会整体塌缩，趋势图失真。
 */
function buildChartSlices(report: UsageReport): UsageDaySlice[] {
  if (report.byDay.length === 0) return [];
  const { granularity } = report;
  const byKey = new Map(report.byDay.map((slice) => [slice.key, slice]));
  const startKey =
    report.since !== null ? usageBucketKey(report.since, granularity) : report.byDay[0].key;
  const endKey = usageBucketKey(Date.now(), granularity);
  const out: UsageDaySlice[] = [];
  let cursor = startKey;
  for (let guard = 0; guard < MAX_BUCKETS; guard += 1) {
    out.push(byKey.get(cursor) ?? emptySlice(cursor));
    if (cursor === endKey) break;
    cursor = nextBucketKey(cursor, granularity);
  }
  return out;
}

/** 横轴端点标签：hour 显示 HH:00，day 显示 MM-DD，month 显示 YYYY-MM。 */
function axisLabel(key: string | undefined, granularity: UsageGranularity): string {
  if (!key) return "";
  if (granularity === "hour") return `${key.slice(11)}:00`;
  return granularity === "day" ? key.slice(5) : key;
}

/** tooltip 的桶标签：hour 桶显示 HH:00（当日内无歧义），其余直接展示桶键。 */
function sliceLabel(key: string, granularity: UsageGranularity): string {
  return granularity === "hour" ? `${key.slice(11)}:00` : key;
}

/**
 * 悬浮提示的横向对齐：贴边的柱子向内锚定，避免浮层溢出图表被滚动容器裁剪。
 * 左 1/4 锚左缘向右展开，右 1/4 锚右缘向左展开，居中柱子居中展开。
 */
function tipAlignAttr(index: number, count: number): "start" | "center" | "end" {
  if (count <= 1) return "center";
  const frac = index / (count - 1);
  if (frac < 0.25) return "start";
  if (frac > 0.75) return "end";
  return "center";
}

function modelLabel(row: UsageModelSlice, unknownText: string): string {
  return row.unknownModel ? unknownText : `${row.provider} / ${row.modelId}`;
}

/**
 * 模块级回显缓存：设置浮窗每次切分区都会重挂载本面板，按区间与统计口径分别回显报表，
 * 避免切换口径时短暂把另一口径的数字当成当前结果。
 */
let cachedRange: UsageRange | null = null;
let cachedScope: UsageScope | null = null;
const cachedReports = new Map<string, UsageReport>();
let cachedHeatProject: string | null = null;
let cachedHeatReport: UsageReport | null = null;

export function UsagePanel() {
  const t = useT();
  const [range, setRange] = useState<UsageRange>(cachedRange ?? "30d");
  const [scope, setScope] = useState<UsageScope>(cachedScope ?? "assistant");
  const [report, setReport] = useState<UsageReport | null>(
    () => cachedReports.get(`${cachedRange ?? "30d"}:${cachedScope ?? "assistant"}`) ?? null,
  );
  const [pending, setPending] = useState(
    !cachedReports.has(`${cachedRange ?? "30d"}:${cachedScope ?? "assistant"}`),
  );
  const [failed, setFailed] = useState(false);
  // 热力图仅「全部」档渲染：独立查询（day 粒度 + 项目筛选），与主报表互不影响
  const [heatProject, setHeatProject] = useState<string | null>(cachedHeatProject);
  const [heatReport, setHeatReport] = useState<UsageReport | null>(cachedHeatReport);
  const [heatPending, setHeatPending] = useState(cachedHeatReport === null);
  const [heatReloadTick, setHeatReloadTick] = useState(0);

  const load = useCallback(() => {
    let cancelled = false;
    const cacheKey = `${range}:${scope}`;
    setReport(cachedReports.get(cacheKey) ?? null);
    setPending(true);
    void (async () => {
      const result = await usageService.query({
        since: rangeSince(range, Date.now()),
        scope,
        // 今日档按小时分桶：day 粒度下当日只有一个桶，趋势图会整条占满
        granularity: range === "today" ? "hour" : null,
      });
      if (cancelled) return;
      setReport(result);
      setFailed(result === null);
      setPending(false);
      if (result !== null) {
        cachedReports.set(cacheKey, result);
        cachedRange = range;
        cachedScope = scope;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [range, scope]);

  useEffect(() => load(), [load]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: heatReloadTick 是手动刷新的触发器，不在闭包内读取
  useEffect(() => {
    if (range !== "all") return;
    let cancelled = false;
    setHeatPending(true);
    void (async () => {
      const result = await usageService.query({
        since: null,
        project: heatProject,
        scope: "assistant",
        granularity: "day",
      });
      if (cancelled) return;
      setHeatReport(result);
      setHeatPending(false);
      if (result !== null) {
        cachedHeatProject = heatProject;
        cachedHeatReport = result;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [range, heatProject, heatReloadTick]);

  // 筛选中的项目可能已消失（会话文件删除后不再进报表），回退到全部项目
  useEffect(() => {
    if (range !== "all" || report === null || heatProject === null) return;
    if (!report.byProject.some((p) => p.key === heatProject)) setHeatProject(null);
  }, [range, report, heatProject]);

  const granularity = report?.granularity ?? "day";
  const chartSlices = useMemo(() => (report ? buildChartSlices(report) : []), [report]);
  const maxTotal = useMemo(
    () => Math.max(1, ...chartSlices.map((slice) => slice.totalTokens)),
    [chartSlices],
  );
  const hasData = report !== null && report.totals.records > 0;
  // 只有「无任何旧内容可占位」时才显示加载/错误态；切档期间旧报表原地保留，
  // 新数据到达后整体原子替换，避免整块卸载重挂造成的闪烁。
  const showLoading = report === null && pending;
  const showError = report === null && !pending && failed;
  const showEmpty = report !== null && !hasData;
  const showBody = report !== null && hasData;

  return (
    <div className={settingsStyles.panel}>
      <h2 className={settingsStyles.panelTitle}>{t("settings.section.usage")}</h2>

      <div className={styles.toolbar}>
        <div className={styles.toolbarSegments}>
          <Segmented
            ariaLabel={t("settings.usage.rangeLabel")}
            value={range}
            items={RANGES.map((value) => ({
              value,
              label: t(RANGE_KEYS[value]),
            }))}
            onChange={(next) => {
              cachedRange = next;
              setRange(next);
            }}
          />
          <Segmented
            ariaLabel={t("settings.usage.scopeLabel")}
            value={scope}
            items={(["assistant", "all"] as const).map((value) => ({
              value,
              label: t(SCOPE_KEYS[value]),
            }))}
            onChange={(next) => {
              cachedScope = next;
              setScope(next);
            }}
          />
        </div>
        <IconButton
          title={t("settings.usage.refresh")}
          onClick={() => {
            load();
            setHeatReloadTick((v) => v + 1);
          }}
          disabled={pending}
        >
          <ArrowClockwise size={16} weight="regular" />
        </IconButton>
      </div>

      {showLoading && <p className={styles.stateText}>{t("settings.usage.loading")}</p>}
      {showError && <p className={styles.stateText}>{t("settings.usage.error")}</p>}
      {showEmpty && (
        <div className={styles.empty}>
          <p className={styles.emptyTitle}>{t("settings.usage.empty.title")}</p>
          <p className={styles.emptyText}>{t("settings.usage.empty.description")}</p>
        </div>
      )}

      {showBody && report && (
        <div className={pending ? styles.bodyPending : styles.body}>
          <div className={styles.cards}>
            <div className={styles.card}>
              <span className={styles.cardLabel}>{t("settings.usage.totalTokens")}</span>
              <span className={styles.cardValue}>{formatTokens(report.totals.totalTokens)}</span>
              <span className={styles.cardSub}>
                {t("settings.usage.input")} {formatTokens(report.totals.input)} ·{" "}
                {t("settings.usage.output")} {formatTokens(report.totals.output)} ·{" "}
                {t("settings.usage.cache")}{" "}
                {formatTokens(report.totals.cacheRead + report.totals.cacheWrite)}
              </span>
            </div>
            <div className={styles.card}>
              <span className={styles.cardLabel}>{t("settings.usage.sessions")}</span>
              <span className={styles.cardValue}>{report.totals.sessions}</span>
              <span className={styles.cardSub}>
                {scope === "all" ? (
                  <>
                    {t("settings.usage.records")} {report.totals.records} ·{" "}
                    {t("settings.usage.assistantMessages")} {report.totals.assistantMessages}
                  </>
                ) : (
                  <>
                    {t("settings.usage.messages")} {report.totals.assistantMessages}
                  </>
                )}
              </span>
            </div>
            <div className={styles.card}>
              <span className={styles.cardLabel}>{t("settings.usage.cost")}</span>
              <span
                className={styles.cardValue}
                title={report.totals.cost > 0 ? undefined : t("settings.usage.costUnreported")}
              >
                {formatCost(report.totals.cost)}
              </span>
              <span className={styles.cardSub} />
            </div>
          </div>

          {range === "all" ? (
            <SettingsSection title={t("settings.usage.heatmap.title")}>
              <div className={styles.heatmapToolbar}>
                <Select
                  className={settingsStyles.selectLike}
                  value={heatProject ?? PROJECT_ALL}
                  ariaLabel={t("settings.usage.heatmap.projectLabel")}
                  options={[
                    { value: PROJECT_ALL, label: t("settings.usage.heatmap.projectAll") },
                    ...report.byProject.map((project) => ({
                      value: project.key,
                      label: project.name,
                    })),
                  ]}
                  onChange={(next) => setHeatProject(next === PROJECT_ALL ? null : next)}
                />
                <UsageHeatLegend />
              </div>
              {heatReport === null && heatPending && (
                <p className={styles.stateText}>{t("settings.usage.loading")}</p>
              )}
              {heatReport === null && !heatPending && (
                <p className={styles.stateText}>{t("settings.usage.error")}</p>
              )}
              {heatReport !== null && (
                <div className={heatPending ? styles.bodyPending : styles.body}>
                  <UsageHeatmap report={heatReport} />
                </div>
              )}
            </SettingsSection>
          ) : (
            <SettingsSection title={t("settings.usage.trend")}>
              {granularity === "month" && (
                <p className={styles.granularityHint}>{t("settings.usage.trend.monthly")}</p>
              )}
              <div className={styles.chart}>
                <div className={styles.bars}>
                  {chartSlices.map((slice, index) => {
                    const total = slice.totalTokens;
                    // 补零的零用量桶不挂浮层与读屏标注，避免满屏「0」噪声
                    if (total <= 0) {
                      return <div key={slice.key} className={styles.barSlot} />;
                    }
                    const inputH = ((total - slice.output) / maxTotal) * 100;
                    const outputH = (slice.output / maxTotal) * 100;
                    // 悬浮快览走自绘 CSS tooltip：无边框窗口（Windows）原生 title 不显示
                    const label = sliceLabel(slice.key, granularity);
                    const input = formatTokens(slice.input + slice.cacheRead + slice.cacheWrite);
                    const output = formatTokens(slice.output);
                    const cache = formatTokens(slice.cacheRead + slice.cacheWrite);
                    const title = t("settings.usage.trendTooltip", {
                      label,
                      input,
                      output,
                      cache,
                    });
                    return (
                      <div key={slice.key} className={styles.barSlot} role="img" aria-label={title}>
                        <span
                          role="tooltip"
                          className={styles.slotTip}
                          data-tip-align={tipAlignAttr(index, chartSlices.length)}
                        >
                          <span className={styles.tipLabel}>{label}</span>
                          <span className={styles.tipRow}>
                            <i className={`${styles.tipDot} ${styles.tipDotInput}`} />
                            {t("settings.usage.input")} {input}
                          </span>
                          <span className={styles.tipRow}>
                            <i className={`${styles.tipDot} ${styles.tipDotOutput}`} />
                            {t("settings.usage.output")} {output}
                          </span>
                          <span className={styles.tipRow}>
                            <i className={`${styles.tipDot} ${styles.tipDotCache}`} />
                            {t("settings.usage.cache")} {cache}
                          </span>
                        </span>
                        {inputH > 0 && (
                          <span className={styles.segInput} style={{ height: `${inputH}%` }} />
                        )}
                        {outputH > 0 && (
                          <span className={styles.segOutput} style={{ height: `${outputH}%` }} />
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className={styles.axis}>
                  <span>{axisLabel(chartSlices[0]?.key, granularity)}</span>
                  <span className={styles.legend}>
                    <i className={styles.dotInput} />
                    {t("settings.usage.input")}
                    <i className={styles.dotOutput} />
                    {t("settings.usage.output")}
                  </span>
                  <span>{axisLabel(chartSlices.at(-1)?.key, granularity)}</span>
                </div>
              </div>
            </SettingsSection>
          )}

          {scope === "all" && (
            <SettingsSection title={t("settings.usage.bySource")}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("settings.usage.source")}</th>
                    <th className={styles.num}>{t("settings.usage.tokens")}</th>
                    <th className={styles.num}>{t("settings.usage.input")}</th>
                    <th className={styles.num}>{t("settings.usage.output")}</th>
                    <th className={styles.num}>{t("settings.usage.cache")}</th>
                    <th className={styles.num}>{t("settings.usage.cost")}</th>
                    <th className={styles.num}>{t("settings.usage.records")}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.bySource.map((row) => (
                    <tr key={row.source}>
                      <td className={styles.modelCell}>{t(SOURCE_LABEL_KEYS[row.source])}</td>
                      <td className={styles.num}>{formatTokens(row.totalTokens)}</td>
                      <td className={styles.num}>{formatTokens(row.input)}</td>
                      <td className={styles.num}>{formatTokens(row.output)}</td>
                      <td className={styles.num}>{formatTokens(row.cacheRead + row.cacheWrite)}</td>
                      <td
                        className={styles.num}
                        title={row.cost > 0 ? undefined : t("settings.usage.costUnreported")}
                      >
                        {formatCost(row.cost)}
                      </td>
                      <td className={styles.num}>{row.records}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </SettingsSection>
          )}

          <SettingsSection title={t("settings.usage.byProject")}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("settings.usage.project")}</th>
                  <th className={styles.num}>{t("settings.usage.tokens")}</th>
                  <th className={styles.num}>{t("settings.usage.input")}</th>
                  <th className={styles.num}>{t("settings.usage.output")}</th>
                  <th className={styles.num}>{t("settings.usage.cache")}</th>
                  <th className={styles.num}>{t("settings.usage.cost")}</th>
                  <th className={styles.num}>{t("settings.usage.sessions")}</th>
                </tr>
              </thead>
              <tbody>
                {report.byProject.map((row) => (
                  <tr key={row.key}>
                    <td
                      className={styles.modelCell}
                      title={row.cwd ?? t("settings.usage.project.noCwd", { dir: row.name })}
                    >
                      {row.name}
                    </td>
                    <td className={styles.num}>{formatTokens(row.totalTokens)}</td>
                    <td className={styles.num}>{formatTokens(row.input)}</td>
                    <td className={styles.num}>{formatTokens(row.output)}</td>
                    <td
                      className={styles.num}
                      title={`${t("settings.usage.cacheRead")} ${row.cacheRead} / ${t("settings.usage.cacheWrite")} ${row.cacheWrite}`}
                    >
                      {formatTokens(row.cacheRead + row.cacheWrite)}
                    </td>
                    <td
                      className={styles.num}
                      title={row.cost > 0 ? undefined : t("settings.usage.costUnreported")}
                    >
                      {formatCost(row.cost)}
                    </td>
                    <td className={styles.num}>{row.sessions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </SettingsSection>

          <SettingsSection title={t("settings.usage.byModel")}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("settings.usage.model")}</th>
                  <th className={styles.num}>{t("settings.usage.tokens")}</th>
                  <th className={styles.num}>{t("settings.usage.input")}</th>
                  <th className={styles.num}>{t("settings.usage.output")}</th>
                  <th className={styles.num}>{t("settings.usage.cache")}</th>
                  <th className={styles.num}>{t("settings.usage.cost")}</th>
                  <th className={styles.num}>{t("settings.usage.sessions")}</th>
                </tr>
              </thead>
              <tbody>
                {report.byModel.map((row) => {
                  const cacheTotal = row.cacheRead + row.cacheWrite;
                  return (
                    <tr key={JSON.stringify([row.unknownModel, row.provider, row.modelId])}>
                      <td className={styles.modelCell}>
                        {modelLabel(row, t("settings.usage.model.unknownSource"))}
                      </td>
                      <td className={styles.num}>{formatTokens(row.totalTokens)}</td>
                      <td className={styles.num}>{formatTokens(row.input)}</td>
                      <td className={styles.num}>{formatTokens(row.output)}</td>
                      <td
                        className={styles.num}
                        title={`${t("settings.usage.cacheRead")} ${row.cacheRead} / ${t("settings.usage.cacheWrite")} ${row.cacheWrite}`}
                      >
                        {formatTokens(cacheTotal)}
                      </td>
                      <td
                        className={styles.num}
                        title={row.cost > 0 ? undefined : t("settings.usage.costUnreported")}
                      >
                        {formatCost(row.cost)}
                      </td>
                      <td className={styles.num}>{row.sessions}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </SettingsSection>

          <p className={styles.footnote}>{t("settings.usage.dataSource")}</p>
          <p className={styles.footnote}>{t("settings.usage.accountingNote")}</p>
        </div>
      )}
    </div>
  );
}
