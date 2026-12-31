import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PiInfo } from "../../shared/ipc";
import { embeddedPiVersion } from "../agent/agentBackend";

/** pi 的 agent 配置目录：PI_CODING_AGENT_DIR 环境变量优先，否则 ~/.pi/agent。 */
export function getPiAgentDir(env: NodeJS.ProcessEnv = process.env): string {
  const envDir = env.PI_CODING_AGENT_DIR;
  if (envDir && envDir.trim().length > 0) {
    const expanded = envDir.startsWith("~") ? path.join(os.homedir(), envDir.slice(1)) : envDir;
    return path.resolve(expanded);
  }
  return path.join(os.homedir(), ".pi", "agent");
}

interface PiSettingsFile {
  defaultProvider?: string;
  defaultModel?: string;
  defaultThinkingLevel?: string;
}

/** 只读取全局模型偏好，切换会话不启动模型服务。 */
export function getPiConfigInfo(): Pick<PiInfo, "provider" | "model" | "thinkingLevel"> {
  try {
    const file = path.join(getPiAgentDir(), "settings.json");
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as PiSettingsFile;
    return {
      provider: parsed.defaultProvider ?? null,
      model: parsed.defaultModel ?? null,
      thinkingLevel: parsed.defaultThinkingLevel ?? null,
    };
  } catch {
    return { provider: null, model: null, thinkingLevel: null };
  }
}

/** 安装包内的 SDK 版本和当前默认模型。 */
export function getPiInfo(): PiInfo {
  return { runtime: "sdk", version: embeddedPiVersion(), ...getPiConfigInfo() };
}
