import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSdkProcessFixture } from "../../test/sdkProcessFixture";

const fork = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({
  utilityProcess: { fork },
  powerMonitor: { on: vi.fn(), off: vi.fn() },
}));
vi.mock("../settings/settings", () => ({
  getSettings: () => ({
    sessionIdleReclaimMinutes: 30,
    maxParallelSessions: 8,
  }),
}));
vi.mock("../window/createMainWindow", () => ({
  getMainWindow: () => ({
    webContents: { send: vi.fn() },
  }),
}));
vi.mock("../proc/procService", () => ({
  procService: {
    noteSessionDisposed: vi.fn(),
    noteSessionFile: vi.fn(),
    noteBashStart: vi.fn(),
    noteBashEnd: vi.fn(),
  },
}));
vi.mock("../view/viewHost", () => ({
  hasSessionModal: () => false,
  ensureViewHost: async () => null,
  closeSessionViews: vi.fn(),
  retainSessionViews: vi.fn(),
  getViewHostRendezvousPath: () => "",
}));
vi.mock("../extension/contributionCatalog", () => ({
  getCatalogSnapshot: () => ({ fingerprint: "test" }),
}));

import { setBackgroundJobProbe } from "./backgroundJobs";
import { disposeIdleSession } from "./disposeIdleSession";
import { __resetIdleReclaimForTests, noteViewingSession, scanIdleSessions } from "./idleReclaim";
import {
  disposeSession,
  fetchSessionState,
  hasPendingSessionRequests,
  hasSession,
  listLiveSessions,
  promptSession,
  respondSessionUi,
  startSession,
  waitForSessionDisposal,
} from "./piSession";
import {
  __resetRuntimeCoordinatorForTests,
  ensureSessionReady,
  getRuntimeState,
  listIdleReclaimCandidates,
  markRuntimeReady,
} from "./runtimeCoordinator";

const BASE = 1_000_000;
const THRESHOLD = 30 * 60_000;
let now = BASE;
let detach = () => {};
let state = { isStreaming: false, isCompacting: false, pendingMessageCount: 0 };
let fixture: ReturnType<typeof createSdkProcessFixture>;

beforeEach(() => {
  now = BASE;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  state = { isStreaming: false, isCompacting: false, pendingMessageCount: 0 };
  fork.mockReset().mockImplementation(() => {
    fixture = createSdkProcessFixture();
    fixture.onRequest.mockImplementation(({ id, command }) => {
      if (command.op === "prompt" && command.message === "pending") return;
      if (command.op === "prompt") {
        fixture.emit({ kind: "event", event: { type: "agent_start" } });
        fixture.emit({ kind: "event", event: { type: "agent_end", willRetry: true } });
        fixture.emit({ kind: "event", event: { type: "auto_retry_start", attempt: 1 } });
      }
      fixture.emit({
        kind: "result",
        id,
        ok: true,
        data: command.op === "state" ? state : { disposition: "started" },
      });
    });
    return fixture.child;
  });
  __resetIdleReclaimForTests();
  __resetRuntimeCoordinatorForTests();
  detach = setBackgroundJobProbe(() => false);
});

afterEach(async () => {
  const ids = listLiveSessions();
  for (const id of ids) disposeSession(id);
  await Promise.all(ids.map(waitForSessionDisposal));
  detach();
  __resetIdleReclaimForTests();
  __resetRuntimeCoordinatorForTests();
  vi.restoreAllMocks();
});

async function launch() {
  const id = await startSession({ cwd: process.cwd() });
  await fetchSessionState(id, 5000);
  markRuntimeReady(id);
  return id;
}
function age() {
  now += THRESHOLD + 1;
  noteViewingSession({ sessionId: null, sessionPage: false });
}

