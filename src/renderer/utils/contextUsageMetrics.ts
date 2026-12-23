import type { PiUsage } from "../../shared/ipc";
import type { AssistantEntry, SessionEntry } from "../stores/sessionTranscript";

export interface MeasuredRequest {
  id: string;
  output: number;
  durationMs: number;
  firstTokenMs: number;
  tokensPerSecond: number;
}

/** 只对有完整实时边界的请求计算速度；分母覆盖首 token 等待和后续生成时间。 */
export function measureRequest(entry: AssistantEntry): MeasuredRequest | null {
  if (
    !entry.usage ||
    entry.usage.output <= 0 ||
    entry.startedAt == null ||
    entry.firstTokenAt == null ||
    entry.at == null ||
    entry.firstTokenAt < entry.startedAt ||
    entry.at <= entry.startedAt ||
    entry.firstTokenAt > entry.at
  ) {
    return null;
  }
  const durationMs = entry.at - entry.startedAt;
  return {
    id: entry.id,
    output: entry.usage.output,
    durationMs,
    firstTokenMs: entry.firstTokenAt - entry.startedAt,
    tokensPerSecond: (entry.usage.output * 1000) / durationMs,
  };
}

function averageSpeed(output: number, duration: number): number | null {
  return duration > 0 ? (output * 1000) / duration : null;
}

/** 派生最近请求的缓存与速度；速度覆盖首 token 等待及生成时间。 */
export function deriveContextUsageMetrics(entries: SessionEntry[]) {
  let latestUsage: PiUsage | null = null;
  let lastRequestAt: number | null = null;
  // 曲线只消费最近 12 次请求；累计速度用标量，避免为整段历史保留计时对象。
  const recent: MeasuredRequest[] = [];
  let measuredCount = 0;
  let latest: MeasuredRequest | null = null;
  let sessionOutput = 0;
  let sessionDuration = 0;
  let turnOutput = 0;
  let turnDuration = 0;
  for (const entry of entries) {
    if (entry.kind === "user" && !entry.continuesTurn) {
      turnOutput = 0;
      turnDuration = 0;
    }
    if (entry.kind !== "assistant" || !entry.usage) continue;
    latestUsage = entry.usage;
    lastRequestAt = entry.startedAt ?? entry.at ?? null;
    const request = measureRequest(entry);
    if (request) {
      latest = request;
      recent[measuredCount % 12] = request;
      measuredCount += 1;
      sessionOutput += request.output;
      sessionDuration += request.durationMs;
      turnOutput += request.output;
      turnDuration += request.durationMs;
    }
  }
  const oldest = measuredCount % 12;
  const promptTokens = latestUsage
    ? latestUsage.input + latestUsage.cacheRead + latestUsage.cacheWrite
    : null;
  return {
    latestUsage,
    lastRequestAt,
    promptTokens,
    cacheHitPercent:
      latestUsage && promptTokens != null && promptTokens > 0
        ? Math.min(100, Math.max(0, (latestUsage.cacheRead / promptTokens) * 100))
        : null,
    latest,
    recent: measuredCount > 12 ? [...recent.slice(oldest), ...recent.slice(0, oldest)] : recent,
    turnSpeed: averageSpeed(turnOutput, turnDuration),
    sessionSpeed: averageSpeed(sessionOutput, sessionDuration),
  };
}
