import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  agentDir: "",
  settings: { projects: [] as { id: string; name: string; dir: string }[] },
  sessionFileInUse: vi.fn(() => false),
  startRecoveredSession: vi.fn(),
  waitForSessionDisposal: vi.fn(async () => {}),
  reclaimSpeculativeSessions: vi.fn(() => []),
}));

vi.mock("../settings/settings", () => ({ getSettings: () => f.settings }));
vi.mock("./piInfo", () => ({ getPiAgentDir: () => f.agentDir }));
vi.mock("./piSession", () => ({
  sessionFileInUse: f.sessionFileInUse,
  startRecoveredSession: f.startRecoveredSession,
  waitForSessionDisposal: f.waitForSessionDisposal,
}));
vi.mock("./runtimeCoordinator", () => ({
  reclaimSpeculativeSessions: f.reclaimSpeculativeSessions,
}));

import { encodeCwdToSessionDir } from "./sessionHistory";
import { checkRecovery, recoverSession } from "./sessionRecovery";

const roots: string[] = [];
let agentDir: string;
let sourceFile: string;
let missingCwd: string;
let targetDir: string;
let targetProject: { id: string; name: string; dir: string };
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;

async function createHarness() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pidesk-recovery-"));
  roots.push(root);
  agentDir = path.join(root, "agent");
  f.agentDir = agentDir;
  missingCwd = path.join(root, "deleted-project");
  targetDir = path.join(root, "destination");
  await fs.mkdir(targetDir);
  const sessionDir = path.join(agentDir, "sessions", encodeCwdToSessionDir(missingCwd));
  await fs.mkdir(sessionDir, { recursive: true });
  sourceFile = path.join(sessionDir, "source.jsonl");
  await fs.writeFile(
    sourceFile,
    `${JSON.stringify({
      type: "session",
      version: 3,
      id: "source-id",
      timestamp: "2026-12-01T00:00:00.000Z",
      cwd: missingCwd,
    })}\n${JSON.stringify({ type: "message", id: "m1", parentId: null, timestamp: "2026-12-01T00:00:01.000Z", message: { role: "user", content: [{ type: "text", text: "keep original" }] } })}\n`,
  );
  targetProject = { id: "target-id", name: "Same name", dir: targetDir };
  f.settings = {
    projects: [targetProject, { id: "other-id", name: "Same name", dir: path.join(root, "other") }],
  };
  f.sessionFileInUse.mockReset().mockReturnValue(false);
  f.waitForSessionDisposal.mockReset().mockResolvedValue(undefined);
  f.reclaimSpeculativeSessions.mockReset().mockReturnValue([]);
  f.startRecoveredSession.mockReset().mockImplementation(async (fork, verify) => {
    await fork.beforeSpawn();
    const branchDirectory = path.join(agentDir, "sessions", encodeCwdToSessionDir(fork.cwd));
    await fs.mkdir(branchDirectory, { recursive: true });
    const branch = path.join(branchDirectory, "branch.jsonl");
    await fs.writeFile(
      branch,
      `${JSON.stringify({
        type: "session",
        version: 3,
        id: fork.newId,
        timestamp: "2026-12-02T00:00:00.000Z",
        cwd: path.resolve(fork.cwd),
        parentSession: sourceFile,
      })}\n`,
    );
    await verify(branch);
    return { runtimeId: "runtime-id", file: branch };
  });
  return { root };
}

beforeEach(async () => {
  await createHarness();
});

afterEach(async () => {
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("session recovery", () => {
  it("仅提供缺失目录的已保存普通会话；全路径绑定同名项目", async () => {
    const source = await checkRecovery(sourceFile);
    expect(source).toEqual({ file: sourceFile, id: "source-id", cwd: missingCwd });
    const savedBefore = await fs.readFile(sourceFile, "utf8");
    const branch = await recoverSession({
      source,
      projectId: targetProject.id,
      projectDir: targetProject.dir,
    });
    expect(branch).toMatchObject({
      runtimeId: "runtime-id",
      id: expect.any(String),
      cwd: targetDir,
      projectId: "target-id",
    });
    expect(branch.file).toContain(encodeCwdToSessionDir(targetDir));
    expect(await fs.readFile(sourceFile, "utf8")).toBe(savedBefore);
    expect(f.reclaimSpeculativeSessions).toHaveBeenCalledTimes(1);
  });

  it("不启动用户选择之外的项目，也不接受同名项目的其他路径", async () => {
    const source = await checkRecovery(sourceFile);
    await expect(
      recoverSession({ source, projectId: "other-id", projectDir: targetProject.dir }),
    ).rejects.toThrow("RECOVERY_PROJECT_CHANGED");
    await expect(
      recoverSession({
        source,
        projectId: targetProject.id,
        projectDir: path.join(agentDir, "elsewhere"),
      }),
    ).rejects.toThrow("RECOVERY_PROJECT_CHANGED");
    expect(f.startRecoveredSession).not.toHaveBeenCalled();
  });

  it("源文件已被另一个会话使用时隐藏恢复入口并在主进程拒绝分支", async () => {
    f.sessionFileInUse.mockReturnValue(true);
    expect(await checkRecovery(sourceFile)).toBeNull();
    await expect(
      recoverSession({
        source: { file: sourceFile, id: "source-id", cwd: missingCwd },
        projectId: targetProject.id,
        projectDir: targetProject.dir,
      }),
    ).rejects.toThrow("RECOVERY_INVALID_SOURCE");
    expect(f.startRecoveredSession).not.toHaveBeenCalled();
  });

  it("确认运行中的 pi 状态指向了经过校验的新文件，而非原件或其他目录", async () => {
    f.startRecoveredSession.mockImplementationOnce(async (fork, verify) => {
      await fork.beforeSpawn();
      const wrong = path.join(agentDir, "outside.jsonl");
      await fs.writeFile(
        wrong,
        `${JSON.stringify({ type: "session", id: fork.newId, cwd: targetDir, parentSession: sourceFile })}\n`,
      );
      await verify(wrong);
      return { runtimeId: "runtime-id", file: wrong };
    });
    const source = await checkRecovery(sourceFile);
    await expect(
      recoverSession({ source, projectId: targetProject.id, projectDir: targetProject.dir }),
    ).rejects.toThrow("RECOVERY_INVALID_BRANCH");
  });

  it("每次复核项目实体目录，目录被移除或配置替换时拒绝", async () => {
    const source = await checkRecovery(sourceFile);
    f.startRecoveredSession.mockImplementationOnce(async (fork, verify) => {
      await fork.beforeSpawn();
      const branchDirectory = path.join(agentDir, "sessions", encodeCwdToSessionDir(fork.cwd));
      await fs.mkdir(branchDirectory, { recursive: true });
      const branch = path.join(branchDirectory, "branch.jsonl");
      await fs.writeFile(
        branch,
        `${JSON.stringify({ type: "session", id: fork.newId, cwd: path.resolve(targetDir), parentSession: sourceFile })}\n`,
      );
      f.settings = { projects: [{ ...targetProject, dir: missingCwd }] };
      await verify(branch);
      return { runtimeId: "runtime-id", file: branch };
    });
    await expect(
      recoverSession({ source, projectId: targetProject.id, projectDir: targetProject.dir }),
    ).rejects.toThrow("RECOVERY_PROJECT_CHANGED");
  });
});
