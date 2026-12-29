import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGitLogCache } from "../../renderer/services/gitLogCache";
import type { GitLogRequest, GitLogResponse } from "../../shared/ipc";
import { readToken } from "../github/authStore";
import { fetchGitHubAuthorAvatars } from "./gitAvatar";
import { createGitLogReader } from "./gitLog";
import { getCommitBody, getLog } from "./gitService";

vi.mock("../github/authStore", () => ({
  readToken: vi.fn(() => null),
  getAuthMeta: () => ({ profile: { id: 1 } }),
}));
vi.mock("./gitAvatar", async (load) => ({
  ...(await load<typeof import("./gitAvatar")>()),
  fetchGitHubAuthorAvatars: vi.fn(),
}));

const directories: string[] = [];
async function createRepo() {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "pidesk-graph-"));
  directories.push(cwd);
  const run = (args: string[], input?: string) =>
    execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, input });
  const git = (...args: string[]) => run(args).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Graph Test");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgSign", "false");
  const commit = (subject: string) => git("commit", "--allow-empty", "-qm", subject);
  return { cwd, run, git, commit };
}

afterEach(async () => {
  vi.clearAllMocks();
  vi.mocked(readToken).mockReturnValue(null);
  await Promise.all(
    directories.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 5 })),
  );
});

