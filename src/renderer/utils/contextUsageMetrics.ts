import type { PiUsage } from "../../shared/ipc";
import type { AssistantEntry, SessionEntry } from "../stores/sessionTranscript";

export interface MeasuredRequest {
  id: string;
  output: number;
  durationMs: number;
  firstTokenMs: number;
  tokensPerSecond: number;
}

/** 只对有完整实时边界的请求计算速度，历史消息时间戳不代表生成耗时。 */
export function measureRequest(entry: AssistantEntry): MeasuredRequest | null {
  if (
    !entry.usage ||
    entry.usage.output <= 0 ||
    entry.startedAt == null ||
    entry.firstTokenAt == null ||
    entry.at == null ||
    entry.firstTokenAt < entry.startedAt ||
    entry.at <= entry.firstTokenAt
  ) {
    return null;
  }
  const durationMs = entry.at - entry.firstTokenAt;
  return {
    id: entry.id,
    output: entry.usage.output,
    durationMs,
    firstTokenMs: entry.firstTokenAt - entry.startedAt,
    tokensPerSecond: (entry.usage.output * 1000) / durationMs,
  };
}

function averageSpeed(requests: MeasuredRequest[]): number | null {
  if (requests.length === 0) return null;
  const output = requests.reduce((sum, request) => sum + request.output, 0);
  const duration = requests.reduce((sum, request) => sum + request.durationMs, 0);
  return (output * 1000) / duration;
}

/** 派生最近请求的缓存与实测速度；输入口径包含未缓存输入、缓存读取和缓存写入。 */
export function deriveContextUsageMetrics(entries: SessionEntry[]) {
  let latestUsage: PiUsage | null = null;
  let lastRequestAt: number | null = null;
  const measured: MeasuredRequest[] = [];
  let turnMeasured: MeasuredRequest[] = [];
  for (const entry of entries) {
    if (entry.kind === "user" && !entry.continuesTurn) turnMeasured = [];
    if (entry.kind !== "assistant" || !entry.usage) continue;
    latestUsage = entry.usage;
    lastRequestAt = entry.startedAt ?? entry.at ?? null;
    const request = measureRequest(entry);
    if (request) {
      measured.push(request);
      turnMeasured.push(request);
    }
  }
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
    latest: measured.at(-1) ?? null,
    recent: measured.slice(-12),
    turnSpeed: averageSpeed(turnMeasured),
    sessionSpeed: averageSpeed(measured),
  };
}
