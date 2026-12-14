import { expect, it, vi } from "vitest";
import { MCP_IPC } from "../../shared/ipc";

type Handler = (event: unknown, req: unknown) => Promise<unknown> | unknown;
const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  probe: vi.fn(),
  reload: vi.fn(),
  save: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: (key: string, handler: Handler) => mocks.handlers.set(key, handler) },
}));
vi.mock("../settings/settings", () => ({ getSettings: () => ({ piExecutablePath: "pi" }) }));
vi.mock("../session/piLauncher", () => ({
  resolvePiCommand: () => ({ piPath: "pi" }),
  readPiVersion: async () => "1.10.0",
}));
vi.mock("../session/piSession", () => ({
  listLiveSessions: () => ["live"],
  reloadSessionConfig: mocks.reload,
}));
vi.mock("./mcpConfig", () => ({ listUserMcpConfig: () => ({}), saveServerEntry: mocks.save }));
vi.mock("./mcpProbe", () => ({ probeMcpServers: mocks.probe }));

import { registerMcpIpc } from "./mcpIpc";

it("读取、保存与重载不连接 MCP，只有显式探测才执行 pi mcp list", async () => {
  registerMcpIpc();
  const invoke = (key: string, req: unknown = {}) => mocks.handlers.get(key)?.({}, req);
  expect(await invoke(MCP_IPC.list)).toEqual({ ok: true, data: {} });
  const rename = { name: "renamed", previousName: "old", config: { command: "npx -y server" } };
  expect(await invoke(MCP_IPC.save, rename)).toEqual({ ok: true, data: null });
  expect(mocks.save).toHaveBeenCalledWith(rename);
  expect(await invoke(MCP_IPC.reloadSessions)).toEqual({
    ok: true,
    data: { reloaded: ["live"], failures: [] },
  });
  expect(mocks.reload).toHaveBeenCalledWith("live");
  expect(mocks.probe).not.toHaveBeenCalled();
  await invoke(MCP_IPC.probe, { cwd: "D:/project" });
  expect(mocks.probe).toHaveBeenCalledExactlyOnceWith("D:/project");
});
