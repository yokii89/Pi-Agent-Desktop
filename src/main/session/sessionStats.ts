import type { PiSessionStats } from "../../shared/ipc";

function isValue(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** 保留 pi 的独立累计值，避免缺少上下文窗口或压缩后估算不可用时一并丢失。 */
export function mapSessionStats(data: unknown): PiSessionStats {
  const raw = record(data);
  const stats: PiSessionStats = {};
  if (isValue(raw.cost)) stats.cost = raw.cost;
  const tokens = record(raw.tokens);
  if (isValue(tokens.total)) {
    stats.tokens = { total: tokens.total };
    for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) {
      if (isValue(tokens[key])) stats.tokens[key] = tokens[key];
    }
  }
  const usage = record(raw.contextUsage);
  if (isValue(usage.contextWindow) && usage.contextWindow > 0) {
    stats.contextUsage = {
      contextWindow: usage.contextWindow,
      tokens: isValue(usage.tokens) ? usage.tokens : null,
      percent: isValue(usage.percent) ? usage.percent : null,
    };
  }
  return stats;
}