describe("空闲回收的 SDK 消息与子进程生命周期", () => {
  it("设置页手动关闭无需等待回收阈值，核对后结束对应进程", async () => {
    const id = await launch();
    expect(await disposeIdleSession(id)).toBe("ended");
    expect(hasSession(id)).toBe(false);
    expect(getRuntimeState(id)).toBe("cold");
    await waitForSessionDisposal(id);
  });
  it("设置页关闭核对 SDK 后发现排队消息，进程继续存活", async () => {
    state = { isStreaming: false, isCompacting: false, pendingMessageCount: 1 };
    const id = await launch();
    expect(await disposeIdleSession(id)).toBe("busy");
    expect(hasSession(id)).toBe(true);
  });
  it("空闲进程干净退出，可用同 id 再启动", async () => {
    const id = await launch();
    age();
    expect((await scanIdleSessions()).reclaimed).toEqual([id]);
    expect(hasSession(id)).toBe(false);
    expect(getRuntimeState(id)).toBe("cold");
    const previous = fixture;
    expect(previous.child.postMessage).toHaveBeenLastCalledWith({ kind: "stop" });
    await startSession({ sessionId: id, cwd: process.cwd() });
    expect(fork).toHaveBeenCalledTimes(2);
    previous.emit({ kind: "event", event: { type: "agent_start" } });
    expect(getRuntimeState(id)).toBe("starting");
    expect(hasSession(id)).toBe(true);
    expect(await fetchSessionState(id, 5000)).toMatchObject({ isStreaming: false });
  });
  it("长期没有响应的 prompt 即使 runtime idle 也不关闭", async () => {
    const id = await launch();
    const prompt = promptSession(id, "pending").catch(() => undefined);
    age();
    expect(hasPendingSessionRequests(id)).toBe(true);
    expect(getRuntimeState(id)).toBe("idle");
    expect((await scanIdleSessions()).reclaimed).toEqual([]);
    expect(hasSession(id)).toBe(true);
    disposeSession(id);
    await Promise.all([prompt, waitForSessionDisposal(id)]);
  });
  it.each([
    { isStreaming: true, isCompacting: false, pendingMessageCount: 0 },
    { isStreaming: false, isCompacting: true, pendingMessageCount: 0 },
    { isStreaming: false, isCompacting: false, pendingMessageCount: 1 },
  ])("真实状态 %j 拦住过期的本地 idle", async (reported) => {
    state = reported;
    const id = await launch();
    age();
    expect((await scanIdleSessions()).reclaimed).toEqual([]);
    expect(hasSession(id)).toBe(true);
  });
  it("agent_end 和重试不会变为空闲，agent_settled 才重新计时", async () => {
    const id = await launch();
    await promptSession(id, "retry");
    expect(getRuntimeState(id)).toBe("busy");
    age();
    expect((await scanIdleSessions()).reclaimed).toEqual([]);
    fixture.emit({ kind: "event", event: { type: "agent_settled" } });
    expect(getRuntimeState(id)).toBe("idle");
    expect(listIdleReclaimCandidates().find((item) => item.sessionId === id)?.lastActivityAt).toBe(
      now,
    );
    expect((await scanIdleSessions()).reclaimed).toEqual([]);
    expect(hasSession(id)).toBe(true);
  });
  it("未答扩展请求保持进程，答复后重新计时", async () => {
    const id = await launch();
    fixture.emit({
      kind: "ui",
      request: { id: "question", method: "confirm", title: "Continue?" },
    });
    age();
    expect((await scanIdleSessions()).reclaimed).toEqual([]);
    now += 1000;
    expect(respondSessionUi(id, "question", { confirmed: true })).toBe(true);
    expect(listIdleReclaimCandidates().find((item) => item.sessionId === id)?.lastActivityAt).toBe(
      now,
    );
    expect((await scanIdleSessions()).reclaimed).toEqual([]);
  });
  it("按 id 复用已热会话也必须更新使用时刻", async () => {
    const id = await launch();
    age();
    await ensureSessionReady({ sessionId: id, reason: "send" });
    expect(listIdleReclaimCandidates().find((item) => item.sessionId === id)?.lastActivityAt).toBe(
      now,
    );
    expect((await scanIdleSessions()).reclaimed).toEqual([]);
    expect(hasSession(id)).toBe(true);
  });
});
