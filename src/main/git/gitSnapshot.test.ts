import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../github/authStore", () => ({ readToken: () => null }));

import { TurnFileChangesCoordinator } from "../../renderer/utils/turnFileChangesCoordinator";
import type { GitDiffRequest } from "../../shared/ipc";
import {
  compareWorktreeToSnapshot,
  createSnapshot,
  getChanges,
  getFileDiff,
  rollbackToSnapshot,
} from "./gitService";

const exec = promisify(execFile);
const directories: string[] = [];

async function createRepo(initial: Record<string, string | Buffer> = { "a.txt": "base\n" }) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "pidesk-git-snapshot-"));
  directories.push(cwd);
  const git = (...args: string[]) => exec("git", args, { cwd, windowsHide: true });
  const write = async (file: string, content: string | Buffer) => {
    const abs = path.join(cwd, file);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content);
  };
  await git("init", "-q");
  await git("config", "core.autocrlf", "false");
  await git("config", "user.name", "PiDesk Snapshot Test");
  await git("config", "user.email", "snapshot-test@example.invalid");
  for (const [file, content] of Object.entries(initial)) await write(file, content);
  if (Object.keys(initial).length > 0) {
    await git("add", "-A");
    await git("-c", "commit.gpgsign=false", "commit", "-qm", "baseline");
  }
  const headOid =
    Object.keys(initial).length > 0 ? (await git("rev-parse", "HEAD")).stdout.trim() : null;
  const snapshot = async () => {
    const result = await createSnapshot(cwd);
    expect(result.treeOid).not.toBeNull();
    return result.treeOid as string;
  };
  const read = (file: string) => fs.readFile(path.join(cwd, file), "utf8");
  return { cwd, git, write, read, snapshot, headOid };
}

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