describe("审阅图谱增量同步（真实 Git 仓库）", { timeout: 30000 }, () => {
  it("重复打开不读 log；新增一条只补一个 OID，刷新旧 HEAD、保留原行并裁掉窗口尾部", async () => {
    const { cwd, run, git, commit } = await createRepo();
    for (const subject of ["one", "two", "three"]) commit(subject);
    const logs: { args: string[]; input?: string }[] = [];
    const reader = createGitLogReader(
      async () => cwd,
      async (_root, args, options) => {
        if (args[0] === "log" || args[0] === "rev-list") logs.push({ args, input: options?.input });
        return run(args, options?.input);
      },
    );
    const replies: GitLogResponse[] = [];
    const cache = createGitLogCache(async (req) => {
      const reply = await reader(req);
      replies.push(reply);
      return structuredClone(reply);
    });
    const query = { cwd, maxCount: 3 };
    const first = await cache.load(query);
    expect(first.truncated).toBe(false);
    expect(logs).toHaveLength(1);
    logs.length = 0;
    await fs.writeFile(path.join(cwd, "untracked.txt"), "not a commit");
    expect(await cache.load(query)).toBe(first);
    expect(logs).toHaveLength(0);
    expect(replies[1]).toEqual({ kind: "unchanged", revision: replies[0].revision });

    commit("four");
    const next = await cache.load(query);
    expect(logs).toHaveLength(2);
    expect(logs[0].args[0]).toBe("rev-list");
    expect(logs[1].args).toContain("--no-walk=unsorted");
    expect(logs[1].input).toBe(`${git("rev-parse", "HEAD")}\n`);
    expect(replies[2]).toMatchObject({
      kind: "delta",
      rows: [{ subject: "four" }, { subject: "three" }, 1],
    });
    expect(next.truncated).toBe(true);
    expect(next.commits.map((row) => row.subject)).toEqual(["four", "three", "two"]);
    expect(next.commits[0]).toMatchObject({ isHead: true, refs: ["main"] });
    expect(next.commits[1]).toMatchObject({ isHead: false, refs: [] });
    expect(next.commits[2]).toBe(first.commits[1]);
    expect(first.commits[0].isHead).toBe(true);
    logs.length = 0;
    git("tag", "--no-sign", "on-existing-commit", "HEAD^");
    expect(await cache.load(query)).toBe(next);
    expect(logs.map(({ args }) => args[0])).toEqual(["rev-list"]);
    expect((await reader({ ...query, baseRevision: replies[0].revision })).kind).toBe("full");
    expect((await reader({ ...query, maxCount: 1, baseRevision: replies[2].revision })).kind).toBe(
      "full",
    );
  });

  it("默认 200 条窗口前移时仅传入新提交和旧 HEAD，回退时补回被挤出的尾行", async () => {
    const { cwd, git, run, commit } = await createRepo();
    // 批量建历史，不为每条测试提交启动一次 Git。
    const history = Array.from({ length: 200 }, (_, i) => {
      const subject = `commit-${i}`;
      return `commit refs/heads/main\ncommitter Test <test@example.invalid> ${1700000000 + i} +0000\ndata ${subject.length}\n${subject}\n\n`;
    });
    run(["fast-import", "--quiet"], history.join(""));
    const first = await getLog({ cwd });
    expect(first.kind).toBe("full");
    commit("new tip");
    const next = await getLog({ cwd, baseRevision: first.revision });
    if (next.kind !== "delta") throw new Error("expected delta");
    expect(next.truncated).toBe(true);
    expect(next.rows).toHaveLength(200);
    expect(next.rows.filter((row) => typeof row !== "number")).toMatchObject([
      { subject: "new tip", isHead: true },
      { subject: "commit-199", isHead: false },
    ]);
    git("reset", "--hard", "HEAD^");
    const restored = await getLog({ cwd, baseRevision: next.revision });
    if (restored.kind !== "delta") throw new Error("expected delta");
    expect(restored.truncated).toBe(false);
    expect(restored.rows.at(-1)).toMatchObject({ subject: "commit-0" });
  });

  it("切换同提交分支、合并、回退、删除分支、改写和分离 HEAD 后与 Git 的全分支顺序一致", async () => {
    const { cwd, git, commit } = await createRepo();
    const cache = createGitLogCache(getLog);
    const check = async (branch: string | null) => {
      const data = await cache.load({ cwd });
      const ids = git("log", "--all", "--date-order", "--format=%H").split("\n");
      expect(data.commits.map((row) => row.oid)).toEqual(ids);
      expect(data.currentBranch).toBe(branch);
      expect(data.commits.filter((row) => row.isHead)).toMatchObject([
        { oid: git("rev-parse", "HEAD"), isCurrentBranchTip: !!branch },
      ]);
      return data;
    };
    commit("initial");
    await check("main");
    git("switch", "-qc", "feature/test");
    expect((await check("feature/test")).commits[0].refs).toContain("feature/test");
    commit("side");
    git("switch", "-q", "main");
    await check("main");
    commit("main");
    git("merge", "--no-ff", "-qm", "merged", "feature/test");
    expect((await check("main")).commits[0].parentOids).toHaveLength(2);
    git("reset", "--hard", "HEAD^");
    await check("main");
    git("branch", "-D", "feature/test");
    expect((await check("main")).commits.map((c) => c.subject)).not.toContain("side");
    git("commit", "--amend", "--allow-empty", "-qm", "amended");
    expect((await check("main")).commits[0].subject).toBe("amended");
    git("switch", "-q", "--detach", "HEAD^");
    await check(null);
  });

  it("单独按完整 OID 读取多段正文，不重复标题、混入新 HEAD 或解析范围表达式", async () => {
    const { cwd, git, commit } = await createRepo();
    commit("first\n\n一段说明\n下一行\n\n- second paragraph");
    const oid = git("rev-parse", "HEAD");
    commit("second");
    expect(await getCommitBody(cwd, oid)).toBe("一段说明\n下一行\n\n- second paragraph");
    expect(await getCommitBody(cwd, git("rev-parse", "HEAD"))).toBe("");
    await expect(getCommitBody(cwd, "HEAD~1")).rejects.toThrow();
    await expect(getCommitBody(cwd, "--all")).rejects.toThrow();
  });

  it("非仓库、空仓库和新建首个提交不沿用其他项目的基线", async () => {
    const { cwd, commit } = await createRepo();
    const cache = createGitLogCache(getLog);
    expect((await cache.load({ cwd })).commits).toEqual([]);
    commit("first");
    const data = await cache.load({ cwd });
    expect(data.commits[0].subject).toBe("first");
    const other = await createRepo();
    await fs.rm(path.join(other.cwd, ".git"), { recursive: true, force: true });
    expect((await cache.load({ cwd: other.cwd })).repoRoot).toBeNull();
    expect(cache.peek({ cwd })).toBe(data);
  });

  it("已知作者不重复请求 GitHub，新增作者只补新邮箱，登出后不复用头像", async () => {
    const { cwd, git, commit } = await createRepo();
    vi.mocked(readToken).mockReturnValue("test-only");
    const fetchAvatars = vi
      .mocked(fetchGitHubAuthorAvatars)
      .mockImplementation(
        async ({ emails }) => new Map(emails.map((email) => [email, `avatar:${email}`])),
      );
    git("remote", "add", "origin", "https://github.com/example/example.git");
    const cache = createGitLogCache(getLog);
    const query: GitLogRequest = { cwd };
    commit("first");
    await cache.load(query);
    await cache.load(query);
    commit("same author");
    expect((await cache.load(query)).commits[0].avatarDataUrl).toBe("avatar:test@example.invalid");
    expect(fetchAvatars).toHaveBeenCalledTimes(1);
    git("config", "user.email", "other@example.invalid");
    commit("new author");
    await cache.load(query);
    expect(fetchAvatars).toHaveBeenLastCalledWith(
      expect.objectContaining({ emails: ["other@example.invalid"] }),
    );
    vi.mocked(readToken).mockReturnValue(null);
    expect((await cache.load(query)).commits.every((commit) => commit.avatarDataUrl === null)).toBe(
      true,
    );
  });
});
