import { t } from "../../shared/i18n";
import type { GitLogRequest, GitLogResponse, GitLogResult } from "../../shared/ipc";

const CACHE_LIMIT = 6;

type Query = Omit<GitLogRequest, "baseRevision">;
type ReadLog = (req: GitLogRequest) => Promise<GitLogResponse>;
interface Snapshot {
  revision: number;
  data: GitLogResult;
}
interface Entry {
  snapshot?: Snapshot;
  pending?: Promise<GitLogResult>;
  refreshSeq: number;
}

function merge(base: Snapshot | undefined, response: GitLogResponse): Snapshot | null {
  if (response.kind === "full") return response;
  if (!base) return null;
  if (response.kind === "unchanged") return base.revision === response.revision ? base : null;
  if (base.revision !== response.baseRevision) return null;
  const { revision, rows, truncated, currentBranch } = response;
  const commits = rows.map((row) => (typeof row === "number" ? base.data.commits[row] : row));
  if (commits.some((commit) => !commit)) return null;
  return { revision, data: { repoRoot: base.data.repoRoot, commits, truncated, currentBranch } };
}

/** 停靠、浮窗和页签重挂载共享基线；只保留最近的目录，切换项目不复用其他目录的行号。 */
export function createGitLogCache(read: ReadLog) {
  const entries = new Map<string, Entry>();
  const keyOf = ({ cwd, maxCount }: Query) => `${cwd}\0${maxCount ?? ""}`;

  async function refresh(entry: Entry, query: Query): Promise<GitLogResult> {
    // 挂载共用在途请求；读取途中若用户又手动刷新，完成后基于最新结果再核对一次。
    for (;;) {
      const seq = entry.refreshSeq;
      const base = entry.snapshot;
      try {
        const response = await read({ ...query, baseRevision: base?.revision });
        const snapshot = merge(base, response) ?? merge(undefined, await read(query));
        if (!snapshot) throw new Error(t("context.graph.readFailed"));
        entry.snapshot = snapshot;
        if (seq === entry.refreshSeq) return snapshot.data;
      } catch (error) {
        if (seq === entry.refreshSeq) throw error;
      }
    }
  }

  return {
    peek(query: Query): GitLogResult | null {
      return entries.get(keyOf(query))?.snapshot?.data ?? null;
    },
    load(query: Query, refreshSeq = 0): Promise<GitLogResult> {
      const key = keyOf(query);
      const entry: Entry = entries.get(key) ?? { refreshSeq };
      entries.delete(key);
      entries.set(key, entry);
      if (entries.size > CACHE_LIMIT) entries.delete(entries.keys().next().value ?? "");
      entry.refreshSeq = refreshSeq;
      entry.pending ??= refresh(entry, query).finally(() => {
        entry.pending = undefined;
      });
      return entry.pending;
    },
  };
}
