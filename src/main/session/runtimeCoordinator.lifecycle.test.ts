import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  alive: new Set<string>(),
  start: vi.fn(),
  probe: vi.fn(),
  dispose: vi.fn(),
  fingerprint: new Map<string, string>(),
}));
vi.mock("./piSession", () => ({
  hasSession: (id: string) => fake.alive.has(id),
  getSessionPid: (id: string) => (fake.alive.has(id) ? 1234 : null),
  startSession: fake.start,
  fetchSessionState: fake.probe,
  disposeSession: fake.dispose,
  waitForSessionDisposal: async () => {},
}));
vi.mock("../window/createMainWindow", () => ({ getMainWindow: () => null }));
vi.mock("../extension/contributionCatalog", () => ({
  getCatalogSnapshot: (cwd: string | null) => ({
    fingerprint: fake.fingerprint.get(cwd ?? "user") ?? cwd ?? "user",
  }),
}));

import {
  __resetRuntimeCoordinatorForTests,
  assertNoModeTransition,
  ensureSessionReady,
  getRuntimeState,
  listLiveSessionSnapshots,
  listRuntimeSnapshots,
  markRuntimeActivity,
  markRuntimeExit,
  noteRuntimeTouched,
  noteSessionSpawned,
  noteWatchedSession,
  onRuntimeActivity,
  waitRuntimeReady,
  withActivationLock,
} from "./runtimeCoordinator";

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  fake.alive.clear();
  fake.fingerprint.clear();
  __resetRuntimeCoordinatorForTests();
  fake.probe.mockResolvedValue({ isStreaming: false });
  fake.start.mockImplementation(
    async (req: {
      sessionId: string;
      cwd?: string;
      sessionFile?: string;
      reason?: "send" | "view-action";
    }) => {
      fake.alive.add(req.sessionId);
      noteSessionSpawned({
        sessionId: req.sessionId,
        cwd: req.cwd ?? "project",
        sessionFile: req.sessionFile ?? null,
        reason: req.reason,
      });
      return req.sessionId;
    },
  );
  fake.dispose.mockImplementation((id: string) => fake.alive.delete(id));
});
afterEach(() => vi.useRealTimers());

