import type { EditsFileStat, EditsSummaryEntry } from "../stores/sessionTranscript";
import { isAbsolutePath, normalizePathKey, stripLineCol } from "./fileOpen";

/** Git 统计相对仓库根，工具快照相对会话工作目录。 */
export type EditsPathOrigin = "repo" | "cwd";

export interface DisplayEditsFile extends EditsFileStat {
  openPath: string;
  origin: EditsPathOrigin;
}

type RoundFileStat = {
  path: string;
  additions: number | null;
  deletions: number | null;
};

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

/**
 * 历史卡与最新卡的工具回落共用 cwd 语义；Git 就绪后按绝对目标关联统计，
 * 避免把仓库根与会话子目录里的同名文件当作同一项。
 */
export function resolveDisplayFiles(
  entry: Pick<EditsSummaryEntry, "files">,
  isLatest: boolean,
  lastRound: RoundFileStat[],
  cwd: string | null,
  repoRoot: string | null,
): DisplayEditsFile[] {
  const toolFiles = entry.files.map((file) => displayFile(file, "cwd", repoRoot, cwd));
  if (!isLatest || lastRound.length === 0) return toolFiles;

  const toolByKey = new Map(
    toolFiles
      .filter((file) => isAbsolutePath(file.openPath))
      .map((file) => [pathKey(file.openPath), file]),
  );
  // staged/unstaged 可指向同一文件，沿用 Git 顺序并只展示一项。
  const seen = new Set<string>();
  const files: DisplayEditsFile[] = [];
  for (const change of lastRound) {
    const openPath = resolveEditsPath(change.path, "repo", repoRoot, cwd);
    const key = pathKey(openPath);
    if (seen.has(key)) continue;
    seen.add(key);
    const tool = toolByKey.get(key);
    files.push(
      displayFile(
        {
          path: change.path,
          additions: change.additions ?? tool?.additions ?? 0,
          deletions: change.deletions ?? tool?.deletions ?? 0,
        },
        "repo",
        repoRoot,
        cwd,
      ),
    );
  }
  return files;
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
