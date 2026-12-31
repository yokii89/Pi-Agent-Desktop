import os from "node:os";
import path from "node:path";
import { t } from "../../shared/i18n";
import {
  EXTENSION_IPC,
  type ExtensionPushMessage,
  type PiPackageInstallRequest,
  type PiPackageRemoveRequest,
} from "../../shared/ipc";
import { runAgentTask } from "../agent/agentTask";
import { getPiAgentDir } from "../session/piInfo";
import { getMainWindow } from "../window/createMainWindow";
import { parsePackageSource, resolveInstallPath } from "./packageSource";

// 远程包可能要等 Git 或包管理器下载，不能套用会话命令的短超时。
const PACKAGE_TIMEOUT_MS = 10 * 60_000;
let busy = false;

function push(message: ExtensionPushMessage): void {
  getMainWindow()?.webContents.send(EXTENSION_IPC.output, message);
}

async function mutatePackage(
  action: "install" | "remove",
  req: PiPackageInstallRequest | PiPackageRemoveRequest,
): Promise<void> {
  if (busy) throw new Error(t("extensions.install.busy"));
  const local = req.local === true;
  if (local && (!req.cwd || !path.isAbsolute(req.cwd))) {
    throw new Error(t("extensions.installDialog.needProject"));
  }
  const cwd = local && req.cwd ? req.cwd : os.homedir();
  let source = req.source.trim();
  if (!source || source.startsWith("-") || /^npm:\s*-/.test(source)) {
    throw new Error(t("extensions.install.invalidSource"));
  }
  busy = true;
  try {
    if (action === "remove") {
      // 面板传回 settings 中的原值；SDK 按 cwd 解析，而本地包记录相对 settings 文件。
      const parsed = parsePackageSource(source);
      if (parsed.kind === "local") {
        source = resolveInstallPath(parsed, { agentDir: getPiAgentDir(), local, cwd }) ?? source;
      }
    }
    await runAgentTask(
      cwd,
      { op: "package", action, source, local },
      PACKAGE_TIMEOUT_MS,
      (line) => {
        push({ type: "log", payload: line });
      },
    );
  } catch (error) {
    push({ type: "error", payload: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    busy = false;
  }
  push({ type: "exit", payload: { code: 0, ok: true } });
}

/** 同一时刻只允许一个安装或卸载任务，等设置落盘和进程退出后才释放。 */
export function installPackage(req: PiPackageInstallRequest): Promise<void> {
  return mutatePackage("install", req);
}

/** 只移除指定作用域中的包；本地源目录不由宿主管理。 */
export function removePackage(req: PiPackageRemoveRequest): Promise<void> {
  return mutatePackage("remove", req);
}
