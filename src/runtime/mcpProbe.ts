import { existsSync } from "node:fs";
import path from "node:path";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { McpServerReport } from "../shared/ipc";
import type { PiSdk } from "./runtimeSettings";
import { loadMcpModules } from "./sdkInternals";

// 项目级报告也用于区分 HTTP 和本地命令；只保留来源，不带凭据、路径或查询串。
function httpOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "https://…";
  }
}

/** 仅显式探测会连接服务器。与 pi 的独立探测一致，项目配置必须已有明确的信任记录。 */
export async function probeMcp(sdk: PiSdk, cwd: string, agentDir: string, signal: AbortSignal) {
  const [config, mcp] = await loadMcpModules();
  const projectTrusted = new sdk.ProjectTrustStore(agentDir).get(cwd) === true;
  const loaded = config.loadMcpConfig({ agentDir, cwd, projectTrusted });
  const credentials = new mcp.McpOAuthCredentialStore();
  const log = new mcp.McpServerLog(path.join(agentDir, "mcp.log"));
  let models: Promise<ModelRuntime> | undefined;
  const providerToken = async (provider: string) => {
    models ??= sdk.ModelRuntime.create({
      authPath: path.join(agentDir, "auth.json"),
      modelsPath: path.join(agentDir, "models.json"),
      refreshOnCreate: false,
    });
    try {
      return (await (await models).getAuth(provider))?.auth.apiKey;
    } catch {
      // 由 MCP 握手判定是否需要重新登录。
      return undefined;
    }
  };
  const reports = loaded.servers.map(async (entry): Promise<McpServerReport> => {
    const server = entry.config;
    const report: McpServerReport = {
      name: entry.name,
      scope: entry.scope ?? "global",
      source: entry.source,
      override: entry.override,
      enabled: server.enabled !== false,
      exposure: server.exposure ?? "codemode",
      // 参数、请求头和完整 URL 都可能带令牌，不在报告中回传。
      transport: "url" in server ? httpOrigin(server.url) : server.command,
      state: "disabled",
      tools: [],
    };
    if (!report.enabled) return report;
    signal.throwIfAborted();
    const connection = new mcp.McpServerConnection({
      entry,
      cwd,
      credentials,
      providerToken,
      log,
      createTransport: mcp.createDefaultTransport,
      onTools: () => {},
    });
    const cancel = () => {
      void connection.close().catch(() => {});
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      // 连接失败也有完整状态，不能用单台服务器的失败掩盖其它报告。
      await connection.getClient().catch(() => undefined);
      report.state = connection.state;
      report.tools = connection.tools.map((tool) => tool.name);
      for (const name of report.tools) {
        const exposure = config.getMcpToolExposure(server, name);
        if (exposure !== report.exposure) {
          report.toolExposure ??= Object.create(null) as Record<string, string>;
          report.toolExposure[name] = exposure;
        }
      }
      // SDK 的错误可能拼接 URL、响应正文或服务端 stderr，诊断只转发常见系统错误码。
      if (connection.state !== "connected") {
        report.error = connection.error?.match(
          /\b(?:ENOENT|EACCES|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET)\b/,
        )?.[0];
      }
      return report;
    } finally {
      signal.removeEventListener("abort", cancel);
      await connection.close();
    }
  });
  const results = await Promise.allSettled(reports);
  if (models) await (await models).settleCredentialWrites();
  const servers = results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
  return {
    servers,
    errors: loaded.errors,
    ignoredProject: !projectTrusted && existsSync(path.join(cwd, sdk.CONFIG_DIR_NAME, "mcp.json")),
  };
}
