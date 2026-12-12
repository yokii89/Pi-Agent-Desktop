import type { GitChangeStatus } from "../../shared/ipc";
import type { EditsFileStat, EditsSummaryEntry } from "../stores/sessionTranscript";
import { isAbsolutePath, normalizePathKey, stripLineCol } from "./fileOpen";

/** Git 统计相对仓库根，工具快照相对会话工作目录。 */
export type EditsPathOrigin = "repo" | "cwd";

export interface DisplayEditsFile extends EditsFileStat {
  openPath: string;
  origin: EditsPathOrigin;
  status?: GitChangeStatus;
}

/** 按唯一来源解析路径；绝对路径不再拼接其他根，定位后缀保留给打开动作。 */
export function resolveEditsPath(
  rawPath: string,
  origin: EditsPathOrigin,
  repoRoot: string | null,
  cwd: string | null,
): string {
  const withoutLoc = stripLineCol(rawPath);
  if (!withoutLoc) return "";
  const location = rawPath.slice(withoutLoc.length);
  const root = origin === "repo" ? repoRoot : cwd;
  const path =
    isAbsolutePath(withoutLoc) || !root ? withoutLoc : `${stripLineCol(root)}/${withoutLoc}`;
  return `${normalizeEditsPath(path)}${location}`;
}

/** 卡片只消费自身固定的轮次结果；不读取当前可撤销范围来覆盖历史。 */
export function resolveDisplayFiles(
  entry: Pick<EditsSummaryEntry, "files" | "git">,
  cwd: string | null,
  repoRoot: string | null,
): DisplayEditsFile[];
/** 旧调用签名保留入口；外部 lastRound 不再覆盖卡片所属轮次。 */
export function resolveDisplayFiles(
  entry: Pick<EditsSummaryEntry, "files" | "git">,
  isLatest: boolean,
  lastRound: { path: string; additions: number | null; deletions: number | null }[],
  cwd: string | null,
  repoRoot: string | null,
): DisplayEditsFile[];
export function resolveDisplayFiles(
  entry: Pick<EditsSummaryEntry, "files" | "git">,
  cwdOrLatest: string | null | boolean,
  repoOrRound:
    | string
    | null
    | { path: string; additions: number | null; deletions: number | null }[],
  legacyCwd?: string | null,
  legacyRepo?: string | null,
): DisplayEditsFile[] {
  const cwd = typeof cwdOrLatest === "boolean" ? (legacyCwd ?? null) : cwdOrLatest;
  const repoRoot =
    typeof cwdOrLatest === "boolean"
      ? (legacyRepo ?? null)
      : typeof repoOrRound === "string"
        ? repoOrRound
        : null;
  const summary = entry.git;
  if (summary?.status === "ready") {
    const seen = new Set<string>();
    return summary.files.flatMap((file) => {
      const display = displayFile(
        { path: file.path, additions: file.additions ?? 0, deletions: file.deletions ?? 0 },
        "repo",
        summary.repoRoot,
        summary.cwd,
      );
      const key = pathKey(display.openPath);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ ...display, status: file.status }];
    });
  }
  const files = new Map<string, DisplayEditsFile>();
  for (const file of entry.files) {
    const display = displayFile(file, "cwd", repoRoot, summary?.cwd ?? cwd);
    const key = pathKey(display.openPath);
    const existing = files.get(key);
    if (existing) {
      existing.additions += display.additions;
      existing.deletions += display.deletions;
    } else files.set(key, display);
  }
  return [...files.values()];
}

function displayFile(
  file: EditsFileStat,
  origin: EditsPathOrigin,
  repoRoot: string | null,
  cwd: string | null,
): DisplayEditsFile {
  const openPath = resolveEditsPath(file.path, origin, repoRoot, cwd);
  const roots = origin === "repo" ? [repoRoot, cwd] : [cwd, repoRoot];
  let path = openPath;
  if (isAbsolutePath(openPath)) {
    for (const root of roots) {
      if (!root) continue;
      const base = normalizeEditsPath(root).replace(/\/+$/, "");
      if (normalizePathKey(openPath).startsWith(`${normalizePathKey(base)}/`)) {
        path = openPath.slice(base.length + 1);
        break;
      }
    }
  }
  return { ...file, path, openPath, origin };
}

function pathKey(path: string): string {
  return normalizePathKey(stripLineCol(path));
}

/** 渲染层无 Node path；归一 . / .. 时保留盘符、POSIX 根与 UNC 共享根。 */
function normalizeEditsPath(rawPath: string): string {
  const path = rawPath.replace(/\\/g, "/");
  const prefix = path.match(/^(?:[a-z]:\/|\/\/|\/)/i)?.[0] ?? "";
  const parts: string[] = [];
  const rootParts = prefix === "//" ? 2 : 0;
  for (const part of path.slice(prefix.length).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length > rootParts && parts.at(-1) !== "..") parts.pop();
      else if (!prefix) parts.push(part);
    } else {
      parts.push(part);
    }
  }
  return `${prefix}${parts.join("/")}`;
}
