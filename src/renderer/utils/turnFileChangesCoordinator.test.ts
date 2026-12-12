import { describe, expect, it, vi } from "vitest";
import type { GitChange, GitSnapshotResult, PiAgentEvent } from "../../shared/ipc";
import { TurnFileChangesCoordinator } from "./turnFileChangesCoordinator";

const CWD = "D:/repo";
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function snapshot(treeOid: string, repoRoot = CWD, headOid = "head"): GitSnapshotResult {
  return { treeOid, headOid, repoRoot };
}
function change(path = "changed.ts"): GitChange {
  return { path, oldPath: null, status: "modified", layer: "unstaged", additions: 1, deletions: 1 };
}
function harness() {
  let sequence = 0;
  const take = vi.fn(async (_cwd: string) => snapshot(`tree-${++sequence}`));
  const status = vi.fn(async (_cwd: string, _before: string, _after: string) => ({
    repoRoot: CWD,
    headOid: "head",
    changes: [change("preexisting.ts")],
    snapshotChanges: [change()],
  }));
  return { take, status, coordinator: new TurnFileChangesCoordinator({ snapshot: take, status }) };
}
function start(coordinator: TurnFileChangesCoordinator, session = "A", cwd = CWD, tool = "first") {
  coordinator.handle(session, cwd, { type: "agent_start" });
  coordinator.handle(session, cwd, {
    type: "tool_execution_start",
    toolName: "bash",
    toolCallId: tool,
    args: { command: "rm file" },
  });
}

