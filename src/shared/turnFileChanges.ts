import type { GitChangeStatus } from "./ipc";

/** 固定轮前/轮末内容差量；与可撤销的易失快照分开保存。 */
export interface TurnFileChanges {
  anchor: string;
  /** 同一次采样最后的工具调用，历史重建时可跨过中途交付的插话。 */
  endAnchor?: string;
  cwd: string;
  repoRoot: string | null;
  status: "ready" | "unavailable" | "ambiguous";
  reason?: "snapshot" | "overlap" | "lateBaseline" | "notRepo";
  files: {
    path: string;
    status: GitChangeStatus;
    additions: number | null;
    deletions: number | null;
  }[];
}

export interface SavedTurnFileChanges {
  sessionFile: string;
  summary: TurnFileChanges;
}

/** 只保存统计和路径，不保存正文、diff 或依赖 Git GC 保留的对象标识。 */
export const TURN_FILE_CHANGES_LIMITS = { turns: 200, files: 2000, bytes: 1024 * 1024 } as const;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 32768;
}

function stat(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

/** 读盘与 IPC 共用校验；超预算整轮丢弃，不能把截断的文件表冒充完整统计。 */
export function normalizeTurnFileChangesHistory(value: unknown): SavedTurnFileChanges[] {
  if (!Array.isArray(value)) return [];
  const result: SavedTurnFileChanges[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (const raw of value) {
    if (result.length >= TURN_FILE_CHANGES_LIMITS.turns) break;
    const item = record(raw);
    const summary = record(item?.summary);
    if (!item || !summary || !text(item.sessionFile) || !text(summary.anchor) || !text(summary.cwd))
      continue;
    if (summary.endAnchor !== undefined && !text(summary.endAnchor)) continue;
    if (summary.repoRoot !== null && !text(summary.repoRoot)) continue;
    if (!["ready", "unavailable", "ambiguous"].includes(String(summary.status))) continue;
    if (
      summary.reason !== undefined &&
      !["snapshot", "overlap", "lateBaseline", "notRepo"].includes(String(summary.reason))
    )
      continue;
    if (!Array.isArray(summary.files) || summary.files.length > TURN_FILE_CHANGES_LIMITS.files)
      continue;
    const files: TurnFileChanges["files"] = [];
    for (const rawFile of summary.files) {
      const file = record(rawFile);
      if (!file || !text(file.path) || !stat(file.additions) || !stat(file.deletions)) break;
      if (
        !["added", "modified", "deleted", "renamed", "copied", "conflicted", "untracked"].includes(
          String(file.status),
        )
      )
        break;
      files.push({
        path: file.path,
        status: file.status as GitChangeStatus,
        additions: file.additions,
        deletions: file.deletions,
      });
    }
    if (files.length !== summary.files.length) continue;
    if (summary.status === "ready" && !text(summary.repoRoot)) continue;
    const clean: SavedTurnFileChanges = {
      sessionFile: item.sessionFile,
      summary: {
        anchor: summary.anchor,
        ...(typeof summary.endAnchor === "string" ? { endAnchor: summary.endAnchor } : {}),
        cwd: summary.cwd,
        repoRoot: summary.repoRoot as string | null,
        status: summary.status as TurnFileChanges["status"],
        ...(summary.reason ? { reason: summary.reason as TurnFileChanges["reason"] } : {}),
        files: summary.status === "ready" ? files : [],
      },
    };
    const key = `${item.sessionFile.replace(/\\/g, "/").toLowerCase()}\0${summary.anchor}`;
    if (seen.has(key)) continue;
    const size = new TextEncoder().encode(JSON.stringify(clean)).length;
    if (bytes + size > TURN_FILE_CHANGES_LIMITS.bytes) continue;
    bytes += size;
    seen.add(key);
    result.push(clean);
  }
  return result;
}
