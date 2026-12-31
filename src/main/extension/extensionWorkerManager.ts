/**
 * Extension Worker 管理器（docs/design/16 Phase F / §9）。
 *
 * 只将静态清单中 worker-safe 且已启用的绝对路径交给独立内存 Runtime。
 * 不发现其它扩展，不复用用户会话；未通过就绪握手只展示静态入口和诊断。
 *
 * 生命周期：单实例 + lease 引用计数 + 宽限退出；不计入 maxParallelSessions。
 * auth 标记 role=worker；View Host 拒绝其 access-mode / session widget。
 */

import type { AgentOutput } from "../../shared/agent/protocol";
import type { ExtensionWorkerStatus, WorkerAcquireResult } from "../../shared/contribution";
import { RUNTIME_READY_TIMEOUT_MS, WORKER_GRACE_EXIT_MS } from "../../shared/contribution";
import { type AgentProcess, startSdkProcess, stopAgentProcess } from "../agent/agentProcess";
import { PiDiagnostics } from "../session/piDiagnostics";
import { closeSessionViews, ensureViewHost, getViewHostRendezvousPath } from "../view/viewHost";
import { getCatalogSnapshot } from "./contributionCatalog";
import { listWorkerSafeExtensionPaths } from "./workerSafe";

/** Worker 连接在 View Host 上的会话归属（非用户 SessionId）。 */
export const WORKER_SESSION_ID = "__extension_worker__";

interface WorkerState {
  child: AgentProcess | null;
  ready: boolean;
  leases: number;
  generation: number;
  pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>;
  nextRequestId: number;
  graceTimer: ReturnType<typeof setTimeout> | null;
  errorMessage?: string;
  extensionPaths: string[];
  starting: Promise<void> | null;
}

const state: WorkerState = {
  child: null,
  ready: false,
  leases: 0,
  generation: 0,
  pending: new Map(),
  nextRequestId: 0,
  graceTimer: null,
  extensionPaths: [],
  starting: null,
};

let stopping: Promise<void> = Promise.resolve();
let restartTimer: ReturnType<typeof setTimeout> | undefined;
let restartAttempts = 0;

function scheduleRestart(): void {
  if (!state.leases || restartTimer || restartAttempts >= 3) return;
  restartAttempts += 1;
  restartTimer = setTimeout(() => {
    restartTimer = undefined;
    if (state.leases) void startWorker().catch(() => scheduleRestart());
  }, 1000 * restartAttempts);
  restartTimer.unref?.();
}

function pushWorkerLog(line: string): void {
  // 开发日志：与 Session pi 的 stderr 分开展示（设计 §9.6）
  console.warn(`[ExtensionWorker] ${line.slice(0, 500)}`);
}

function requestWorkerState(): Promise<unknown> {
  const child = state.child;
  if (!child) {
    return Promise.reject(new Error("Extension Worker 未就绪"));
  }
  const id = ++state.nextRequestId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      state.pending.delete(id);
      reject(new Error("Extension Worker ready 超时"));
    }, RUNTIME_READY_TIMEOUT_MS);
    state.pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
    try {
      child.send({ kind: "request", id, command: { op: "state" } });
    } catch (err) {
      clearTimeout(timer);
      state.pending.delete(id);
      reject(err instanceof Error ? err : new Error("Worker 状态请求失败"));
    }
  });
}

function receiveWorkerOutput(message: AgentOutput, diagnostics: PiDiagnostics): void {
  if (message.kind === "result") {
    const pending = state.pending.get(message.id);
    if (!pending) return;
    state.pending.delete(message.id);
    if (message.ok) pending.resolve(message.data);
    else pending.reject(new Error(message.error));
  } else if (message.kind === "error") {
    state.errorMessage = message.message;
    for (const pending of state.pending.values()) pending.reject(new Error(message.message));
    state.pending.clear();
  } else if (message.kind === "extensionError") {
    diagnostics.extensionError(message.detail);
  }
}

async function bindWorkerIO(
  child: AgentProcess,
  generation: number,
  diagnostics: PiDiagnostics,
): Promise<void> {
  child.stderr?.on("data", (chunk: Buffer) => {
    if (state.generation === generation) diagnostics.write(chunk);
  });

  void child.closed.then(() => {
    diagnostics.end();
    if (state.generation !== generation || state.child !== child) return;
    state.child = null;
    state.ready = false;
    for (const pending of state.pending.values()) {
      pending.reject(new Error("Extension Worker 已退出"));
    }
    state.pending.clear();
    closeSessionViews(WORKER_SESSION_ID, "session", true);
    state.errorMessage = "扩展设置进程已退出";
    scheduleRestart();
  });

  const response = await requestWorkerState();
  if (!response || typeof response !== "object" || Array.isArray(response))
    throw new Error("Worker 返回无效状态");
  if (state.child !== child || state.generation !== generation) throw new Error("Worker 已替换");
  state.ready = true;
}

