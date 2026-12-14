/**
 * 端到端闭环（docs/design/123 验收）：真起一个「假 pi」子进程，验证
 * stdout 上的 `extension_ui_request` → 渲染层推送 → 渲染层作答 → stdin 上的
 * `extension_ui_response` 全链路走通。
 *
 * 这一步是根因 2 的实质修复点：以前这条记录进来会被事件白名单丢掉，pi 侧工具永挂。
 * 只 mock 掉 Electron 与旁路依赖，子进程与 JSONL 收发都是真的。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const bag = vi.hoisted(() => ({
  pushes: [] as Array<{ channel: string; message: Record<string, unknown> }>,
  outFile: "",
  script: [
    "const fs = require('node:fs');",
    "const out = process.argv[1];",
    "fs.appendFileSync(out, 'ready\\n');",
    "process.stdout.write(JSON.stringify({",
    "  type: 'extension_ui_request', id: 'r1', method: 'select',",
    "  title: '选一个', options: ['a', 'b'],",
    "}) + '\\n');",
    "process.stdin.on('data', (chunk) => {",
    "  for (const line of String(chunk).split('\\n')) {",
    "    if (line.trim()) fs.appendFileSync(out, line + '\\n');",
    "  }",
    "});",
  ].join("\n"),
}));

vi.mock("../window/createMainWindow", () => ({
  getMainWindow: () => ({
    webContents: {
      send: (channel: string, message: Record<string, unknown>) => {
        bag.pushes.push({ channel, message });
      },
    },
  }),
}));
vi.mock("../settings/settings", () => ({ getSettings: () => ({}) }));
vi.mock("../view/viewHost", () => ({
  ensureViewHost: async () => null,
  closeSessionViews: () => {},
  retainSessionViews: () => {},
  getViewHostRendezvousPath: () => "",
}));
vi.mock("../extension/contributionCatalog", () => ({
  getCatalogSnapshot: () => ({ entries: [] }),
}));
vi.mock("./piLauncher", () => ({
  resolvePiCommand: () => ({ file: process.execPath, args: ["-e", bag.script, bag.outFile] }),
}));

import { SESSION_IPC, SESSION_UI_IPC } from "../../shared/ipc";
import { createSessionRunSignalTracker } from "../../shared/sessionRunSignals";
import { fetchAvailableModelsOnce } from "./piModelList";
import {
  disposeSession,
  fetchAvailableModels,
  fetchSessionState,
  reloadSessionConfig,
  respondSessionUi,
  setSessionModel,
  startSession,
} from "./piSession";
import { markRuntimeReady } from "./runtimeCoordinator";
import { subscribeSessionEvents } from "./sessionEvents";

/** 轮询等待（真定时器：子进程 IO 不受 fake timers 驱动）。 */
async function waitFor<T>(read: () => T | null | undefined, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("等待超时");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function uiPushes(type: string): Record<string, unknown>[] {
  return bag.pushes
    .filter((p) => p.message.type === type && p.message.sessionId)
    .map((p) => p.message);
}

let dir: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-extui-"));
  bag.outFile = path.join(dir, "stdin.log");
});

afterAll(() => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // 测试目录清理失败不影响结论
  }
});

describe("extension_ui_request 端到端（docs/design/123）", () => {
  it("stdout 请求 → 渲染层推送 → 作答写回 stdin", async () => {
    const sessionId = await startSession({ cwd: dir });

    const pushed = await waitFor(() => uiPushes("request")[0] ?? null);
    expect(pushed).toMatchObject({
      sessionId,
      type: "request",
      id: "r1",
      payload: { method: "select", title: "选一个", options: ["a", "b"] },
    });

    expect(respondSessionUi(sessionId, "r1", { value: "b" })).toBe(true);

    const line = await waitFor(() =>
      fs
        .readFileSync(bag.outFile, "utf8")
        .split("\n")
        .find((l) => l.includes("extension_ui_response")),
    );
    expect(JSON.parse(line)).toEqual({ type: "extension_ui_response", id: "r1", value: "b" });

    // 应答成功后撤窗通知
    const settled = await waitFor(() => uiPushes("settled")[0] ?? null);
    expect(settled).toMatchObject({ sessionId, id: "r1", payload: { reason: "answered" } });

    // 重复应答不再写回
    expect(respondSessionUi(sessionId, "r1", { value: "a" })).toBe(false);

    disposeSession(sessionId);
  }, 20000);
});

