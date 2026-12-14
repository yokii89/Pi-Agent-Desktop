import type { PiUsage } from "../../shared/ipc";
import {
  pickUsageGranularity,
  type UsageDaySlice,
  type UsageGranularity,
  type UsageModelSlice,
  type UsageProject,
  type UsageProjectDaySlice,
  type UsageProjectSlice,
  type UsageReport,
  type UsageScope,
  type UsageSource,
  type UsageSourceSlice,
  type UsageTotals,
  usageBucketKey,
} from "../../shared/usage";

/**
 * 用量纯聚合（无 IO，可被 vitest 直接覆盖）：
 * 项目/时间过滤 → 时间分桶 → 模型与项目分组。IO 与缓存见 usageScanner.ts。
 */

/** 单条计入统计的原始用量记录。 */
export interface UsageEntry {
  /** 记录时间（Unix ms）；磁盘缺失时回退文件 mtime。 */
  ts: number;
  usage: PiUsage;
  source: UsageSource;
  provider: string | null;
  model: string | null;
}

/** 单个会话文件扫描出的用量（聚合输入）。 */
export interface FileUsage {
  file: string;
  /** 项目归属（JSONL 头部 cwd，缺失时按会话目录名兜底），见 shared/usage resolveUsageProject。 */
  project: UsageProject;
  entries: UsageEntry[];
}

/** 聚合选项：granularity 覆盖分桶粒度（热力图固定 day）；project 按归属键过滤文件。 */
export interface AggregateUsageOptions {
  granularity?: UsageGranularity | null;
  project?: string | null;
  scope?: UsageScope;
}

interface BucketAcc {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost: number;
}

interface DayBucket extends BucketAcc {
  assistantOutput: number;
}

function emptyBucket(): BucketAcc {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: 0,
  };
}

function emptyDayBucket(): DayBucket {
  return { ...emptyBucket(), assistantOutput: 0 };
}

function addEntry(bucket: BucketAcc, entry: UsageEntry): void {
  bucket.input += entry.usage.input;
  bucket.output += entry.usage.output;
  bucket.cacheRead += entry.usage.cacheRead;
  bucket.cacheWrite += entry.usage.cacheWrite;
  bucket.totalTokens += entry.usage.totalTokens;
  bucket.cost += entry.usage.cost?.total ?? 0;
}

/** 未知 provider/model 在明细表中的兼容占位。 */
export const USAGE_UNKNOWN = "unknown";

/**
 * 文件级用量 → 报表。项目过滤发生在文件级；时间过滤发生在记录级。
 * assistant 范围只选 assistant message；all 范围按原始 JSONL 记录逐条计数。
 */
