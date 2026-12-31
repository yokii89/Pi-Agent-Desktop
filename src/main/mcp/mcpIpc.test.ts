import { beforeEach, expect, it, vi } from "vitest";
import { t } from "../../shared/i18n";
import { MCP_IPC } from "../../shared/ipc";

type Handler = (event: unknown, req: unknown) => Promise<unknown> | unknown;
const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  commands: vi.fn(),
  prompt: vi.fn(),
  probe: vi.fn(),
  remove: vi.fn(),
  reload: vi.fn(),
  save: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: (key: string, handler: Handler) => mocks.handlers.set(key, handler) },
}));
vi.mock("../session/piSession", () => ({
  fetchSlashCommands: mocks.commands,
  hasSession: (id: string) => id === "live",
  listLiveSessions: () => ["live"],
  promptSession: mocks.prompt,
  reloadSessionConfig: mocks.reload,
}));
vi.mock("./mcpConfig", () => ({
  listUserMcpConfig: () => ({}),
  removeServerEntry: mocks.remove,
  saveServerEntry: mocks.save,
}));
vi.mock("./mcpProbe", () => ({ probeMcpServers: mocks.probe }));

import { registerMcpIpc } from "./mcpIpc";

registerMcpIpc();
beforeEach(() => {
  vi.clearAllMocks();
});

const invoke = (key: string, req: unknown = {}) => mocks.handlers.get(key)?.({}, req);

it("读取、保存、删除与重载不连接 MCP，只有显式探测才启动探测任务", async () => {
  expect(await invoke(MCP_IPC.list)).toEqual({ ok: true, data: {} });
  const rename = { name: "renamed", previousName: "old", config: { command: "npx -y server" } };
  expect(await invoke(MCP_IPC.save, rename)).toEqual({ ok: true, data: null });
  expect(mocks.save).toHaveBeenCalledWith(rename);
  expect(await invoke(MCP_IPC.remove, { name: "renamed" })).toEqual({ ok: true, data: null });
  expect(mocks.remove).toHaveBeenCalledWith("renamed");
  expect(await invoke(MCP_IPC.reloadSessions)).toEqual({
    ok: true,
    data: { reloaded: ["live"], failures: [] },
  });
  expect(mocks.reload).toHaveBeenCalledWith("live");
  expect(mocks.probe).not.toHaveBeenCalled();
  await invoke(MCP_IPC.probe, { cwd: "D:/project" });
  expect(mocks.probe).toHaveBeenCalledExactlyOnceWith("D:/project");
});

it("活会话未注册 /mcp 时不会把登录命令发给模型", async () => {
  mocks.commands.mockResolvedValueOnce({ commands: [{ name: "other" }] });
  const result = await invoke(MCP_IPC.sessionCommand, { serverName: "demo", action: "login" });
  expect(result).toEqual({ ok: false, error: t("mcp.error.commandUnavailable") });
  expect(mocks.prompt).not.toHaveBeenCalled();
});

it("指定会话结束后通过已注册 /mcp 的活会话登录", async () => {
  mocks.commands.mockResolvedValueOnce({ commands: [{ name: "mcp" }] });
  mocks.prompt.mockResolvedValueOnce("handled");
  const result = await invoke(MCP_IPC.sessionCommand, {
    sessionId: "closed",
    serverName: "demo",
    action: "login",
  });
  expect(result).toEqual({ ok: true, data: { sessionId: "live" } });
  expect(mocks.commands).toHaveBeenCalledWith("live");
  expect(mocks.prompt).toHaveBeenCalledExactlyOnceWith("live", "/mcp login demo");
});
