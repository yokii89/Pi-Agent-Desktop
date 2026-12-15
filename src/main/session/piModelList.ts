import { spawn } from "node:child_process";
import os from "node:os";
import { StringDecoder } from "node:string_decoder";
import { t } from "../../shared/i18n";
import { getSettings } from "../settings/settings";
import { PiDiagnostics } from "./piDiagnostics";
import { resolvePiCommand } from "./piLauncher";

export interface ModelListProbeOptions {
  /** 覆盖子进程环境；凭据探测用来把 pi 的 agent 目录指向隔离副本。 */
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

/**
 * 无存活会话时的一次性模型列表探测：
 * 短连 `pi --mode rpc --no-session`，发 get_available_models，拿到响应后关进程。
 * 设置页打开时常没有会话，不能因此空列表。
 */
export function fetchAvailableModelsOnce(
  timeoutMs = 15000,
  requiredProvider?: string,
  options: ModelListProbeOptions = {},
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const { file, args } = resolvePiCommand(getSettings().piExecutablePath);
    const child = spawn(file, [...args, "--mode", "rpc", "--no-session"], {
      cwd: options.cwd ?? os.homedir(),
      env: options.env ?? process.env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let firstError = "";
    let writeError = "";
    const diagnostics = new PiDiagnostics(undefined, (line) => {
      if (!firstError) firstError = line.slice(0, 500);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (!settled) diagnostics.write(chunk);
    });
    child.stderr.on("end", () => diagnostics.end());

    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(requestTimer);
      diagnostics.end();
      try {
        child.kill();
      } catch {
        // 进程可能已退出
      }
      fn();
    };

    const timer = setTimeout(() => {
      finish(() => reject(new Error(t("session.diagnostic.probeTimeout"))));
    }, timeoutMs);

    const decoder = new StringDecoder("utf8");
    let buffer = "";
    let requestIdSent = false;
    let receivedList = false;

    const sendRequest = (): void => {
      if (requestIdSent || settled) return;
      requestIdSent = true;
      try {
        child.stdin.write(`${JSON.stringify({ id: 1, type: "get_available_models" })}\n`);
      } catch (err) {
        finish(() =>
          reject(err instanceof Error ? err : new Error(t("session.diagnostic.probeFailed"))),
        );
      }
    };

    child.stdout.on("data", (chunk: Buffer) => {
      buffer += decoder.write(chunk);
      let nl = buffer.indexOf("\n");
      while (nl !== -1) {
        const line = buffer.slice(0, nl).replace(/\r$/, "");
        buffer = buffer.slice(nl + 1);
        handleLine(line);
        nl = buffer.indexOf("\n");
      }
    });

    function handleLine(line: string): void {
      if (settled || receivedList || !line.trim()) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== "object") return;
      const record = parsed as Record<string, unknown>;
      // 响应：type=response 且 id 匹配；事件流忽略
      if (record.type === "response" && (record.id === 1 || record.id === "1")) {
        if (record.success === true) {
          receivedList = true;
          void diagnostics.checkModelList(record.data ?? { models: [] }, requiredProvider).then(
            (data) => finish(() => resolve(data)),
            (error: unknown) => finish(() => reject(error)),
          );
        } else {
          const message =
            typeof record.error === "string" ? record.error : t("session.diagnostic.probeFailed");
          finish(() => reject(new Error(message)));
        }
      }
    }

    child.on("error", (err) => {
      finish(() => reject(err));
    });
    child.stdin.on("error", (error) => {
      // stdin 断开可能早于进程的失败诊断，优先保留随后送达的 stderr。
      writeError = error.message;
    });
    child.once("close", (code) => {
      // 等待 stderr 的短窗口内，收到有效回包后正常退出仍视为完成。
      if (receivedList && code === 0) return;
      finish(() => {
        const message = t("session.diagnostic.probeExit", { code: code ?? -1 });
        reject(new Error([message, firstError || writeError].join(" ").trim()));
      });
    });

    // 若进程已能读 stdin，立即发；否则等首行 stdout 再发（多数情况 stdout 先有事件/欢迎）
    child.stdout.once("data", () => sendRequest());
    // 兜底：200ms 后无论如何发一次，避免 stdout 无输出时卡死
    const requestTimer = setTimeout(sendRequest, 200);
  });
}