export function aggregateUsage(
  files: FileUsage[],
  since: number | null,
  nowMs: number,
  options: AggregateUsageOptions = {},
): UsageReport {
  const scope: UsageScope = options.scope === "all" ? "all" : "assistant";
  const scoped =
    options.project == null ? files : files.filter((f) => f.project.key === options.project);

  // 先按统计范围与 since 过滤，再确定所有桶共用的时间粒度。
  const filtered: FileUsage[] = [];
  let earliestTs = Number.POSITIVE_INFINITY;
  for (const file of scoped) {
    const entries = file.entries.filter(
      (entry) =>
        (scope === "all" || entry.source === "assistant") && (since === null || entry.ts >= since),
    );
    if (entries.length === 0) continue;
    for (const entry of entries) {
      if (entry.ts < earliestTs) earliestTs = entry.ts;
    }
    filtered.push({ file: file.file, project: file.project, entries });
  }

  const granularity: UsageGranularity =
    options.granularity ??
    (since !== null
      ? pickUsageGranularity(since, nowMs)
      : Number.isFinite(earliestTs)
        ? pickUsageGranularity(earliestTs, nowMs)
        : "day");

  // 第二遍：固定粒度下聚合
  const totals: UsageTotals = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: 0,
    sessions: 0,
    records: 0,
    assistantMessages: 0,
  };
  const dayBuckets = new Map<string, DayBucket>();
  const dayFileSets = new Map<string, Set<string>>();
  interface ModelBucket extends BucketAcc {
    provider: string;
    modelId: string;
    unknownModel: boolean;
    sessions: number;
  }
  const modelBuckets = new Map<string, ModelBucket>();
  const sourceBuckets = new Map<UsageSource, UsageSourceSlice>();
  interface ProjectBucket extends BucketAcc {
    project: UsageProject;
    sessions: number;
  }
  const projectBuckets = new Map<string, ProjectBucket>();
  const projectDayBuckets = new Map<string, Map<string, BucketAcc>>();

  const SOURCE_ORDER: readonly UsageSource[] = [
    "assistant",
    "tool",
    "cache_warm",
    "other_usage",
    "compaction",
    "branch_summary",
  ];

  for (const file of filtered) {
    totals.sessions += 1;
    totals.records += file.entries.length;
    totals.assistantMessages += file.entries.filter((entry) => entry.source === "assistant").length;
    let projectBucket = projectBuckets.get(file.project.key);
    if (!projectBucket) {
      projectBucket = { ...emptyBucket(), project: file.project, sessions: 0 };
      projectBuckets.set(file.project.key, projectBucket);
    }
    projectBucket.sessions += 1;
    const fileModels = new Set<string>();
    for (const entry of file.entries) {
      addEntry(totals, entry);
      addEntry(projectBucket, entry);

      const dayKey = usageBucketKey(entry.ts, granularity);
      const dayBucket = dayBuckets.get(dayKey) ?? emptyDayBucket();
      addEntry(dayBucket, entry);
      if (entry.source === "assistant") dayBucket.assistantOutput += entry.usage.output;
      dayBuckets.set(dayKey, dayBucket);
      let dayFiles = dayFileSets.get(dayKey);
      if (!dayFiles) {
        dayFiles = new Set();
        dayFileSets.set(dayKey, dayFiles);
      }
      dayFiles.add(file.file);

      let perProject = projectDayBuckets.get(dayKey);
      if (!perProject) {
        perProject = new Map();
        projectDayBuckets.set(dayKey, perProject);
      }
      const projectDayBucket = perProject.get(file.project.key) ?? emptyBucket();
      addEntry(projectDayBucket, entry);
      perProject.set(file.project.key, projectDayBucket);

      const sourceBucket =
        sourceBuckets.get(entry.source) ??
        ({ source: entry.source, ...emptyBucket(), records: 0 } satisfies UsageSourceSlice);
      addEntry(sourceBucket, entry);
      sourceBucket.records += 1;
      sourceBuckets.set(entry.source, sourceBucket);

      const hasModel = Boolean(entry.provider?.trim() && entry.model?.trim());
      const provider = hasModel ? (entry.provider as string) : USAGE_UNKNOWN;
      const modelId = hasModel ? (entry.model as string) : USAGE_UNKNOWN;
      const modelKey = JSON.stringify([hasModel, provider, modelId]);
      let modelBucket = modelBuckets.get(modelKey);
      if (!modelBucket) {
        modelBucket = {
          ...emptyBucket(),
          provider,
          modelId,
          unknownModel: !hasModel,
          sessions: 0,
        };
        modelBuckets.set(modelKey, modelBucket);
      }
      addEntry(modelBucket, entry);
      if (!fileModels.has(modelKey)) {
        fileModels.add(modelKey);
        modelBucket.sessions += 1;
      }
    }
  }

  const byDay: UsageDaySlice[] = [...dayBuckets.entries()]
    .map(([key, bucket]) => ({
      key,
      input: bucket.input,
      output: bucket.output,
      cacheRead: bucket.cacheRead,
      cacheWrite: bucket.cacheWrite,
      totalTokens: bucket.totalTokens,
      cost: bucket.cost,
      assistantOutput: bucket.assistantOutput,
      sessions: dayFileSets.get(key)?.size ?? 0,
    }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const byProject: UsageProjectSlice[] = [...projectBuckets.values()]
    .map((bucket) => ({
      key: bucket.project.key,
      cwd: bucket.project.cwd,
      name: bucket.project.name,
      input: bucket.input,
      output: bucket.output,
      cacheRead: bucket.cacheRead,
      cacheWrite: bucket.cacheWrite,
      totalTokens: bucket.totalTokens,
      cost: bucket.cost,
      sessions: bucket.sessions,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);
  const byProjectDay: UsageProjectDaySlice[] = [...projectDayBuckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .flatMap(([key, perProject]) =>
      [...perProject.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([project, bucket]) => ({ project, key, ...bucket })),
    );
  const byModel: UsageModelSlice[] = [...modelBuckets.values()]
    .map((bucket) => ({
      provider: bucket.provider,
      modelId: bucket.modelId,
      unknownModel: bucket.unknownModel,
      input: bucket.input,
      output: bucket.output,
      cacheRead: bucket.cacheRead,
      cacheWrite: bucket.cacheWrite,
      totalTokens: bucket.totalTokens,
      cost: bucket.cost,
      sessions: bucket.sessions,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const bySource: UsageSourceSlice[] = SOURCE_ORDER.flatMap((source) => {
    const bucket = sourceBuckets.get(source);
    return bucket ? [bucket] : [];
  });

  return {
    generatedAt: nowMs,
    scope,
    since,
    granularity,
    totals,
    byDay,
    byProject,
    byProjectDay,
    byModel,
    bySource,
  };
}
