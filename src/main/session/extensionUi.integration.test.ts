import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_IPC, SESSION_UI_IPC } from "../../shared/ipc";
import { createSessionRunSignalTracker } from "../../shared/sessionRunSignals";
import { createSdkProcessFixture } from "../../test/sdkProcessFixture";
import {
  disposeSession,
  fetchAvailableModels,
  fetchSessionState,
  listLiveSessions,
  reloadSessionConfig,
  respondSessionUi,
  setSessionModel,
  startSession,
  waitForSessionDisposal,
} from "./piSession";
import { markRuntimeReady } from "./runtimeCoordinator";
import { subscribeSessionEvents } from "./sessionEvents";

const { fork, send } = vi.hoisted(() => ({ fork: vi.fn(), send: vi.fn() }));
vi.mock("electron", () => ({ utilityProcess: { fork } }));
vi.mock("../window/createMainWindow", () => ({
  getMainWindow: () => ({ webContents: { send } }),
}));
vi.mock("../settings/settings", () => ({ getSettings: () => ({}) }));
vi.mock("../view/viewHost", () => ({
  ensureViewHost: async () => null,
  closeSessionViews: vi.fn(),
  retainSessionViews: vi.fn(),
}));
vi.mock("../extension/contributionCatalog", () => ({
  getCatalogSnapshot: () => ({ entries: [] }),
}));

const cwd = process.cwd();
let fixture: ReturnType<typeof createSdkProcessFixture>;
beforeEach(() => {
  fixture = createSdkProcessFixture();
  fork.mockReset().mockReturnValueOnce(fixture.child);
  send.mockClear();
});
afterEach(async () => {
  const ids = listLiveSessions();
  for (const id of ids) disposeSession(id);
  await Promise.all(ids.map(waitForSessionDisposal));
});

function output(channel: string) {
  return send.mock.calls.filter(([key]) => key === channel).map(([, message]) => message);
}

describe("SDK 扩展对话框与诊断", () => {
  it("Runtime 请求单独投递，渲染层应答只向对应进程发送一次", async () => {
    const sessionId = await startSession({ cwd });
    const request = { id: "r1", method: "select", title: "选一个", options: ["a", "b"] };
    fixture.emit({ kind: "ui", request });
    expect(output(SESSION_UI_IPC.output)).toMatchObject([
      {
        sessionId,
        type: "request",
        id: "r1",
        payload: { method: "select", title: "选一个", options: ["a", "b"] },
      },
    ]);
    expect(respondSessionUi(sessionId, "r1", { value: "b" })).toBe(true);
    expect(respondSessionUi(sessionId, "r1", { value: "a" })).toBe(false);
    expect(fixture.child.postMessage.mock.calls).toStrictEqual([
      [{ kind: "open", target: { kind: "create" } }],
      [{ kind: "answer", answer: { id: "r1", value: "b" } }],
    ]);
    expect(output(SESSION_UI_IPC.output)[1]).toMatchObject({
      sessionId,
      type: "settled",
      id: "r1",
      payload: { reason: "answered" },
    });
    expect(output(SESSION_IPC.output)).toEqual([]);
  });

  it("原位重载保留上一次模型诊断，重复警告去重，不吞掉拒绝和非零退出", async () => {
    const id = await startSession({ cwd });
    const warn = () => {
      fixture.stderr(
        "Warning: models.json error: Invalid models.json schema:\n  - contextWindow: Expected number\n\nFile: /test/models.json\n",
      );
      fixture.emit({
        kind: "extensionError",
        detail: { extensionPath: "/private/demo.ts", event: "session_start", error: "Oops\nstack" },
      });
      fixture.emit({ kind: "event", event: { type: "entry_appended", debug: "private" } });
    };
    warn();
    let reloads = 0;
    fixture.onRequest.mockImplementation(({ id, command }) => {
      if (command.op === "setModel") {
        if (command.modelId === "quit") {
          fixture.stderr("Error: fatal");
          fixture.exit(7);
        } else fixture.emit({ kind: "result", id, ok: false, error: "denied" });
        return;
      }
      if (command.op === "reload" && ++reloads === 2) warn();
      fixture.emit({
        kind: "result",
        id,
        ok: true,
        data: command.op === "models" ? { models: [] } : undefined,
      });
    });
    markRuntimeReady(id);
    for (let i = 0; i < 3; i++) {
      if (i) await reloadSessionConfig(id);
      await expect(fetchAvailableModels(id)).rejects.toThrow(/contextWindow/);
    }
    expect(reloads).toBe(2);
    await expect(setSessionModel(id, "test", "denied")).rejects.toThrow("denied");
    const notices = output(SESSION_UI_IPC.output);
    expect(notices).toHaveLength(2);
    for (const message of notices) {
      expect(message).toMatchObject({ type: "notice", payload: { level: "warning" } });
    }
    expect(JSON.stringify(notices)).not.toMatch(/private|stack/);
    expect(output(SESSION_IPC.output)).toEqual([]);
    await expect(setSessionModel(id, "test", "quit")).rejects.toThrow(/已退出/);
    expect(output(SESSION_IPC.output)).toMatchObject([
      { type: "error", payload: "Error: fatal" },
      { type: "exit", payload: 7 },
    ]);
  });

  it.each([undefined, path.join(cwd, "saved.jsonl")])(
    "新建或恢复 %s 时重载不能切换文件或吞掉失败",
    async (sessionFile) => {
      const id = await startSession({ cwd, sessionFile });
      markRuntimeReady(id);
      const pending = reloadSessionConfig(id);
      const requestId = fixture.requestId({ op: "reload" });
      fixture.emit({ kind: "result", id: requestId, ok: false, error: "reload failed" });
      await expect(pending).rejects.toThrow("reload failed");
      expect(fork).toHaveBeenCalledTimes(1);
    },
  );

  it("配置和扩展警告不会重复触发任务结算或提示音", async () => {
    const id = await startSession({ cwd });
    const sounds: string[] = [];
    const outcomes: string[] = [];
    const sound = createSessionRunSignalTracker((_, signal) => sounds.push(signal.kind));
    const outcome = createSessionRunSignalTracker(
      (_, signal) => outcomes.push(signal.kind),
      "agent_settled",
    );
    const unsubscribe = subscribeSessionEvents((message) => {
      if (message.sessionId !== id) return;
      sound(message);
      outcome(message);
    });
    try {
      const state = fetchSessionState(id);
      const requestId = fixture.requestId({ op: "state" });
      fixture.emit({ kind: "event", event: { type: "agent_start" } });
      fixture.emit({ kind: "warning", message: "Could not restore model a/b. Using c/d" });
      fixture.emit({
        kind: "extensionError",
        detail: { extensionPath: "demo.ts", event: "turn_start", error: "oops" },
      });
      fixture.emit({ kind: "event", event: { type: "agent_end" } });
      fixture.emit({ kind: "event", event: { type: "agent_settled" } });
      fixture.emit({ kind: "result", id: requestId, ok: true, data: {} });
      await state;
      await vi.waitFor(() => expect(output(SESSION_UI_IPC.output)).toHaveLength(2));
      expect(sounds).toEqual(["started", "completed"]);
      expect(outcomes).toEqual(["started", "completed"]);
    } finally {
      unsubscribe();
    }
  });
});