// Windows 并行运行编译与真实 Git 子进程时，进程启动耗时可能超过默认单测时限。
describe("本轮快照与撤销（真实 Git 仓库）", { timeout: 30000 }, () => {
  it("两次直接编辑、四次嵌套编辑、四次 shell 删除汇总十个文件并隔离轮前轮后改动", async () => {
    const modified = [
      "direct-1.ts",
      "direct-2.ts",
      ...Array.from({ length: 4 }, (_, i) => `nested-${i}.ts`),
    ];
    const deleted = Array.from({ length: 4 }, (_, i) => `removed-${i}.ts`);
    const repo = await createRepo(
      Object.fromEntries(
        [...modified, ...deleted, "prior.ts", "later.ts"].map((file) => [file, "base\n"]),
      ),
    );
    await repo.write("prior.ts", "existing user edit\n");
    const index = (await repo.git("ls-files", "--stage")).stdout;
    const coordinator = new TurnFileChangesCoordinator({
      snapshot: createSnapshot,
      status: getChanges,
    });
    await coordinator.prepare("A", repo.cwd);
    coordinator.handle("A", repo.cwd, { type: "agent_start" });
    coordinator.handle("A", repo.cwd, {
      type: "tool_execution_start",
      toolCallId: "direct",
      toolName: "edit",
    });
    for (const file of modified) await repo.write(file, "updated\nextra\n");
    await exec(
      process.execPath,
      ["-e", "for (const f of process.argv.slice(1)) require('node:fs').unlinkSync(f)", ...deleted],
      { cwd: repo.cwd, windowsHide: true },
    );
    await coordinator.settle("A");
    const summary = coordinator.get("A")?.summary;
    expect(summary?.status).toBe("ready");
    expect(summary?.files).toHaveLength(10);
    expect(summary?.files.filter((file) => file.status === "modified")).toHaveLength(6);
    expect(summary?.files.filter((file) => file.status === "deleted")).toHaveLength(4);
    expect(summary?.files.reduce((sum, file) => sum + (file.additions ?? 0), 0)).toBe(12);
    expect(summary?.files.reduce((sum, file) => sum + (file.deletions ?? 0), 0)).toBe(10);
    await repo.write("later.ts", "after round\n");
    expect(summary?.files.map((file) => file.path)).not.toContain("prior.ts");
    expect(summary?.files.map((file) => file.path)).not.toContain("later.ts");
    expect((await repo.git("ls-files", "--stage")).stdout).toBe(index);
  });

  it.each([
    {
      name: "autocrlf=true / CRLF",
      autocrlf: "true",
      attributes: "",
      original: "before\r\nlast\r\n",
    },
    { name: "autocrlf=true / LF", autocrlf: "true", attributes: "", original: "before\nlast\n" },
    {
      name: "autocrlf=input / CRLF",
      autocrlf: "input",
      attributes: "",
      original: "before\r\nlast\r\n",
    },
    {
      name: "attributes / CRLF",
      autocrlf: "false",
      attributes: "*.txt text eol=crlf\n",
      original: "before\r\nlast\r\n",
    },
    {
      name: "attributes / mixed endings and BOM",
      autocrlf: "false",
      attributes: "*.txt text eol=lf\n",
      original: "\uFEFFbefore\r\nsecond\nlast",
    },
  ])("快照与撤销逐字节保留原始换行（$name）", async ({ autocrlf, attributes, original }) => {
    const file = "新 [文件].txt";
    const repo = await createRepo({ [file]: original, ".gitattributes": attributes });
    await repo.git("config", "core.autocrlf", autocrlf);
    const index = (await repo.git("ls-files", "--stage")).stdout;
    const treeOid = await repo.snapshot();
    const unchanged = await compareWorktreeToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid,
      paths: [file],
    });
    expect(unchanged.items[0]?.differs).toBe(false);
    await repo.write(file, "agent\n");
    await rollbackToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid,
      expectedHeadOid: repo.headOid,
      paths: [file],
    });
    expect(await repo.read(file)).toBe(original);
    expect((await repo.git("ls-files", "--stage")).stdout).toBe(index);
  });

  it("Git 归一换行时仍审阅原始换行差异并拦截确认后的换行修改", async () => {
    const repo = await createRepo({ "a.txt": "same\r\n", ".gitattributes": "*.txt text\n" });
    await repo.git("config", "core.autocrlf", "true");
    const before = await repo.snapshot();
    await repo.write("a.txt", "same\n");
    const after = await repo.snapshot();
    const result = await getChanges(repo.cwd, before, after);
    expect((await repo.git("diff", "--", "a.txt")).stdout).toBe("");
    expect(result.snapshotChanges).toHaveLength(1);
    const change = result.snapshotChanges?.[0];
    expect(change).toBeDefined();
    if (!change) return;
    const diff = await getFileDiff(repo.cwd, { cwd: repo.cwd, ...change });
    expect(diff.hunks.flatMap((hunk) => hunk.lines)).toEqual([
      expect.objectContaining({ kind: "del", text: "same", lineEnding: "crlf" }),
      expect.objectContaining({ kind: "add", text: "same", lineEnding: "lf" }),
    ]);
    const checked = await compareWorktreeToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid: after,
      paths: ["a.txt"],
    });
    await repo.write("a.txt", "same\r\n");
    await expect(
      rollbackToSnapshot(repo.cwd, {
        cwd: repo.cwd,
        treeOid: before,
        expectedHeadOid: repo.headOid,
        expectedWorktree: checked.items.map((item) => ({ path: item.path, oid: item.worktreeOid })),
        paths: ["a.txt"],
      }),
    ).rejects.toThrow();
    expect(await repo.read("a.txt")).toBe("same\r\n");
  });

  it("同一文件连续修改且增删行数不变时仍检测到本轮改动", async () => {
    const repo = await createRepo();
    await repo.write("a.txt", "earlier turn\n");
    const before = await getChanges(repo.cwd);
    const treeOid = await repo.snapshot();
    await repo.write("a.txt", "latest turn\n");
    const after = await getChanges(repo.cwd, treeOid);
    expect(after.changes).toEqual(before.changes);
    expect(after.snapshotChanges).toEqual([
      expect.objectContaining({ path: "a.txt", additions: 1, deletions: 1 }),
    ]);
    const result = await rollbackToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid,
      expectedHeadOid: repo.headOid,
      paths: after.snapshotChanges?.map((change) => change.path) ?? [],
    });
    expect(result).toEqual({ restored: 1, deleted: 0 });
    expect(await repo.read("a.txt")).toBe("earlier turn\n");
  });

  it("本轮把文件改回 HEAD 时仍可审阅和撤销", async () => {
    const repo = await createRepo();
    await repo.write("a.txt", "earlier turn\n");
    const treeOid = await repo.snapshot();
    await repo.write("a.txt", "base\n");
    const result = await getChanges(repo.cwd, treeOid);
    expect(result.changes).toEqual([]);
    expect(result.snapshotChanges).toHaveLength(1);
    const change = result.snapshotChanges?.[0];
    expect(change).toBeDefined();
    if (!change) return;
    const diff = await getFileDiff(repo.cwd, { cwd: repo.cwd, ...change });
    expect(diff.hunks.flatMap((hunk) => hunk.lines)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "del", text: "earlier turn" }),
        expect.objectContaining({ kind: "add", text: "base" }),
      ]),
    );
    await rollbackToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid,
      expectedHeadOid: repo.headOid,
      paths: [change.path],
    });
    expect(await repo.read("a.txt")).toBe("earlier turn\n");
  });

  it("未跟踪文件行数不变仍检测内容；删除、空文件和二进制均纳入本轮", async () => {
    const repo = await createRepo();
    await repo.write("draft.txt", "before\n");
    const treeOid = await repo.snapshot();
    await repo.write("draft.txt", "after\n");
    await fs.unlink(path.join(repo.cwd, "a.txt"));
    await repo.write("新目录/empty.txt", "");
    await repo.write("binary.bin", Buffer.from([0, 1, 2, 3]));
    const { snapshotChanges: changes } = await getChanges(repo.cwd, treeOid);
    expect(changes?.map((change) => change.path).sort()).toEqual(
      ["a.txt", "draft.txt", "新目录/empty.txt", "binary.bin"].sort(),
    );
    expect(changes?.find((change) => change.path === "binary.bin")).toEqual(
      expect.objectContaining({ additions: null, deletions: null }),
    );
    const result = await rollbackToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid,
      expectedHeadOid: repo.headOid,
      paths: changes?.map((change) => change.path) ?? [],
    });
    expect(result).toEqual({ restored: 2, deleted: 2 });
    expect(await repo.read("draft.txt")).toBe("before\n");
    expect(await repo.read("a.txt")).toBe("base\n");
    expect(await fs.readdir(repo.cwd)).not.toContain("新目录");
  });

  it("仅比较本轮内容，保留既有未提交改动和真实暂存区", async () => {
    const repo = await createRepo({ "a.txt": "base\n", "untouched.txt": "base\n" });
    await repo.write("a.txt", "staged\n");
    await repo.git("add", "a.txt");
    await repo.write("a.txt", "before turn\n");
    await repo.write("untouched.txt", "keep my changes\n");
    const indexBefore = await repo.git("ls-files", "--stage");
    const treeOid = await repo.snapshot();
    await repo.write("a.txt", "agent\n");
    const result = await getChanges(repo.cwd, treeOid);
    expect(result.snapshotChanges?.map((change) => change.path)).toEqual(["a.txt"]);
    await rollbackToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid,
      expectedHeadOid: repo.headOid,
      paths: ["a.txt"],
    });
    expect(await repo.read("a.txt")).toBe("before turn\n");
    expect(await repo.read("untouched.txt")).toBe("keep my changes\n");
    expect((await repo.git("ls-files", "--stage")).stdout).toBe(indexBefore.stdout);
  });

  it("重命名保留新旧路径，撤销后恢复原文件", async () => {
    const repo = await createRepo({ "old name.txt": "one\ntwo\nthree\n" });
    const treeOid = await repo.snapshot();
    await fs.rename(path.join(repo.cwd, "old name.txt"), path.join(repo.cwd, "new name.txt"));
    const result = await getChanges(repo.cwd, treeOid);
    expect(result.snapshotChanges).toEqual([
      expect.objectContaining({ path: "new name.txt", oldPath: "old name.txt", status: "renamed" }),
    ]);
    const change = result.snapshotChanges?.[0];
    if (!change) return;
    await rollbackToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid,
      expectedHeadOid: repo.headOid,
      paths: [change.path, change.oldPath as string],
    });
    expect(await repo.read("old name.txt")).toBe("one\ntwo\nthree\n");
    await expect(repo.read("new name.txt")).rejects.toThrow();
  });

  it("未发生内容变化时本轮为空，空仓库也能快照与撤销", async () => {
    const repo = await createRepo({});
    const treeOid = await repo.snapshot();
    expect((await getChanges(repo.cwd, treeOid)).snapshotChanges).toEqual([]);
    await repo.write("first.txt", "new\n");
    expect((await getChanges(repo.cwd, treeOid)).snapshotChanges).toEqual([
      expect.objectContaining({ path: "first.txt", status: "added" }),
    ]);
    expect(
      await rollbackToSnapshot(repo.cwd, {
        cwd: repo.cwd,
        treeOid,
        expectedHeadOid: repo.headOid,
        paths: ["first.txt"],
      }),
    ).toEqual({
      restored: 0,
      deleted: 1,
    });
  });

  it("强制暂存的忽略文件也进入快照，既有内容与暂存区均保留", async () => {
    const repo = await createRepo({ ".gitignore": "*.log\n" });
    await repo.write("existing.log", "before\n");
    await repo.git("add", "-f", "existing.log");
    const treeOid = await repo.snapshot();
    await repo.write("existing.log", "after\n");
    await repo.write("debug.log", "created this turn\n");
    await repo.git("add", "-f", "debug.log");
    const indexBefore = (await repo.git("ls-files", "--stage")).stdout;
    const result = await getChanges(repo.cwd, treeOid);
    expect(result.snapshotChanges?.map((change) => change.path).sort()).toEqual([
      "debug.log",
      "existing.log",
    ]);
    await rollbackToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid,
      expectedHeadOid: repo.headOid,
      paths: result.snapshotChanges?.map((change) => change.path) ?? [],
    });
    expect(await repo.read("existing.log")).toBe("before\n");
    await expect(repo.read("debug.log")).rejects.toThrow();
    expect((await repo.git("ls-files", "--stage")).stdout).toBe(indexBefore);
  });

  it("轮末后的手工修改能被冲突核对识别", async () => {
    const repo = await createRepo();
    await repo.write("a.txt", "agent\n");
    await repo.write("new.txt", "created\n");
    const treeOid = await repo.snapshot();
    await repo.write("a.txt", "manual\n");
    await repo.write("new.txt", "manual too\n");
    const result = await compareWorktreeToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid,
      paths: ["a.txt", "new.txt"],
    });
    expect(result.items).toEqual([
      {
        path: "a.txt",
        inSnapshot: true,
        inWorktree: true,
        worktreeOid: expect.any(String),
        differs: true,
      },
      {
        path: "new.txt",
        inSnapshot: true,
        inWorktree: true,
        worktreeOid: expect.any(String),
        differs: true,
      },
    ]);
  });

  it("轮末固定范围不混入之后的手改，部分撤销不影响其他路径", async () => {
    const repo = await createRepo({ "a.txt": "base\n", "manual.txt": "original\n" });
    const before = await repo.snapshot();
    await repo.write("a.txt", "agent\n");
    const after = await repo.snapshot();
    await repo.write("manual.txt", "user edit\n");
    await repo.write("user-new.txt", "user new file\n");
    const result = await getChanges(repo.cwd, before, after);
    expect(result.snapshotChanges?.map((change) => change.path)).toEqual(["a.txt"]);
    expect(result.changes.map((change) => change.path)).toEqual(
      expect.arrayContaining(["a.txt", "manual.txt", "user-new.txt"]),
    );
    await rollbackToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid: before,
      expectedHeadOid: repo.headOid,
      paths: ["a.txt"],
    });
    expect(await repo.read("a.txt")).toBe("base\n");
    expect(await repo.read("manual.txt")).toBe("user edit\n");
    expect(await repo.read("user-new.txt")).toBe("user new file\n");
    await expect(getChanges(repo.cwd, undefined, after)).rejects.toThrow("无效的快照标识");
    await repo.git("add", "-A");
    await repo.git("-c", "commit.gpgsign=false", "commit", "-qm", "later commit");
    const committed = await getChanges(repo.cwd, before, after);
    expect(committed.headOid).not.toBe(repo.headOid);
    expect(committed.snapshotChanges?.map((change) => change.path)).toEqual(["a.txt"]);
    expect(committed.changes).toEqual([]);
  });

  it("外部提交后拒绝旧快照，覆盖与删除路径都不写入", async () => {
    const repo = await createRepo();
    const treeOid = await repo.snapshot();
    await repo.write("a.txt", "agent\n");
    await repo.write("new.txt", "created by agent\n");
    await repo.git("add", "-A");
    await repo.git("-c", "commit.gpgsign=false", "commit", "-qm", "external commit");
    await repo.write("a.txt", "manual after commit\n");
    const index = (await repo.git("ls-files", "--stage")).stdout;
    await expect(
      rollbackToSnapshot(repo.cwd, {
        cwd: repo.cwd,
        treeOid,
        expectedHeadOid: repo.headOid,
        paths: ["a.txt", "new.txt"],
      }),
    ).rejects.toThrow();
    expect(await repo.read("a.txt")).toBe("manual after commit\n");
    expect(await repo.read("new.txt")).toBe("created by agent\n");
    expect((await repo.git("ls-files", "--stage")).stdout).toBe(index);
  });

  it("空仓库首个提交同样使 null HEAD 的快照失效", async () => {
    const repo = await createRepo({});
    const treeOid = await repo.snapshot();
    await repo.write("first.txt", "committed first file\n");
    await repo.git("add", "-A");
    await repo.git("-c", "commit.gpgsign=false", "commit", "-qm", "first commit");
    await expect(
      rollbackToSnapshot(repo.cwd, {
        cwd: repo.cwd,
        treeOid,
        expectedHeadOid: null,
        paths: ["first.txt"],
      }),
    ).rejects.toThrow();
    expect(await repo.read("first.txt")).toBe("committed first file\n");
  });

  it("diff 路径按字面匹配，拒绝仓库外、绝对和空路径", async () => {
    const repo = await createRepo({ "a[1].txt": "base\n", "a1.txt": "base\n" });
    await repo.write("a[1].txt", "staged target\n");
    await repo.write("a1.txt", "staged decoy\n");
    await repo.git("add", "-A");
    const staged = await getFileDiff(repo.cwd, {
      cwd: repo.cwd,
      path: "a[1].txt",
      layer: "staged",
    });
    expect(staged.hunks.flatMap((hunk) => hunk.lines).map((line) => line.text)).toContain(
      "staged target",
    );
    expect(staged.hunks.flatMap((hunk) => hunk.lines).map((line) => line.text)).not.toContain(
      "staged decoy",
    );
    await repo.write("a[1].txt", "unstaged target\n");
    await repo.write("a1.txt", "unstaged decoy\n");
    const unstaged = await getFileDiff(repo.cwd, {
      cwd: repo.cwd,
      path: "a[1].txt",
      layer: "unstaged",
    });
    expect(unstaged.hunks.flatMap((hunk) => hunk.lines).map((line) => line.text)).toContain(
      "unstaged target",
    );
    expect(unstaged.hunks.flatMap((hunk) => hunk.lines).map((line) => line.text)).not.toContain(
      "unstaged decoy",
    );
    await repo.write("新 [文件].txt", "untracked target\n");
    const untracked = await getFileDiff(repo.cwd, {
      cwd: repo.cwd,
      path: "新 [文件].txt",
      layer: "untracked",
    });
    expect(untracked.hunks[0]?.lines[0]?.text).toBe("untracked target");
    const outside = path.join(os.tmpdir(), `${path.basename(repo.cwd)}-outside.txt`);
    directories.push(outside);
    await fs.writeFile(outside, "outside secret\n");
    for (const invalid of [
      `../${path.basename(outside)}`,
      "..\\outside.txt",
      "",
      ".",
      path.join(repo.cwd, "a1.txt"),
      "C:relative.txt",
    ]) {
      await expect(
        getFileDiff(repo.cwd, { cwd: repo.cwd, path: invalid, layer: "untracked" }),
      ).rejects.toThrow("非法路径");
    }
    await expect(
      getFileDiff(repo.cwd, {
        cwd: repo.cwd,
        path: "a[1].txt",
        oldPath: "../outside.txt",
        layer: "staged",
      }),
    ).rejects.toThrow("非法路径");
  });

  it("拒绝 junction 父目录中的覆盖和删除，并在任何路径写入前停止", async () => {
    const repo = await createRepo({ "a.txt": "base\n", "dir/restore.txt": "original\n" });
    const treeOid = await repo.snapshot();
    await repo.write("a.txt", "agent\n");
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "pidesk-rollback-outside-"));
    directories.push(outside);
    await fs.writeFile(path.join(outside, "restore.txt"), "outside original\n");
    await fs.writeFile(path.join(outside, "new.txt"), "outside new\n");
    await fs.rm(path.join(repo.cwd, "dir"), { recursive: true });
    await fs.symlink(
      outside,
      path.join(repo.cwd, "dir"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await expect(
      rollbackToSnapshot(repo.cwd, {
        cwd: repo.cwd,
        treeOid,
        expectedHeadOid: repo.headOid,
        paths: ["a.txt", "dir/restore.txt", "dir/new.txt"],
      }),
    ).rejects.toThrow();
    expect(await repo.read("a.txt")).toBe("agent\n");
    expect(await fs.readFile(path.join(outside, "restore.txt"), "utf8")).toBe("outside original\n");
    expect(await fs.readFile(path.join(outside, "new.txt"), "utf8")).toBe("outside new\n");
    await expect(
      compareWorktreeToSnapshot(repo.cwd, { cwd: repo.cwd, treeOid, paths: ["dir/restore.txt"] }),
    ).rejects.toThrow();
  });

  it("原子恢复硬链接文件，不改动其指向的外部副本", async () => {
    const repo = await createRepo();
    const treeOid = await repo.snapshot();
    const outside = path.join(os.tmpdir(), `${path.basename(repo.cwd)}-linked.txt`);
    directories.push(outside);
    await fs.writeFile(outside, "keep outside\n");
    await fs.unlink(path.join(repo.cwd, "a.txt"));
    await fs.link(outside, path.join(repo.cwd, "a.txt"));
    await rollbackToSnapshot(repo.cwd, {
      cwd: repo.cwd,
      treeOid,
      expectedHeadOid: repo.headOid,
      paths: ["./a.txt"],
    });
    expect(await repo.read("a.txt")).toBe("base\n");
    expect(await fs.readFile(outside, "utf8")).toBe("keep outside\n");
  });

  it("确认后内容或存在性变化则拒绝整批回滚，重新核对后可撤销已确认的手改", async () => {
    const repo = await createRepo();
    const treeOid = await repo.snapshot();
    await repo.write("a.txt", "agent\n");
    await repo.write("new.txt", "agent new\n");
    const inspect = () =>
      compareWorktreeToSnapshot(repo.cwd, { cwd: repo.cwd, treeOid, paths: ["a.txt", "new.txt"] });
    const checked = await inspect();
    const expectedWorktree = checked.items.map((item) => ({
      path: item.path,
      oid: item.worktreeOid,
    }));
    await repo.write("new.txt", "manual new\n");
    await expect(
      rollbackToSnapshot(repo.cwd, {
        cwd: repo.cwd,
        treeOid,
        expectedHeadOid: repo.headOid,
        expectedWorktree,
        paths: ["a.txt", "new.txt"],
      }),
    ).rejects.toThrow();
    expect(await repo.read("a.txt")).toBe("agent\n");
    expect(await repo.read("new.txt")).toBe("manual new\n");
    const current = await inspect();
    expect(
      await rollbackToSnapshot(repo.cwd, {
        cwd: repo.cwd,
        treeOid,
        expectedHeadOid: repo.headOid,
        expectedWorktree: current.items.map((item) => ({ path: item.path, oid: item.worktreeOid })),
        paths: ["a.txt", "new.txt"],
      }),
    ).toEqual({ restored: 1, deleted: 1 });
    expect(await repo.read("a.txt")).toBe("base\n");
  });

  it("暂存删除后重新创建的文件不能被空的未暂存 Diff 误判为一致", async () => {
    const repo = await createRepo();
    await repo.git("rm", "a.txt");
    const request: GitDiffRequest = {
      cwd: repo.cwd,
      path: "a.txt",
      layer: "staged",
      verifyWorktree: true,
    };
    expect((await getFileDiff(repo.cwd, request)).worktreeMatchesIndex).toBe(true);
    // Ignore the recreated path too: status --porcelain cannot reliably catch this case.
    await repo.write(".gitignore", "a.txt\n");
    await repo.write("a.txt", "");
    const unstaged = await getFileDiff(repo.cwd, {
      ...request,
      layer: "unstaged",
      verifyWorktree: false,
    });
    expect(unstaged.hunks).toEqual([]);
    expect((await getFileDiff(repo.cwd, request)).worktreeMatchesIndex).toBe(false);
  });

  it("暂存重命名需要同时核对新路径和被重新创建的旧路径", async () => {
    const repo = await createRepo();
    await repo.git("mv", "a.txt", "renamed.txt");
    const request: GitDiffRequest = {
      cwd: repo.cwd,
      path: "renamed.txt",
      oldPath: "a.txt",
      layer: "staged",
      verifyWorktree: true,
    };
    expect((await getFileDiff(repo.cwd, request)).worktreeMatchesIndex).toBe(true);
    await repo.write("a.txt", "recreated old path\n");
    expect((await getFileDiff(repo.cwd, request)).worktreeMatchesIndex).toBe(false);
  });

  it("暂存内容核对应用 Git clean 规则且不改写真实暂存区", async () => {
    const repo = await createRepo({ "a.txt": "base\n", ".gitattributes": "*.txt text eol=crlf\n" });
    await repo.write("a.txt", "staged\r\n");
    await repo.git("add", "a.txt");
    const index = (await repo.git("ls-files", "--stage")).stdout;
    const request: GitDiffRequest = {
      cwd: repo.cwd,
      path: "a.txt",
      layer: "staged",
      verifyWorktree: true,
    };
    expect((await getFileDiff(repo.cwd, request)).worktreeMatchesIndex).toBe(true);
    await repo.write("a.txt", "later\r\n");
    expect((await getFileDiff(repo.cwd, request)).worktreeMatchesIndex).toBe(false);
    await fs.unlink(path.join(repo.cwd, "a.txt"));
    expect((await getFileDiff(repo.cwd, request)).worktreeMatchesIndex).toBe(false);
    expect((await repo.git("ls-files", "--stage")).stdout).toBe(index);
  });

  it("差异范围与快照结构非法时拒绝请求，读取失效快照不伪装成不存在", async () => {
    const repo = await createRepo();
    for (const extra of [
      { layer: "bogus" },
      { layer: "staged", verifyWorktree: "true" },
      { verifyWorktree: true },
      {
        layer: "staged",
        verifyWorktree: true,
        snapshot: { before: repo.headOid, after: repo.headOid },
      },
      { snapshot: null },
      { snapshot: { before: "HEAD", after: "HEAD" } },
      { snapshot: {} },
    ]) {
      const request = {
        cwd: repo.cwd,
        path: "a.txt",
        layer: "unstaged",
        ...extra,
      } as unknown as GitDiffRequest;
      await expect(getFileDiff(repo.cwd, request)).rejects.toThrow();
    }
    await expect(
      compareWorktreeToSnapshot(repo.cwd, { cwd: repo.cwd, treeOid: "deadbeef", paths: ["a.txt"] }),
    ).rejects.toThrow();
  });

  it("快照对象失效时拒绝撤销，不能把读取失败当成新文件删除", async () => {
    const repo = await createRepo();
    await expect(
      rollbackToSnapshot(repo.cwd, {
        cwd: repo.cwd,
        treeOid: "deadbeef",
        expectedHeadOid: repo.headOid,
        paths: ["a.txt"],
      }),
    ).rejects.toThrow();
    expect(await repo.read("a.txt")).toBe("base\n");
  });
});
