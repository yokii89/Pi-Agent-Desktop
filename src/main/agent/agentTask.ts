import type { AgentTask } from "../../shared/agent/protocol";
import { type AgentProcess, startSdkProcess, stopAgentProcess } from "./agentProcess";

/** 一次性任务不进入会话注册表。超时也必须等实际回收再释放调用方的锁。 */
export async function runAgentTask(
  cwd: string,
  task: AgentTask,
  timeoutMs: number,
  onProgress?: (message: string) => void,
): Promise<unknown> {
  let child: AgentProcess | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  try {
    return await new Promise<unknown>((resolve, reject) => {
      child = startSdkProcess({ cwd, env: process.env, task }, (message) => {
        if (finished) return;
        if (message.kind === "progress") onProgress?.(message.message);
        if (message.kind === "error") reject(new Error(message.message));
        if (message.kind !== "result" || message.id !== 1) return;
        if (message.ok) resolve(message.data);
        else reject(new Error(message.error));
      });
      child.stderr?.resume();
      timer = setTimeout(() => reject(new Error(`Pi SDK ${task.op} timed out`)), timeoutMs);
      void child.closed.then((code) => {
        if (!finished) reject(new Error(`Pi SDK ${task.op} exited (${code})`));
      });
    });
  } finally {
    finished = true;
    clearTimeout(timer);
    if (child) await stopAgentProcess(child);
  }
}
