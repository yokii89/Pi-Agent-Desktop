import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PiModelOption } from "../../shared/ipc";
import { listApiKeyProviders } from "./piAuth";
import { getPiAgentDir } from "./piInfo";
import { fetchAvailableModelsOnce, type ModelListProbeOptions } from "./piModelList";
import { mapModels } from "./piModelOptions";

/** 主进程解析出的单条凭据投影；auth 只写入隔离目录，不进真实 auth.json。 */
export interface CredentialModelAuth {
  provider: string;
  auth: Record<string, unknown>;
}

export interface FetchCredentialModelsOptions {
  /** 测试可注入；默认读取当前 pi agent 目录。 */
  sourceAgentDir?: string;
  /** 测试可注入；默认走短连 pi RPC 探测。 */
  fetchAvailableModels?: (
    timeoutMs?: number,
    requiredProvider?: string,
    options?: ModelListProbeOptions,
  ) => Promise<unknown>;
}

/** 保留本地供应商包相对于原 agent 目录的位置；包内的资源筛选仍由 pi 解释。 */
function copyProbeSettings(sourceDir: string, targetDir: string): void {
  const source = path.join(sourceDir, "settings.json");
  if (!fs.existsSync(source)) return;
  const raw = fs.readFileSync(source, "utf8");
  const settings: unknown = JSON.parse(raw.replace(/^\uFEFF/, ""));
  if (
    !settings ||
    typeof settings !== "object" ||
    !("packages" in settings) ||
    !Array.isArray(settings.packages)
  ) {
    fs.writeFileSync(path.join(targetDir, "settings.json"), raw);
    return;
  }

  const packages = settings.packages.map((entry: unknown) => {
    const record = entry && typeof entry === "object" && "source" in entry ? entry : null;
    const source = typeof entry === "string" ? entry : record?.source;
    if (typeof source !== "string") return entry;
    const value = source.trim();
    // npm / Git / file URL、绝对路径和 home 路径不依赖 agent 目录。
    if (!value || /^(?:[a-z][a-z\d+.-]*:|~(?:[/\\]|$))/i.test(value) || path.isAbsolute(value)) {
      return entry;
    }
    const resolved = path.resolve(sourceDir, value);
    return record ? { ...record, source: resolved } : resolved;
  });
  fs.writeFileSync(
    path.join(targetDir, "settings.json"),
    JSON.stringify({ ...settings, packages }, null, 2),
  );
}

/** 仅复用 pi 加载模型和供应商扩展所需的资源，不复制登录、历史或网关缓存。 */
function prepareAgentDir(sourceDir: string, targetDir: string): void {
  copyProbeSettings(sourceDir, targetDir);
  const models = path.join(sourceDir, "models.json");
  if (fs.existsSync(models)) fs.copyFileSync(models, path.join(targetDir, "models.json"));
  for (const name of ["npm", "git", "extensions"]) {
    const source = path.join(sourceDir, name);
    if (!fs.existsSync(source)) continue;
    fs.symlinkSync(
      fs.realpathSync(source),
      path.join(targetDir, name),
      process.platform === "win32" ? "junction" : "dir",
    );
  }
}

/**
 * 在隔离的临时 agent 目录中只投影这一条凭据，再让 pi 短连返回可用模型。
 * 真实 auth.json、当前激活凭据和 PiDesk 注册表都不会被写入。
 */
export async function fetchModelsForCredential(
  credential: CredentialModelAuth,
  options: FetchCredentialModelsOptions = {},
): Promise<PiModelOption[]> {
  const sourceAgentDir = options.sourceAgentDir ?? getPiAgentDir();
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-credential-models-"));
  const tempAgentDir = path.join(tempRoot, "agent");
  const authFile = path.join(tempAgentDir, "auth.json");

  try {
    fs.mkdirSync(tempAgentDir, { recursive: true });
    prepareAgentDir(sourceAgentDir, tempAgentDir);
    fs.writeFileSync(authFile, JSON.stringify({ [credential.provider]: credential.auth }), {
      flag: "wx",
      mode: 0o600,
    });
    const env: NodeJS.ProcessEnv = { ...process.env, PI_CODING_AGENT_DIR: tempAgentDir };
    for (const { envVar } of listApiKeyProviders()) {
      if (envVar) delete env[envVar];
    }

    const fetchModels = options.fetchAvailableModels ?? fetchAvailableModelsOnce;
    const data = await fetchModels(undefined, credential.provider, {
      env,
      cwd: tempRoot,
    });
    // New API 扩展在发现失败时会注册登录提示占位项，它不是可选模型。
    return mapModels(data).filter(
      (model) =>
        model.provider === credential.provider &&
        !(model.provider === "newapi" && model.modelId === "run-login-newapi"),
    );
  } finally {
    // 先移除临时密钥，再异步重试 Windows 上仍被短连进程占用的目录。
    try {
      fs.unlinkSync(authFile);
    } catch {
      // 临时文件可能尚未写出；忽略即可。
    }
    try {
      await fs.promises.rm(tempRoot, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    } catch {
      // 系统临时目录由 OS 回收；清理失败不能把成功的模型探测变成失败。
    }
  }
}