async function startWorker(): Promise<void> {
  if (state.child && state.ready) return;
  if (state.starting) return state.starting;

  const run = (async () => {
    const requestedGeneration = state.generation;
    await stopping;
    if (state.leases === 0 || state.generation !== requestedGeneration) return;
    state.errorMessage = undefined;
    const extensionPaths = listWorkerSafeExtensionPaths(null);
    state.extensionPaths = extensionPaths;
    if (extensionPaths.length === 0) return;

    let viewEnv: Awaited<ReturnType<typeof ensureViewHost>> | null = null;
    try {
      viewEnv = await ensureViewHost();
    } catch {
      viewEnv = null;
    }
    if (state.leases === 0 || state.generation !== requestedGeneration) return;

    const env: NodeJS.ProcessEnv = { ...process.env };
    const keys = Object.fromEntries(
      getCatalogSnapshot(null)
        .entries.filter((entry) => entry.workerSafe && entry.placement === "settings")
        .map((entry) => [entry.id, entry.key]),
    );
    env.PIDESK_VIEW_CONTRIBUTION_KEYS = JSON.stringify(keys);
    env.PI_VIEW_CONTRIBUTION_KEYS = env.PIDESK_VIEW_CONTRIBUTION_KEYS;
    if (viewEnv) {
      const rendezvous = viewEnv.rendezvousPath ?? getViewHostRendezvousPath();
      env.PIDESK_VIEW_ENDPOINT = viewEnv.endpoint;
      env.PIDESK_VIEW_TOKEN = viewEnv.token;
      env.PIDESK_VIEW_PROTOCOL = viewEnv.protocol;
      env.PIDESK_VIEW_SESSION = WORKER_SESSION_ID;
      env.PIDESK_VIEW_ROLE = "worker";
      env.PIDESK_VIEW_RENDEZVOUS = rendezvous;
      env.PI_VIEW_ENDPOINT = viewEnv.endpoint;
      env.PI_VIEW_TOKEN = viewEnv.token;
      env.PI_VIEW_PROTOCOL = viewEnv.protocol;
      env.PI_VIEW_SESSION = WORKER_SESSION_ID;
      env.PI_VIEW_ROLE = "worker";
      env.PI_VIEW_RENDEZVOUS = rendezvous;
    }

    state.generation += 1;
    const generation = state.generation;
    state.ready = false;
    const diagnostics = new PiDiagnostics(pushWorkerLog, pushWorkerLog);
    const child = startSdkProcess(
      {
        cwd: process.env.USERPROFILE || process.cwd(),
        env,
        target: { kind: "worker", extensionPaths },
      },
      (message) => {
        if (state.generation === generation && state.child === child) {
          receiveWorkerOutput(message, diagnostics);
        }
      },
    );
    state.child = child;
    try {
      await bindWorkerIO(child, generation, diagnostics);
      state.errorMessage = undefined;
    } catch (err) {
      state.errorMessage = err instanceof Error ? err.message : String(err);
      if (state.child === child) {
        state.child = null;
        state.ready = false;
        closeSessionViews(WORKER_SESSION_ID, "session", true);
        stopping = stopAgentProcess(child);
      }
      throw err;
    }
  })().finally(() => {
    if (state.starting === run) state.starting = null;
  });

  state.starting = run;
  return run;
}

function clearGraceTimer(): void {
  if (state.graceTimer) {
    clearTimeout(state.graceTimer);
    state.graceTimer = null;
  }
}

function scheduleGraceExit(): void {
  clearGraceTimer();
  state.graceTimer = setTimeout(() => {
    state.graceTimer = null;
    if (state.leases > 0) return;
    disposeWorker();
  }, WORKER_GRACE_EXIT_MS);
  state.graceTimer.unref?.();
}

function disposeWorker(): void {
  clearGraceTimer();
  clearTimeout(restartTimer);
  restartTimer = undefined;
  state.generation += 1;
  const child = state.child;
  state.child = null;
  state.ready = false;
  state.starting = null;
  for (const pending of state.pending.values()) {
    pending.reject(new Error("Extension Worker 已释放"));
  }
  state.pending.clear();
  closeSessionViews(WORKER_SESSION_ID, "session", true);
  if (!child) return;
  stopping = stopAgentProcess(child);
}

/** 只读取当前 Worker 状态，不会触发加载。 */
export function getWorkerStatus(): ExtensionWorkerStatus {
  return {
    running: state.child !== null,
    ready: state.ready,
    leases: state.leases,
    graceExitScheduled: state.graceTimer !== null,
    workerSafeExtensionCount: state.extensionPaths.length,
    extensionPaths: [...state.extensionPaths],
    errorMessage: state.errorMessage,
  };
}

/**
 * 获取 lease；必要时启动 Worker。
 * 失败时仍返回 status（含 errorMessage），不抛到渲染层崩溃边界。
 */
export async function acquireWorkerLease(): Promise<WorkerAcquireResult> {
  clearGraceTimer();
  if (state.leases === 0) restartAttempts = 0;
  state.leases += 1;
  try {
    await startWorker();
  } catch (err) {
    state.errorMessage = err instanceof Error ? err.message : String(err);
  }
  return { status: getWorkerStatus() };
}

/** 最后一个使用者离开后才开始宽限倒计时。 */
export function releaseWorkerLease(): ExtensionWorkerStatus {
  state.leases = Math.max(0, state.leases - 1);
  if (state.leases === 0) {
    scheduleGraceExit();
  }
  return getWorkerStatus();
}

/** 扩展变更后：无 busy action 时重启 Worker（settings 仍持 lease 时）。 */
export async function reloadWorkerForExtensionChange(): Promise<ExtensionWorkerStatus> {
  if (state.leases === 0 && !state.child) return getWorkerStatus();
  disposeWorker();
  if (state.leases > 0) {
    try {
      await startWorker();
    } catch (err) {
      state.errorMessage = err instanceof Error ? err.message : String(err);
    }
  }
  return getWorkerStatus();
}

/** 应用退出清理。 */
export function disposeExtensionWorker(): void {
  state.leases = 0;
  disposeWorker();
}

/** 测试用。 */
export function __resetWorkerForTests(): void {
  state.leases = 0;
  disposeWorker();
  state.extensionPaths = [];
  state.errorMessage = undefined;
}
