import { createHash } from "node:crypto";
import { t } from "../../shared/i18n";
import type { GitCommit, GitLogRequest, GitLogResponse, GitLogResult } from "../../shared/ipc";
import { getAuthMeta, readToken } from "../github/authStore";
import { fetchGitHubAuthorAvatars, parseGitHubRepo } from "./gitAvatar";

const DEFAULT_LOG_MAX = 200;
const HARD_LOG_MAX = 1000;
const CACHE_LIMIT = 6;
const AVATAR_RETRY_MS = 5 * 60_000;

type RunGit = (
  cwd: string,
  args: string[],
  options?: { input?: string; allowedExitCodes?: number[] },
) => Promise<string>;

interface Snapshot {
  revision: number;
  data: GitLogResult;
  signature: string;
  replacements: string;
  avatarSource: string | null;
  retryAt: number;
}

/** --all 还包含其他工作树的 detached HEAD；仅比较当前 HEAD 会漏掉其他分支及同提交切换分支。 */
async function probe(root: string, git: RunGit) {
  const [head, refs, worktrees] = await Promise.all([
    git(
      root,
      [
        "rev-parse",
        "--is-shallow-repository",
        "--symbolic-full-name",
        "--verify",
        "--quiet",
        "HEAD",
      ],
      {
        allowedExitCodes: [1],
      },
    ),
    git(root, ["show-ref", "--head"], { allowedExitCodes: [1] }),
    git(root, ["worktree", "list", "--porcelain"]),
  ]);
  const [shallow, branch] = head.trim().split(/\r?\n/);
  const lines = refs.trim().split(/\r?\n/);
  return {
    lines,
    headOid: lines.find((line) => line.endsWith(" HEAD"))?.split(" ")[0],
    currentBranch: branch?.startsWith("refs/heads/") ? branch.slice("refs/heads/".length) : null,
    // 加深浅克隆时 refs 可能不变，但父边及可达窗口会变。replace 甚至能改变同 OID 的正文。
    shallow: shallow === "true",
    replacements: lines.filter((line) => line.includes(" refs/replace/")).join("\n"),
    signature: createHash("sha256").update(head).update(refs).update(worktrees).digest("hex"),
  };
}

type GraphState = Awaited<ReturnType<typeof probe>>;

/** 从 show-ref 的完整名派生本地分支，移动和删除分支时不能沿用旧提交上的装饰。 */
function branchRefs(lines: string[]) {
  const refs = new Map<string, string[]>();
  for (const line of lines) {
    const [oid, name] = line.split(" ");
    if (!name?.startsWith("refs/heads/")) continue;
    const names = refs.get(oid) ?? [];
    names.push(name.slice("refs/heads/".length));
    refs.set(oid, names);
  }
  return refs;
}

/** 冷读一次拿齐窗口；热读只按本次 rev-list 给出的缺失 OID 补详情，避免 Windows 命令行长度限制。 */
async function readCommits(git: RunGit, root: string, range: string[], missing?: string[]) {
  const output = await git(
    root,
    [
      "log",
      ...(missing ? ["--no-walk=unsorted", "--stdin"] : range),
      "--no-show-signature",
      "--no-decorate",
      "-z",
      "--format=%H%x00%h%x00%P%x00%an%x00%ae%x00%at%x00%s",
    ],
    missing ? { input: `${missing.join("\n")}\n` } : undefined,
  );
  const fields = output.split("\0");
  if ((fields.length - 1) % 7 !== 0) throw new Error(t("context.graph.readFailed"));
  const commits: GitCommit[] = [];
  for (let i = 0; i < fields.length - 1; i += 7) {
    const [oid, shortOid, parents, authorName, authorEmail, time, subject] = fields.slice(i, i + 7);
    commits.push({
      oid,
      shortOid,
      parentOids: parents ? parents.split(" ") : [],
      authorName,
      authorEmail,
      authorTime: Number(time) || 0,
      subject,
      avatarDataUrl: null,
      refs: [],
      isHead: false,
      isCurrentBranchTip: false,
    });
  }
  return commits;
}

/** 不能用 oldHead..HEAD 拼接：--all 的归并顺序、可达集合以及窗口尾部都可能变化。 */
async function readWindow(
  git: RunGit,
  root: string,
  maxCount: number,
  state: GraphState,
  previous?: GitLogResult,
): Promise<GitLogResult> {
  const range = ["--all", "--date-order", `--max-count=${maxCount + 1}`];
  const { currentBranch } = state;
  const labels = branchRefs(state.lines);
  let commits: GitCommit[];
  let truncated: boolean;
  if (!previous) {
    commits = await readCommits(git, root, range);
    truncated = commits.length > maxCount;
    commits = commits.slice(0, maxCount);
  } else {
    // 只核对拓扑，不重读作者、时间和标题。浅克隆加深时旧提交的父边也会变化。
    const out = await git(root, ["rev-list", ...range, "--parents"]);
    const lines = out.trim().split(/\r?\n/).filter(Boolean);
    truncated = lines.length > maxCount;
    const index = lines.slice(0, maxCount).map((line) => line.split(" "));
    const cached = new Map(previous.commits.map((commit) => [commit.oid, commit]));
    const missing = index.map(([oid]) => oid).filter((oid) => !cached.has(oid));
    if (missing.length) {
      const added = await readCommits(git, root, range, missing);
      for (const commit of added) cached.set(commit.oid, commit);
    }
    commits = index.map(([oid, ...parentOids]) => {
      const commit = cached.get(oid);
      if (!commit) throw new Error(t("context.graph.readFailed"));
      return commit.parentOids.join(" ") === parentOids.join(" ")
        ? commit
        : { ...commit, parentOids };
    });
  }
  commits = commits.map((commit) => {
    const refs = labels.get(commit.oid) ?? [];
    const isHead = commit.oid === state.headOid;
    const isCurrentBranchTip = isHead && !!currentBranch;
    if (
      commit.isHead === isHead &&
      commit.isCurrentBranchTip === isCurrentBranchTip &&
      commit.refs.join("\0") === refs.join("\0")
    )
      return commit;
    return { ...commit, refs, isHead, isCurrentBranchTip };
  });
  return { repoRoot: root, commits, truncated, currentBranch };
}