describe("runtime lifecycle", () => {
  it("reading empty snapshots, viewing and dwelling never creates a Runtime", () => {
    noteWatchedSession("cold-history");
    noteRuntimeTouched("cold-history");
    expect(listRuntimeSnapshots()).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(listLiveSessionSnapshots()).toEqual([]);
    expect(fake.start).not.toHaveBeenCalled();
    expect(fake.probe).not.toHaveBeenCalled();
  });
  it("存活清单只读内存，浏览和心跳不会启动 Runtime", () => {
    for (const [sessionId, reason] of [
      ["normal", "manual"],
      ["second", "send"],
      ["ended", "manual"],
    ] as const) {
      noteSessionSpawned({ sessionId, reason, cwd: "project", sessionFile: null });
    }
    fake.alive.add("normal");
    fake.alive.add("second");
    const initial = listLiveSessionSnapshots();
    expect(initial.map((row) => row.sessionId)).toEqual(["normal", "second"]);
    expect(initial.every((row) => row.pid === 1234)).toBe(true);
    expect(listRuntimeSnapshots().some((row) => row.sessionId === "second")).toBe(true);

    vi.advanceTimersByTime(60_000);
    expect(listLiveSessionSnapshots()).toEqual(initial);
    expect(fake.probe).not.toHaveBeenCalled();
    expect(fake.start).not.toHaveBeenCalled();
    fake.alive.delete("normal");
    expect(listLiveSessionSnapshots().map((row) => row.sessionId)).toEqual(["second"]);
  });
  it("reuses the same id without restarting, preserves actual cwd and ownership", async () => {
    await ensureSessionReady({ sessionId: "a", cwd: "project", reason: "send" });
    await ensureSessionReady({ sessionId: "a", reason: "view-action" });
    expect(fake.start).toHaveBeenCalledTimes(1);
    expect(listRuntimeSnapshots()[0]).toMatchObject({
      cwd: "project",
      createdBy: "send",
      staleExtension: false,
    });
    expect(fake.dispose).not.toHaveBeenCalled();
  });

  it("waits for RPC and merges concurrent ready probes", async () => {
    fake.alive.add("a");
    noteSessionSpawned({ sessionId: "a", cwd: "A", sessionFile: null });
    let resolve!: (value: object) => void;
    fake.probe.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const first = waitRuntimeReady("a");
    const second = waitRuntimeReady("a");
    expect(listRuntimeSnapshots()[0]?.state).toBe("starting");
    expect(fake.probe).toHaveBeenCalledTimes(1);
    markRuntimeActivity("a", "busy");
    resolve({ isStreaming: true });
    await Promise.all([first, second]);
    expect(listRuntimeSnapshots()[0]?.state).toBe("busy");
  });

  it("reuses a live historical file under its authoritative id", async () => {
    await ensureSessionReady({
      sessionId: "a",
      sessionFile: "saved.jsonl",
      cwd: "A",
      reason: "send",
    });
    expect(
      await ensureSessionReady({ sessionId: "other", sessionFile: "saved.jsonl", reason: "send" }),
    ).toEqual({ sessionId: "a", reused: true });
    expect(fake.start).toHaveBeenCalledTimes(1);
    expect(fake.probe).toHaveBeenCalledTimes(1);
  });

  it("settles all startup waiters when the child exits", async () => {
    let fail!: (error: Error) => void;
    fake.probe.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    const first = ensureSessionReady({ sessionId: "a", reason: "send" });
    await vi.advanceTimersByTimeAsync(0);
    const second = ensureSessionReady({ sessionId: "a", reason: "view-action" });
    const checks = Promise.all([
      expect(first).rejects.toMatchObject({ code: "runtime-ready-timeout" }),
      expect(second).rejects.toMatchObject({ code: "runtime-ready-timeout" }),
    ]);
    fake.alive.delete("a");
    markRuntimeExit("a");
    fail(new Error("process exited"));
    await vi.advanceTimersByTimeAsync(200);
    await checks;
    expect(fake.start).toHaveBeenCalledTimes(1);
    expect(fake.alive.size).toBe(0);
  });

  it("failed explicit startup can retry without retaining its rejected Promise", async () => {
    fake.start.mockRejectedValueOnce(new Error("spawn failed"));
    await expect(ensureSessionReady({ sessionId: "a", reason: "send" })).rejects.toMatchObject({
      code: "spawn-failed",
    });
    expect(getRuntimeState("a")).toBe("failed");
    expect(await ensureSessionReady({ sessionId: "a", reason: "send" })).toEqual({
      sessionId: "a",
      reused: false,
    });
    expect(getRuntimeState("a")).toBe("idle");
    expect(fake.start).toHaveBeenCalledTimes(2);
  });

  it("idle 只由会话级收口点发出：监听器收到 busy→idle，退订后不再回调", () => {
    fake.alive.add("a");
    noteSessionSpawned({ sessionId: "a", cwd: "A", sessionFile: null });
    const seen: string[] = [];
    const off = onRuntimeActivity((sessionId, activity) => {
      seen.push(`${sessionId}:${activity}`);
    });
    markRuntimeActivity("a", "busy");
    markRuntimeActivity("a", "idle");
    off();
    markRuntimeActivity("a", "busy");
    // docs/design/76 §6.4：piSession 只在 agent_settled 上发 idle，
    // 所以回填 finishedAt 的一方不再需要 willRetry 例外就能拿到真正的收口时刻
    expect(seen).toEqual(["a:busy", "a:idle"]);
    expect(getRuntimeState("a")).toBe("busy");
  });

  it("classifies an unanswered probe and disposes only its new process", async () => {
    fake.probe.mockImplementation(
      (_id: string, timeout: number) =>
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), timeout)),
    );
    const start = ensureSessionReady({ sessionId: "a" });
    const check = expect(start).rejects.toMatchObject({ code: "runtime-ready-timeout" });
    await vi.advanceTimersByTimeAsync(15_000);
    await check;
    expect(fake.dispose).toHaveBeenCalledWith("a");
    expect(listRuntimeSnapshots()[0]?.state).toBe("failed");
  });

  it("stale compares each project's own fingerprint and resets after restart", async () => {
    await ensureSessionReady({ sessionId: "a", cwd: "A" });
    await ensureSessionReady({ sessionId: "b", cwd: "B" });
    fake.fingerprint.set("A", "A2");
    expect(listRuntimeSnapshots().map((r) => r.staleExtension)).toEqual([true, false]);
    fake.alive.delete("a");
    await ensureSessionReady({ sessionId: "a", cwd: "A" });
    expect(listRuntimeSnapshots().find((r) => r.sessionId === "a")?.staleExtension).toBe(false);
  });

  it("activation locks merge duplicate work and block only their session", async () => {
    let finish!: () => void;
    const work = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const first = withActivationLock("a", "plan", work);
    const second = withActivationLock("a", "plan", work);
    expect(first).toBe(second);
    expect(work).toHaveBeenCalledTimes(1);
    expect(() => assertNoModeTransition("a")).toThrow();
    expect(() => assertNoModeTransition("b")).not.toThrow();
    finish();
    await first;
    expect(() => assertNoModeTransition("a")).not.toThrow();
  });
});