describe("TurnFileChangesCoordinator", () => {
  it("waits for a baseline before prompt and keeps it through retry starts", async () => {
    const { coordinator, take, status } = harness();
    const before = deferred<GitSnapshotResult>();
    take.mockImplementationOnce(() => before.promise);
    let prepared = false;
    const preparing = coordinator.prepare("A", CWD).then(() => {
      prepared = true;
    });
    await Promise.resolve();
    expect(prepared).toBe(false);
    before.resolve(snapshot("before"));
    await preparing;
    start(coordinator);
    coordinator.handle("A", CWD, { type: "agent_end", willRetry: true });
    coordinator.handle("A", CWD, { type: "agent_start" });
    expect(take).toHaveBeenCalledTimes(1);
    await coordinator.settle("A");
    await coordinator.settle("A");
    expect(take).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenCalledWith(CWD, "before", "tree-1");
    expect(coordinator.get("A")?.summary).toMatchObject({
      status: "ready",
      anchor: "first",
      files: [{ path: "changed.ts", additions: 1, deletions: 1, status: "modified" }],
    });
  });

  it("uses only the fixed snapshot delta, including an authoritative empty delta", async () => {
    const { coordinator, status } = harness();
    status.mockResolvedValueOnce({
      repoRoot: CWD,
      headOid: "head",
      changes: [change("old.ts")],
      snapshotChanges: [],
    });
    await coordinator.prepare("A", CWD);
    start(coordinator);
    await coordinator.settle("A");
    expect(coordinator.get("A")?.summary).toMatchObject({ status: "ready", files: [] });
  });

  it("background sessions keep their own result when another session is selected", async () => {
    const { coordinator, take, status } = harness();
    take.mockImplementation(async (cwd) => snapshot(`tree-${cwd}`, cwd));
    status.mockImplementation(async (cwd) => ({
      repoRoot: cwd,
      headOid: "head",
      changes: [],
      snapshotChanges: [change(`${cwd}/own.ts`)],
    }));
    await coordinator.prepare("A", CWD);
    start(coordinator);
    await coordinator.prepare("B", "D:/other");
    start(coordinator, "B", "D:/other", "b-first");
    await coordinator.settle("B");
    await coordinator.settle("A");
    expect(coordinator.get("A")?.summary).toMatchObject({ anchor: "first", status: "ready" });
    expect(coordinator.get("B")?.summary).toMatchObject({ anchor: "b-first", status: "ready" });
  });

  it("marks both overlapping sessions in the same actual worktree ambiguous even with different cwd", async () => {
    const { coordinator } = harness();
    await coordinator.prepare("A", `${CWD}/packages/a`);
    start(coordinator, "A", `${CWD}/packages/a`);
    await coordinator.prepare("B", `${CWD}/packages/b`);
    start(coordinator, "B", `${CWD}/packages/b`, "b");
    await coordinator.settle("A");
    await coordinator.settle("B");
    for (const id of ["A", "B"])
      expect(coordinator.get(id)?.summary).toMatchObject({
        status: "ambiguous",
        reason: "overlap",
        files: [],
      });
  });

  it("also detects overlap when repository discovery finishes after the other round", async () => {
    const { coordinator, take } = harness();
    await coordinator.prepare("A", CWD);
    start(coordinator);
    const lateRoot = deferred<GitSnapshotResult>();
    take.mockImplementationOnce(() => lateRoot.promise);
    const preparingB = coordinator.prepare("B", `${CWD}/sub`);
    await coordinator.settle("A");
    expect(coordinator.get("A")?.summary?.status).toBe("ready");
    lateRoot.resolve(snapshot("b-before"));
    await preparingB;
    start(coordinator, "B", `${CWD}/sub`, "b");
    await coordinator.settle("B");
    expect(coordinator.get("A")?.summary?.status).toBe("ambiguous");
    expect(coordinator.get("B")?.summary?.status).toBe("ambiguous");
  });

  it("serializes adjacent explicit prompts behind the previous end snapshot", async () => {
    const { coordinator, take } = harness();
    await coordinator.prepare("A", CWD);
    start(coordinator);
    const after = deferred<GitSnapshotResult>();
    take.mockImplementationOnce(() => after.promise);
    const summaries: string[] = [];
    coordinator.subscribe((capture) => {
      if (capture.summary) summaries.push(capture.summary.status);
    });
    const finishing = coordinator.settle("A");
    const preparing = coordinator.prepare("A", CWD);
    await Promise.resolve();
    expect(take).toHaveBeenCalledTimes(2);
    after.resolve(snapshot("first-after"));
    await finishing;
    await preparing;
    expect(take).toHaveBeenCalledTimes(3);
    expect(summaries).toContain("ready");
    expect(coordinator.get("A")?.anchor).toBeNull();
  });

  it("automatic continuation during an unfinished end snapshot is ambiguous", async () => {
    const { coordinator, take } = harness();
    await coordinator.prepare("A", CWD);
    start(coordinator);
    const after = deferred<GitSnapshotResult>();
    take.mockImplementationOnce(() => after.promise);
    const finishing = coordinator.settle("A");
    await Promise.resolve();
    coordinator.handle("A", CWD, { type: "agent_start" });
    await Promise.resolve();
    coordinator.handle("A", CWD, {
      type: "tool_execution_start",
      toolName: "bash",
      toolCallId: "next",
    });
    after.resolve(snapshot("after"));
    await finishing;
    await coordinator.settle("A");
    expect(coordinator.get("A")?.summary).toMatchObject({ status: "ambiguous", files: [] });
  });

  it.each(["before", "after"])(
    "snapshot failure on %s is explicit, never workspace-diff fallback",
    async (side) => {
      const { coordinator, take, status } = harness();
      if (side === "before") take.mockRejectedValueOnce(new Error("unavailable"));
      await coordinator.prepare("A", CWD);
      start(coordinator);
      if (side === "after") take.mockRejectedValueOnce(new Error("unavailable"));
      await coordinator.settle("A");
      expect(coordinator.get("A")?.summary).toMatchObject({
        status: "unavailable",
        reason: "snapshot",
        files: [],
      });
      expect(status).not.toHaveBeenCalled();
    },
  );

  it("tools that run before an automatic baseline finishes are explicitly incomplete", async () => {
    const { coordinator } = harness();
    start(coordinator);
    await coordinator.settle("A");
    expect(coordinator.get("A")?.summary).toMatchObject({
      status: "unavailable",
      reason: "lateBaseline",
    });
  });

  it("a commit affects rollback eligibility but not the fixed contents summary", async () => {
    const { coordinator, take } = harness();
    await coordinator.prepare("A", CWD);
    start(coordinator);
    take.mockResolvedValueOnce(snapshot("after", CWD, "new-head"));
    await coordinator.settle("A");
    expect(coordinator.get("A")?.summary?.status).toBe("ready");
  });

  it("canceled or extension-handled prompts release their unused sampling window", async () => {
    const { coordinator } = harness();
    await coordinator.prepare("A", CWD);
    coordinator.cancelPrepared("A");
    expect(coordinator.get("A")).toBeNull();
    await coordinator.prepare("B", CWD);
    start(coordinator, "B");
    await coordinator.settle("B");
    expect(coordinator.get("B")?.summary?.status).toBe("ready");
  });

  it("cancellation while waiting for the preceding end snapshot cannot create a stale prepared baseline", async () => {
    const { coordinator, take } = harness();
    await coordinator.prepare("A", CWD);
    start(coordinator);
    const after = deferred<GitSnapshotResult>();
    take.mockImplementationOnce(() => after.promise);
    const finishing = coordinator.settle("A");
    const preparing = coordinator.prepare("A", CWD);
    await Promise.resolve();
    coordinator.cancelPrepared("A");
    after.resolve(snapshot("after"));
    await finishing;
    await preparing;
    expect(take).toHaveBeenCalledTimes(2);
    expect(coordinator.get("A")?.settled).toBe(true);
    await coordinator.prepare("B", CWD);
    start(coordinator, "B");
    await coordinator.settle("B");
    expect(coordinator.get("B")?.summary?.status).toBe("ready");
  });

  it("does not create summaries for runs without a tool anchor", async () => {
    const { coordinator } = harness();
    await coordinator.prepare("A", CWD);
    coordinator.handle("A", CWD, { type: "agent_start" } satisfies PiAgentEvent);
    await coordinator.settle("A");
    expect(coordinator.get("A")?.summary).toBeNull();
  });
});
