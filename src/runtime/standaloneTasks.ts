import { statSync } from "node:fs";
import type { AgentTask } from "../shared/agent/protocol";
import { probeMcp } from "./mcpProbe";
import { runtimeSettings } from "./runtimeSettings";
import { loadHtmlExporter } from "./sdkInternals";

/** 任务不创建 AgentSession，不发现扩展，也没有访问其它会话的端口。 */
export async function runTask(
  task: AgentTask,
  signal: AbortSignal,
  progress: (message: string) => void,
): Promise<unknown> {
  const sdk = await import("@earendil-works/pi-coding-agent");
  const cwd = process.cwd();
  const agentDir = sdk.getAgentDir();
  signal.throwIfAborted();
  switch (task.op) {
    case "exportFile": {
      // SessionManager.open 会初始化空文件；导出不应把它变成新历史。
      const file = statSync(task.file);
      if (!file.isFile() || !file.size) throw new Error("Invalid session file");
      sdk.initTheme(undefined, false);
      const { exportFromFile } = await loadHtmlExporter();
      return exportFromFile(task.file, task.outputPath);
    }
    case "probeMcp":
      return probeMcp(sdk, cwd, agentDir, signal);
    case "package": {
      // 全局操作不能受当前项目自定义的包管理命令影响。
      const settingsManager = task.local
        ? runtimeSettings(sdk, cwd, agentDir)
        : sdk.SettingsManager.create(cwd, agentDir, { projectTrusted: false });
      const [readError] = settingsManager.drainErrors();
      if (readError) throw readError.error;
      const manager = new sdk.DefaultPackageManager({
        cwd,
        agentDir,
        settingsManager,
        commandOutput: "capture",
      });
      manager.setProgressCallback(({ message }) => {
        if (message) progress(message);
      });
      const options = { local: task.local };
      if (task.action === "install") await manager.installAndPersist(task.source, options);
      else if (!(await manager.removeAndPersist(task.source, options)))
        throw new Error("Package not configured");
      await settingsManager.flush();
      const [writeError] = settingsManager.drainErrors();
      if (writeError) throw writeError.error;
      return;
    }
  }
}
