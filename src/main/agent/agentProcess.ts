import path from "node:path";
import { utilityProcess } from "electron";
import type { AgentInput, AgentOutput, AgentTarget, AgentTask } from "../../shared/agent/protocol";

export interface AgentLaunch {
  cwd: string;
  env: NodeJS.ProcessEnv;
  target: AgentTarget;
}

/** closed 表示进程确实退出，而不是已经发出停止请求。 */
export interface AgentProcess {
  readonly pid: number | undefined;
  readonly closed: Promise<number>;
  readonly stderr: NodeJS.ReadableStream | null;
  send(message: Exclude<AgentInput, { kind: "open" | "task" }>): void;
  kill(): void;
}

/** SDK 需要等待扩展退出与已换取的凭据落盘；卡死时仍可独立回收。 */
export function stopAgentProcess(child: AgentProcess): Promise<void> {
  try {
    child.send({ kind: "stop" });
  } catch {
    // 退出和请求关停可能交错，仍以实际退出释放写入锁。
  }
  const timer = setTimeout(() => child.kill(), 5000);
  timer.unref();
  return child.closed.then(() => clearTimeout(timer));
}

/** SDK 及扩展只在子进程中加载。入口按编译后位置解析，绝不从项目 cwd 查找。 */
export function startSdkProcess(
  launch: AgentLaunch | { cwd: string; env: NodeJS.ProcessEnv; task: AgentTask },
  receive: (message: AgentOutput) => void,
): AgentProcess {
  const env = { ...launch.env };
  // 外部 Pi 的安装位置不能覆盖内置 SDK 的版本、主题和导出模板。
  delete env.PI_PACKAGE_DIR;
  const child = utilityProcess.fork(path.join(__dirname, "../../runtime/index.js"), [], {
    cwd: launch.cwd,
    env,
    serviceName: "PiDesk Agent",
    stdio: "pipe",
  });
  const closed = new Promise<number>((resolve) => child.once("exit", resolve));
  child.on("message", receive);
  child.on("error", (type) => receive({ kind: "error", message: type }));
  // 第三方扩展可能写 stdout；必须持续排空，但不能将其解释为宿主消息。
  child.stdout?.resume();
  const open: AgentInput =
    "task" in launch
      ? { kind: "task", id: 1, task: launch.task }
      : { kind: "open", target: launch.target };
  try {
    child.postMessage(open);
  } catch (error) {
    child.kill();
    throw error;
  }
  return {
    get pid() {
      return child.pid;
    },
    closed,
    stderr: child.stderr,
    send: (message) => child.postMessage(message),
    kill: () => child.kill(),
  };
}
