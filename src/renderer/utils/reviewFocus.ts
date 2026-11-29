import type { GitChange } from "../../shared/ipc";
import { type EditsPathOrigin, resolveEditsPath } from "./editsFilePaths";
import { isAbsolutePath, normalizePathKey, stripLineCol } from "./fileOpen";

/** 命中来源：决定审查面板该切到哪个筛选口径（本轮改动 / 全部改动）。 */
export type ChangeFocusSource = "lastRound" | "all";

export interface ChangeFocusHit {
  change: GitChange;
  source: ChangeFocusSource;
}

/**
 * 把会话区（本轮编辑汇总卡等）展示的文件路径匹配到审查的变更条目。
 *
 * 已知来源只匹配该来源解析出的目标；绝对路径始终以自身为准。
 * 旧调用未提供来源时，仅允许 repo/cwd 解释中唯一的命中，不按条目顺序猜测。
 * rename/copy 的原路径也算命中，否则点开改名前的路径会查无此项。
 */
export function findChangeFocus(
  rawPath: string,
  lastRound: GitChange[],
  changes: GitChange[],
  repoRoot: string | null,
  cwd: string | null,
  origin?: EditsPathOrigin,
): ChangeFocusHit | null {
  const origins: EditsPathOrigin[] = origin ? [origin] : ["repo", "cwd"];
  const keys = new Set<string>();
  for (const candidateOrigin of origins) {
    const path = resolveEditsPath(rawPath, candidateOrigin, repoRoot, cwd);
    const norm = normalizePathKey(stripLineCol(path));
    const key = isAbsolutePath(norm)
      ? stripRoot(norm, repoRoot)
      : candidateOrigin === "repo"
        ? norm
        : null;
    if (key) keys.add(key);
  }

  let hit: ChangeFocusHit | null = null;
  for (const key of keys) {
    const candidate = scanList(lastRound, key, "lastRound") ?? scanList(changes, key, "all");
    if (!candidate) continue;
    if (hit) return null;
    hit = candidate;
  }
  return hit;
}

/** 在变更列表里匹配唯一目标，保留同文件 lastRound 优先及 rename 原路径语义。 */
function scanList(
  list: GitChange[],
  key: string,
  source: ChangeFocusSource,
): ChangeFocusHit | null {
  for (const change of list) {
    if (key === normalizePathKey(change.path)) return { change, source };
    if (change.oldPath && key === normalizePathKey(change.oldPath)) return { change, source };
  }
  return null;
}

/** 剥掉根前缀得到相对路径；不在该根下则返回 null。 */
function stripRoot(absPath: string, root: string | null): string | null {
  if (!root) return null;
  const base = normalizePathKey(resolveEditsPath(root, "repo", null, null)).replace(/\/+$/, "");
  if (!isAbsolutePath(root) || !absPath.startsWith(`${base}/`)) return null;
  return absPath.slice(base.length + 1) || null;
}