const diagnosticScript = String.raw`
  const send = data => process.stdout.write(JSON.stringify(data) + '\n');
  const warn = () => {
    console.error('Warning: models.json error: Invalid models.json schema:\n  - contextWindow: Expected number\n\nFile: /test/models.json');
    send({ type: 'extension_error', extensionPath: '/private/demo.ts', event: 'session_start', error: 'Oops\nstack' });
    send({ type: 'entry_appended', debug: 'private' });
  };
  let saved = false;
  const probe = process.argv.includes('--no-session');
  if (!probe) warn();
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { type, id, modelId } = JSON.parse(line);
    if (modelId === 'quit') {
      console.error('Error: fatal');
      process.exitCode = 7;
      process.stdin.destroy();
      return;
    }
    if (type === 'new_session' || type === 'switch_session') {
      // 同一实例首次重载不重发 stderr，切回已保存的会话时模拟旧版重复警告。
      if (saved) warn();
      saved = true;
    }
    const data = type === 'get_available_models' ? { models: [] } : saved ? { sessionFile: 'saved.jsonl' } : {};
    send({ type: 'response', id, success: type !== 'set_model', error: 'denied', data });
    if (probe) setTimeout(() => { warn(); process.stdin.destroy(); }, 5);
  });
`;

describe("pi RPC 诊断", () => {
  it("重载、切换时重复警告只发一次 notice，真实拒绝和非零退出仍生效", async () => {
    const original = bag.script;
    bag.script = diagnosticScript;
    const id = await startSession({ cwd: dir });
    const output = (channel: string) =>
      bag.pushes
        .filter((item) => item.channel === channel && item.message.sessionId === id)
        .map((item) => item.message);
    try {
      await expect(fetchSessionState(id)).resolves.toEqual({});
      markRuntimeReady(id);
      for (let i = 0; i < 3; i++) {
        if (i) await expect(reloadSessionConfig(id)).resolves.toEqual({ switched: true });
        await expect(fetchAvailableModels(id)).rejects.toThrow(/contextWindow/);
      }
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
    } finally {
      disposeSession(id);
      bag.script = original;
    }
  }, 15000);

  it.each(["new_session", "switch_session"])("扩展取消 %s 时不报告重载成功", async (command) => {
    const original = bag.script;
    bag.script = `
      const saved = process.argv.includes('--session');
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const { type, id } = JSON.parse(line);
        const data = type === 'get_state' ? (saved ? { sessionFile: 'saved.jsonl' } : {})
          : { cancelled: type === (saved ? 'switch_session' : 'new_session') };
        console.log(JSON.stringify({ type: 'response', id, success: true, data }));
      });
    `;
    const sessionFile = command === "switch_session" ? path.join(dir, "saved.jsonl") : undefined;
    const id = await startSession({ cwd: dir, sessionFile });
    try {
      markRuntimeReady(id);
      await expect(reloadSessionConfig(id)).rejects.toThrow(/取消|cancelled/i);
    } finally {
      disposeSession(id);
      bag.script = original;
    }
  });

  it("任务中收到配置和扩展警告时，提示音和任务结算仍各完成一次", async () => {
    const original = bag.script;
    bag.script = `
      const send = data => console.log(JSON.stringify(data));
      process.stdin.once('data', () => {
        send({ type: 'agent_start' });
        console.error('Warning: Could not restore model a/b. Using c/d');
        send({ type: 'extension_error', extensionPath: 'demo.ts', event: 'turn_start', error: 'oops' });
        setTimeout(() => {
          send({ type: 'agent_end' });
          send({ type: 'agent_settled' });
          send({ type: 'response', id: 1, success: true, data: {} });
        }, 100);
      });
    `;
    const id = await startSession({ cwd: dir });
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
      await fetchSessionState(id);
      await waitFor(() => uiPushes("notice").filter((item) => item.sessionId === id).length === 2);
      expect(sounds).toEqual(["started", "completed"]);
      expect(outcomes).toEqual(["started", "completed"]);
    } finally {
      unsubscribe();
      disposeSession(id);
      bag.script = original;
    }
  });

  it("短连在 RPC 回包前退出时保留真实错误与退出码，忽略先到的警告", async () => {
    const original = bag.script;
    bag.script = `
      console.error('Warning: No models available.');
      process.stderr.write('Error: startup configuration failure');
      process.exitCode = 23;
    `;
    try {
      await expect(fetchAvailableModelsOnce()).rejects.toThrow(
        /23.*Error: startup configuration failure/,
      );
    } finally {
      bag.script = original;
    }
  });

  it("短连空列表等待迟到的 stderr 提示", async () => {
    const original = bag.script;
    bag.script = diagnosticScript;
    try {
      await expect(fetchAvailableModelsOnce()).rejects.toThrow(/contextWindow/);
    } finally {
      bag.script = original;
    }
  });
});
