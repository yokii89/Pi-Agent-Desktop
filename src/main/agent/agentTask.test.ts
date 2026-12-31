import { EventEmitter } from "node:events";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentOutput } from "../../shared/agent/protocol";
import { runAgentTask } from "./agentTask";

const fork = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({ utilityProcess: { fork } }));

function utility() {
  const child = Object.assign(new EventEmitter(), {
    postMessage: vi.fn(),
    kill: vi.fn(),
    stdout: { resume: vi.fn() },
    stderr: { resume: vi.fn() },
  });
  fork.mockReturnValue(child);
  return {
    child,
    emit: (message: AgentOutput) => child.emit("message", message),
    exit: (code: number) => child.emit("exit", code),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  fork.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("独立 SDK 任务", () => {
  it("只在应用目录加载入口，只响应自己的结果，退出前不释放写入锁", async () => {
    vi.stubEnv("PI_PACKAGE_DIR", "external");
    const { child, emit, exit } = utility();
    const progress = vi.fn();
    const released = vi.fn();
    const task = { op: "package", action: "install", source: "local", local: true } as const;
    const pending = runAgentTask("project", task, 1000, progress).finally(released);
    const [entry, args, options] = fork.mock.calls[0];
    expect(entry).toBe(path.resolve(__dirname, "../../runtime/index.js"));
    expect(args).toEqual([]);
    expect(options.cwd).toBe("project");
    expect(options.env.PI_PACKAGE_DIR).toBeUndefined();
    expect(process.env.PI_PACKAGE_DIR).toBe("external");
    expect(child.postMessage).toHaveBeenCalledWith({ kind: "task", id: 1, task });
    emit({ kind: "result", id: 2, ok: false, error: "unrelated" });
    emit({ kind: "progress", message: "installing" });
    emit({ kind: "result", id: 1, ok: true, data: "done" });
    await vi.advanceTimersByTimeAsync(0);
    expect(child.postMessage).toHaveBeenLastCalledWith({ kind: "stop" });
    emit({ kind: "progress", message: "late" });
    expect(progress).toHaveBeenCalledExactlyOnceWith("installing");
    expect(released).not.toHaveBeenCalled();
    exit(0);
    await expect(pending).resolves.toBe("done");
    await vi.runAllTimersAsync();
    expect(child.kill).not.toHaveBeenCalled();
  });

  it("超时先请求取消，卡住才强制回收，不采纳迟到的成功", async () => {
    const { child, emit, exit } = utility();
    const pending = runAgentTask("project", { op: "probeMcp" }, 100);
    const failed = expect(pending).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(100);
    expect(child.postMessage).toHaveBeenLastCalledWith({ kind: "stop" });
    expect(child.kill).not.toHaveBeenCalled();
    emit({ kind: "result", id: 1, ok: true, data: {} });
    await vi.advanceTimersByTimeAsync(5000);
    expect(child.kill).toHaveBeenCalledTimes(1);
    exit(1);
    await failed;
  });

  it("提前退出或 SDK 失败都不重试、也不回退到外部进程", async () => {
    const first = utility();
    const crashed = runAgentTask("project", { op: "probeMcp" }, 1000);
    first.exit(12);
    await expect(crashed).rejects.toThrow("exited (12)");
    const second = utility();
    const failed = runAgentTask("project", { op: "probeMcp" }, 1000);
    second.emit({ kind: "result", id: 1, ok: false, error: "invalid configuration" });
    second.exit(0);
    await expect(failed).rejects.toThrow("invalid configuration");
    expect(fork).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
