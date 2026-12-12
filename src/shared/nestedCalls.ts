import type { PiNestedToolCall, PiNestedToolCalls } from "./ipc";

/** pi 的嵌套调用记录上限（packages/coding-agent/src/core/nested-tool-calls.ts 的 maxCalls）。 */
const MAX_CALLS = 256;

/** 与 pi 的嵌套调用落盘预算对齐，避免恢复历史时扩大载荷。 */
const MAX_ARGUMENT_BYTES_PER_CALL = 8 * 1024;
const MAX_ARGUMENT_BYTES_TOTAL = 32 * 1024;

/** 从 pi 记录中保留调用身份、状态与编辑参数；其他工具参数不跨层保留。 */
export function sanitizeNestedToolCalls(value: unknown): PiNestedToolCalls | null {
  if (!value || typeof value !== "object") return null;
  const record = value as { calls?: unknown; complete?: unknown };
  if (!Array.isArray(record.calls)) return null;
  const calls: PiNestedToolCall[] = [];
  let complete = record.complete !== false;
  let argumentBytes = 0;
  for (const raw of record.calls) {
    if (calls.length >= MAX_CALLS) {
      complete = false;
      break;
    }
    if (!raw || typeof raw !== "object") continue;
    const item = raw as { id?: unknown; name?: unknown; status?: unknown; arguments?: unknown };
    if (typeof item.name !== "string" || item.name.length === 0) continue;
    const call: PiNestedToolCall = { name: item.name };
    if ((item.name === "edit" || item.name === "write") && typeof item.id === "string")
      call.id = item.id;
    if (item.status === "ok" || item.status === "error" || item.status === "unfinished") {
      call.status = item.status;
    }
    if ((item.name === "edit" || item.name === "write") && item.arguments !== undefined) {
      try {
        const json = JSON.stringify(item.arguments);
        const bytes = new TextEncoder().encode(json).length;
        if (
          bytes <= MAX_ARGUMENT_BYTES_PER_CALL &&
          argumentBytes + bytes <= MAX_ARGUMENT_BYTES_TOTAL
        ) {
          call.arguments = JSON.parse(json) as unknown;
          argumentBytes += bytes;
        } else {
          complete = false;
        }
      } catch {
        complete = false;
      }
    }
    calls.push(call);
  }
  if (calls.length === 0 && complete) return null;
  return complete ? { calls } : { calls, complete: false };
}
