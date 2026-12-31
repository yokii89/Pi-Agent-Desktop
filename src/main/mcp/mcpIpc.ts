import { ipcMain } from "electron";
import { t } from "../../shared/i18n";
import type {
  IpcResult,
  McpReloadResult,
  McpSaveServerRequest,
  McpSessionCommandRequest,
  SessionId,
} from "../../shared/ipc";
import { MCP_IPC } from "../../shared/ipc";
import { envelope, envelopeAsync } from "../ipc/envelope";
import {
  fetchSlashCommands,
  hasSession,
  listLiveSessions,
  promptSession,
  reloadSessionConfig,
} from "../session/piSession";
import { listUserMcpConfig, removeServerEntry, saveServerEntry } from "./mcpConfig";
import { searchMarket } from "./mcpMarket";
import { probeMcpServers } from "./mcpProbe";

/** 只有会话已注册的扩展命令才能安全地通过提示词接口执行。 */
function hasSlashCommand(data: unknown, name: string): boolean {
  const raw =
    data && typeof data === "object" && Array.isArray((data as { commands?: unknown }).commands)
      ? (data as { commands: unknown[] }).commands
      : [];
  return raw.some(
    (item) => item && typeof item === "object" && (item as { name?: unknown }).name === name,
  );
}

/** MCP 管理面板的 IPC 域（docs/design/39）。 */
export function registerMcpIpc(): void {
  ipcMain.handle(MCP_IPC.list, (): IpcResult<unknown> => envelope(() => listUserMcpConfig()));

  ipcMain.handle(
    MCP_IPC.probe,
    (_event, req: { cwd?: unknown }): Promise<IpcResult<unknown>> =>
      envelopeAsync(() => probeMcpServers(typeof req?.cwd === "string" ? req.cwd : null)),
  );

  ipcMain.handle(
    MCP_IPC.save,
    (_event, req: McpSaveServerRequest): IpcResult<null> =>
      envelope(() => {
        if (!req || typeof req.name !== "string" || typeof req.config !== "object") {
          throw new Error("无效的 MCP server 配置");
        }
        saveServerEntry({ ...req, previousName: req.previousName ?? null });
        return null;
      }),
  );

  ipcMain.handle(
    MCP_IPC.remove,
    (_event, req: { name?: unknown }): IpcResult<null> =>
      envelope(() => {
        if (typeof req?.name !== "string" || !req.name) throw new Error("无效的 server 名");
        removeServerEntry(req.name);
        return null;
      }),
  );

  ipcMain.handle(
    MCP_IPC.marketSearch,
    (_event, req: { query?: unknown; cursor?: unknown }): Promise<IpcResult<unknown>> =>
      envelopeAsync(async () => {
        if (typeof req?.query !== "string") throw new Error("无效的市场搜索词");
        return searchMarket({
          query: req.query,
          cursor: typeof req.cursor === "string" ? req.cursor : null,
        });
      }),
  );

  ipcMain.handle(
    MCP_IPC.sessionCommand,
    (_event, req: McpSessionCommandRequest): Promise<IpcResult<{ sessionId: SessionId }>> =>
      envelopeAsync(async () => {
        if (!req || typeof req.serverName !== "string" || !req.serverName) {
          throw new Error("无效的 server 名");
        }
        if (req.action !== "login" && req.action !== "logout" && req.action !== "reconnect") {
          throw new Error("无效的 /mcp 动作");
        }
        // 指定会话已死时回退到任一存活实例（登录态存 mcp-auth.json，全局共享）
        const requested = typeof req.sessionId === "string" ? req.sessionId : null;
        const sessionId = requested && hasSession(requested) ? requested : listLiveSessions()[0];
        if (!sessionId || !hasSession(sessionId)) {
          throw new Error("没有活跃的 pi 会话");
        }
        // 未注册 /mcp 时，prompt 会把命令文本当作普通消息发给模型。
        if (!hasSlashCommand(await fetchSlashCommands(sessionId), "mcp")) {
          throw new Error(t("mcp.error.commandUnavailable"));
        }
        const command = `/mcp ${req.action} ${req.serverName}`;
        if (req.action === "login") {
          // 登录会等待浏览器授权回调，不能让 IPC 一直挂到 OAuth 完成。
          void promptSession(sessionId, command).catch(() => {});
        } else {
          // logout / reconnect 立即完成；超时兜底防 pi 无应答
          await promptSession(sessionId, command, { timeoutMs: 20_000 });
        }
        return { sessionId };
      }),
  );

  ipcMain.handle(
    MCP_IPC.reloadSessions,
    (_event, req: { sessionIds?: SessionId[] }): Promise<IpcResult<McpReloadResult>> =>
      envelopeAsync(async () => {
        const targets =
          Array.isArray(req?.sessionIds) && req.sessionIds.length > 0
            ? req.sessionIds.filter((id) => hasSession(id))
            : listLiveSessions();
        const result: McpReloadResult = { reloaded: [], failures: [] };
        for (const sessionId of targets) {
          try {
            await reloadSessionConfig(sessionId);
            result.reloaded.push(sessionId);
          } catch (error) {
            result.failures.push({
              sessionId,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
        return result;
      }),
  );
}
