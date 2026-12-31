import os from "node:os";
import { t } from "../../shared/i18n";
import { startSdkProcess, stopAgentProcess } from "../agent/agentProcess";
import { newApiApplicationService } from "../extension/newapi/applicationService";
import { createNewApiService } from "../extension/newapi/service";
import { getSettings } from "../settings/settings";
import { PiDiagnostics } from "./piDiagnostics";
import { getPiAgentDir } from "./piInfo";

export interface ModelListProbeOptions {
  /** 凭据探测时将 agent 目录指向隔离副本，不借用任何存活会话的凭据。 */
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

/** 没有存活会话时也能读目录；内置驱动只建模型服务，不创建会话或执行 session_start。 */
export function fetchAvailableModelsOnce(
  timeoutMs = 15000,
  requiredProvider?: string,
  options: ModelListProbeOptions = {},
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let receivedList = false;
    let firstError = "";
    let processError = "";
    const diagnostics = new PiDiagnostics(undefined, (line) => {
      if (!firstError) firstError = line.slice(0, 500);
    });
    // Credential probes use their host-selected temporary profile, never the user's global service.
    const service = options.env
      ? createNewApiService(getPiAgentDir(options.env), options.env)
      : newApiApplicationService();
    const child = startSdkProcess(
      {
        cwd: options.cwd ?? os.homedir(),
        env: {
          ...(options.env ?? process.env),
          PIDESK_NATIVE_FEATURES: JSON.stringify(getSettings().nativeFeatures),
        },
        target: { kind: "models" },
      },
      (message) => {
        if (settled) return;
        if (message.kind === "service") {
          const call = message.call;
          if (call.service !== "newapi") return;
          void Promise.resolve()
            .then(() => {
              if (!getSettings().nativeFeatures.newapi) throw new Error("NewAPI disabled");
              return service.run(call.request);
            })
            .then(
              (value) => {
                if (!settled)
                  child.send({
                    kind: "serviceResult",
                    id: message.id,
                    ok: true,
                    data: { service: "newapi", value },
                  });
              },
              () => {
                if (!settled)
                  child.send({
                    kind: "serviceResult",
                    id: message.id,
                    ok: false,
                    error: "NewAPI service unavailable",
                  });
              },
            )
            .catch(() => {});
          return;
        }
        if (message.kind === "warning")
          diagnostics.write(Buffer.from(`Warning: ${message.message}\n`));
        if (message.kind === "error") processError = message.message;
        if (message.kind !== "result" || message.id !== 1 || receivedList) return;
        if (!message.ok) {
          finish(() => reject(new Error(message.error)));
          return;
        }
        receivedList = true;
        void diagnostics.checkModelList(message.data ?? { models: [] }, requiredProvider).then(
          (data) => finish(() => resolve(data)),
          (error: unknown) => finish(() => reject(error)),
        );
      },
    );
    child.stderr?.on("data", (chunk: Buffer) => {
      if (!settled) diagnostics.write(chunk);
    });
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      diagnostics.end();
      // 凭据探测的调用方会立即清理临时目录；须先等子进程落盘并释放文件。
      void stopAgentProcess(child).then(fn);
    };
    const timer = setTimeout(() => {
      finish(() => reject(new Error(t("session.diagnostic.probeTimeout"))));
    }, timeoutMs);
    void child.closed.then((code) => {
      // 等待 stderr 的短窗口内，收到有效回包后正常退出仍视为完成。
      if (receivedList && code === 0) return;
      finish(() => {
        const message = t("session.diagnostic.probeExit", { code });
        reject(new Error([message, firstError || processError].join(" ").trim()));
      });
    });
    try {
      child.send({ kind: "request", id: 1, command: { op: "models" } });
    } catch (error) {
      finish(() => reject(error));
    }
  });
}