async function avatarContext(root: string, git: RunGit) {
  const token = readToken();
  if (!token) return null;
  const remotes = await git(root, ["remote", "-v"]).catch(() => "");
  const fetchUrls = remotes.split(/\r?\n/).filter((line) => line.endsWith(" (fetch)"));
  const origin = fetchUrls.find((line) => line.startsWith("origin\t"));
  for (const line of origin ? [origin, ...fetchUrls] : fetchUrls) {
    const repo = parseGitHubRepo(line.slice(line.indexOf("\t") + 1, -" (fetch)".length));
    if (repo)
      return { ...repo, token, key: `${getAuthMeta().profile?.id}:${repo.owner}/${repo.repo}` };
  }
  return null;
}

/** 同一来源复用已解析的作者。未匹配或网络失败的邮箱短暂退避，不让每次刷新重拉 GitHub 提交页。 */
async function enrichAvatars(
  context: Awaited<ReturnType<typeof avatarContext>>,
  data: GitLogResult,
  previous?: Snapshot,
): Promise<number> {
  if (!context) return Infinity;
  const email = (commit: GitCommit) => commit.authorEmail.trim().toLowerCase();
  const known = new Map(
    previous?.data.commits.map((commit) => [email(commit), commit.avatarDataUrl]),
  );
  const retry = previous && Date.now() >= previous.retryAt;
  const wanted = [...new Set(data.commits.map(email))].filter(
    (key) => key && !known.get(key) && (retry || !known.has(key)),
  );
  if (wanted.length) {
    const { token, owner, repo } = context;
    const avatars = await fetchGitHubAuthorAvatars({ token, owner, repo, emails: wanted }).catch(
      () => null,
    );
    for (const [key, url] of avatars ?? []) known.set(key, url);
  }
  let incomplete = false;
  data.commits = data.commits.map((commit) => {
    const key = email(commit);
    const url = known.get(key);
    if (key && !url) incomplete = true;
    return url && url !== commit.avatarDataUrl ? { ...commit, avatarDataUrl: url } : commit;
  });
  if (!incomplete) return Infinity;
  return Math.min(retry ? Infinity : (previous?.retryAt ?? Infinity), Date.now() + AVATAR_RETRY_MS);
}

/** 旧版/过期基线只接收全量。行号只在明确匹配的快照中有意义，不能跨仓库复用。 */
function reply(
  baseRevision: number | undefined,
  next: Snapshot,
  previous?: Snapshot,
): GitLogResponse {
  const { revision, data } = next;
  if (!previous || previous.revision !== baseRevision) return { kind: "full", revision, data };
  if (baseRevision === revision) return { kind: "unchanged", revision };
  const positions = new Map(previous.data.commits.map((commit, i) => [commit, i]));
  const rows = data.commits.map((commit) => positions.get(commit) ?? commit);
  return {
    kind: "delta",
    revision,
    baseRevision,
    rows,
    truncated: data.truncated,
    currentBranch: data.currentBranch,
  };
}

/** 每个工作树、窗口大小独立保留一份只读基线；渲染进程重载或缓存淘汰后允许重新同步。 */
export function createGitLogReader(
  resolveRoot: (cwd: string) => Promise<string | null>,
  git: RunGit,
) {
  const cache = new Map<string, Snapshot>();
  let revision = 0;
  return async (req: GitLogRequest): Promise<GitLogResponse> => {
    const repoRoot = await resolveRoot(req.cwd);
    const state = repoRoot ? await probe(repoRoot, git) : null;
    if (!repoRoot || !state?.headOid) {
      return {
        kind: "full",
        revision: ++revision,
        data: { repoRoot, commits: [], truncated: false, currentBranch: null },
      };
    }
    const maxCount = Math.min(
      HARD_LOG_MAX,
      Math.max(1, Math.floor(req.maxCount ?? DEFAULT_LOG_MAX)),
    );
    const key = `${repoRoot}\0${maxCount}`;
    const context = await avatarContext(repoRoot, git);
    const avatarSource = context?.key ?? null;
    const cached = cache.get(key);
    const previous =
      cached?.avatarSource === avatarSource && cached.replacements === state.replacements
        ? cached
        : undefined;
    const unchanged = previous && !state.shallow && state.signature === previous.signature;
    let next: Snapshot;
    if (previous && unchanged && Date.now() < previous.retryAt) {
      next = previous;
    } else {
      const data = unchanged
        ? { ...previous.data }
        : await readWindow(git, repoRoot, maxCount, state, previous?.data);
      const retryAt = await enrichAvatars(context, data, previous);
      // 例如仅新建一个指向可见提交的标签：探测结果变了，但可见投影没有变。
      const same =
        previous &&
        previous.data.currentBranch === data.currentBranch &&
        previous.data.truncated === data.truncated &&
        previous.data.commits.length === data.commits.length &&
        data.commits.every((commit, i) => commit === previous.data.commits[i]);
      next = {
        data: same ? previous.data : data,
        revision: same ? previous.revision : ++revision,
        avatarSource,
        retryAt,
        signature: state.signature,
        replacements: state.replacements,
      };
    }
    cache.delete(key);
    cache.set(key, next);
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value ?? "");
    return reply(req.baseRevision, next, previous);
  };
}
