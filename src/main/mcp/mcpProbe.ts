import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { t } from "../../shared/i18n";
import type { McpProbeResult, McpServerReport } from "../../shared/ipc";
import { runAgentTask } from "../agent/agentTask";

/**
 * 仅显式探测时才启动独立 SDK 任务连接启用的服务器。
 *
 * 连接 server 可能触发 npx 冷启动，比较慢：默认 60s 超时；同一工作目录同一时刻
 * 只允许一个探测进程（single-flight），并发调用共享同一个结果。
 * cwd 传当前项目目录，pi 才能读到项目级 .pi/mcp.json（未信任项目由 note 表达）。
 */

const PROBE_TIMEOUT_MS = 60_000;

const inFlight = new Map<string, Promise<McpProbeResult>>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * pi 已知连接状态（对齐 pi extensions/mcp 的状态机）：白名单外的值兜底为 unknown，
 * 避免 UI 直接把未来新增状态的原样键名暴露成 `mcp.state.<str>`（docs/design/40 优化 13）。
 */
const KNOWN_STATES = new Set([
  "connected",
  "connecting",
  "disconnected",
  "needs-auth",
  "failed",
  "closed",
  "disabled",
]);

/** 宽松归一化一条 ServerReport：字段缺失不炸，保持面板可渲染。导出仅供测试。 */
export function normalizeReport(raw: unknown): McpServerReport | null {
  if (!isRecord(raw) || typeof raw.name !== "string") return null;
  return {
    name: raw.name,
    scope: typeof raw.scope === "string" ? raw.scope : "global",
    source: typeof raw.source === "string" ? raw.source : "",
    override: typeof raw.override === "string" ? raw.override : undefined,
    enabled: raw.enabled !== false,
    exposure: typeof raw.exposure === "string" ? raw.exposure : "codemode",
    transport: typeof raw.transport === "string" ? raw.transport : "",
    state: typeof raw.state === "string" && KNOWN_STATES.has(raw.state) ? raw.state : "unknown",
    tools: Array.isArray(raw.tools)
      ? raw.tools.filter((t): t is string => typeof t === "string")
      : [],
    toolExposure: isRecord(raw.toolExposure)
      ? (raw.toolExposure as Record<string, string>)
      : undefined,
    resources: typeof raw.resources === "number" ? raw.resources : undefined,
    resourceTemplates:
      typeof raw.resourceTemplates === "number" ? raw.resourceTemplates : undefined,
    error: typeof raw.error === "string" ? raw.error : undefined,
  };
}

function normalizeProbe(parsed: unknown): McpProbeResult {
  if (!isRecord(parsed)) throw new Error("Invalid MCP probe result");
  return {
    servers: Array.isArray(parsed.servers)
      ? parsed.servers.map(normalizeReport).filter((s): s is McpServerReport => s !== null)
      : [],
    errors: Array.isArray(parsed.errors)
      ? parsed.errors.filter((e): e is string => typeof e === "string")
      : [],
    note:
      parsed.ignoredProject === true
        ? t("mcp.page.untrustedProject")
        : typeof parsed.note === "string"
          ? parsed.note
          : undefined,
    probedAt: Date.now(),
  };
}

/** 探测当前 MCP 配置的真实连接状态；同 cwd 进行中的探测直接复用。 */
export function probeMcpServers(cwd?: string | null): Promise<McpProbeResult> {
  const directory = cwd && fs.existsSync(cwd) ? path.resolve(cwd) : os.homedir();
  const key = process.platform === "win32" ? directory.toLowerCase() : directory;
  const existing = inFlight.get(key);
  if (existing) return existing;
  const pending = runAgentTask(directory, { op: "probeMcp" }, PROBE_TIMEOUT_MS)
    .then(normalizeProbe)
    .finally(() => inFlight.delete(key));
  inFlight.set(key, pending);
  return pending;
}
