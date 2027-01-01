/**
 * Session Runtime Coordinator（docs/design/16 §8、§6.1）。
 * 包装 piSession.startSession：ready barrier、启动原因、runtime 快照、结构化超限错误。
 * 进程通信由会话层负责。
 */

import type {
  LiveSessionSnapshot,
  SessionId,
  SessionLimitReachedError,
  SessionRuntimeErrorCode,
  SessionRuntimeSnapshot,
  SessionRuntimeState,
  SessionStartReason,
} from "../../shared/contribution";
import { RUNTIME_IPC, RUNTIME_READY_TIMEOUT_MS } from "../../shared/contribution";
import type { SessionStartRequest } from "../../shared/ipc";
import { getCatalogSnapshot } from "../extension/contributionCatalog";
import { getMainWindow } from "../window/createMainWindow";
import {
  disposeSession,
  fetchSessionState,
  getSessionPid,
  hasSession,
  startSession,
} from "./piSession";

export interface CoordinatorStartRequest extends SessionStartRequest {
  reason?: SessionStartReason;
}

export interface RuntimeRecord {
  sessionId: SessionId;
  sessionFile: string | null;
  cwd: string | null;
  state: SessionRuntimeState;
  reason: SessionStartReason | null;
  createdBy: SessionStartReason | null;
  startedAt: number | null;
  lastActivityAt: number | null;
  extensionFingerprint: string | null;
  errorCode?: SessionRuntimeErrorCode;
  errorMessage?: string;
  /** ready barrier 的 inflight Promise（同 id 合流）。 */
  readyPromise: Promise<void> | null;
}

const records = new Map<SessionId, RuntimeRecord>();
/** 激活/启动互斥：sessionId + contributionKey，同 key 合并重复点击。 */
const activationLocks = new Map<string, Promise<unknown>>();

function lockKey(sessionId: SessionId, contributionKey: string): string {
  return `${sessionId}::${contributionKey}`;
}

function pushRuntimeChanged(rec: RuntimeRecord): void {
  getMainWindow()?.webContents.send(RUNTIME_IPC.changed, toSnapshot(rec));
}

function isStale(fingerprint: string | null, cwd: string | null): boolean {
  if (!fingerprint) return false;
  try {
    const current = getCatalogSnapshot(cwd).fingerprint;
    return fingerprint !== current;
  } catch {
    return false;
  }
}

function toSnapshot(rec: RuntimeRecord): SessionRuntimeSnapshot {
  return {
    sessionId: rec.sessionId,
    sessionFile: rec.sessionFile,
    cwd: rec.cwd,
    state: rec.state,
    reason: rec.reason,
    createdBy: rec.createdBy,
    startedAt: rec.startedAt,
    lastActivityAt: rec.lastActivityAt,
    extensionFingerprint: rec.extensionFingerprint,
    staleExtension: rec.state !== "cold" && isStale(rec.extensionFingerprint, rec.cwd),
    errorCode: rec.errorCode,
    errorMessage: rec.errorMessage,
  };
}

function patchRecord(id: SessionId, patch: Partial<RuntimeRecord>): void {
  const rec = records.get(id);
  if (!rec) return;
  Object.assign(rec, patch);
  pushRuntimeChanged(rec);
}

function ensureRecord(
  id: SessionId,
  init: { sessionFile?: string | null; cwd?: string | null },
): RuntimeRecord {
  let rec = records.get(id);
  if (!rec) {
    rec = {
      sessionId: id,
      sessionFile: init.sessionFile ?? null,
      cwd: init.cwd ?? null,
      state: "cold",
      reason: null,
      createdBy: null,
      startedAt: null,
      lastActivityAt: null,
      extensionFingerprint: null,
      readyPromise: null,
    };
    records.set(id, rec);
  }
  if (init.sessionFile !== undefined) rec.sessionFile = init.sessionFile;
  if (init.cwd !== undefined) rec.cwd = init.cwd;
  return rec;
}

/** 标记会话进程退出/回收。 */
export function markRuntimeExit(sessionId: SessionId): void {
  const rec = records.get(sessionId);
  if (!rec) return;
  rec.state = "cold";
  rec.readyPromise = null;
  rec.lastActivityAt = Date.now();
  pushRuntimeChanged(rec);
  notifyActivityListeners(sessionId, "exit");
}

/**
 * 运行时活动旁路监听（busy / idle / exit）。
 * 调度器用它做冲突判定与运行台账的完成时刻回填，不侵入渲染层推送链路。
 * idle 只在会话级收口点 `agent_settled` 上发出：自动重试／压缩恢复／before_settle
 * 续跑都接在 `agent_end` 之后，在那上面发 idle 会让回填方提前收尾（docs/design/76 §6.4）。
 */
export type RuntimeActivityKind = "busy" | "idle" | "exit";
export type RuntimeActivityListener = (sessionId: SessionId, activity: RuntimeActivityKind) => void;

const activityListeners = new Set<RuntimeActivityListener>();

export function onRuntimeActivity(listener: RuntimeActivityListener): () => void {
  activityListeners.add(listener);
  return () => {
    activityListeners.delete(listener);
  };
}

function notifyActivityListeners(sessionId: SessionId, activity: RuntimeActivityKind): void {
  for (const listener of activityListeners) {
    try {
      listener(sessionId, activity);
    } catch {
      // 旁路监听失败不拖垮 runtime 状态机
    }
  }
}

/**
 * 单会话 runtime 状态（O(1) 查找，不做全量快照构建）。
 * 进程已死时返回 cold，避免调度器把死会话误判为忙。
 * 冲突判定等单会话场景用它，替代 listRuntimeSnapshots 的全量分配。
 */
export function getRuntimeState(sessionId: SessionId): SessionRuntimeState {
  const rec = records.get(sessionId);
  if (!rec) return "cold";
  if (rec.state !== "cold" && rec.state !== "failed" && !hasSession(sessionId)) {
    return "cold";
  }
  return rec.state;
}

/** 单会话已知的 JSONL 路径（无记录为 null）；派发台账回填用，避免全量快照查找。 */
export function getRuntimeSessionFile(sessionId: SessionId): string | null {
  return records.get(sessionId)?.sessionFile ?? null;
}

/**
 * 空闲回收候选快照（docs/design/138）：只给判定需要的字段，外加是否用于定时任务。
 * 不返回 SessionRuntimeSnapshot 全集，避免把 user-owned 细节泄给回收路径。
 */
export interface IdleReclaimCandidate {
  sessionId: SessionId;
  /** `lastActivityAt ?? startedAt`。 */
  lastActivityAt: number | null;
  state: SessionRuntimeState;
  hasActivationTxn: boolean;
}

/** 收集运行时记录作为空闲回收候选，由策略层核对存活与保护条件。 */
export function listIdleReclaimCandidates(): IdleReclaimCandidate[] {
  const out: IdleReclaimCandidate[] = [];
  for (const rec of records.values()) {
    out.push({
      sessionId: rec.sessionId,
      lastActivityAt: rec.lastActivityAt ?? rec.startedAt,
      state: rec.state,
      hasActivationTxn: hasActivationTxnFor(rec.sessionId),
    });
  }
  return out;
}

/** pi 返回的实际 JSONL 路径用于 reload 后绑定原运行时。 */
export function noteRuntimeSessionFile(sessionId: SessionId, sessionFile: string): void {
  patchRecord(sessionId, { sessionFile });
}

/** 标记 agent busy/idle（由 session 输出事件调用）。 */
export function markRuntimeActivity(sessionId: SessionId, activity: "busy" | "idle"): void {
  const rec = records.get(sessionId);
  if (!rec) return;
  if (rec.state === "cold" || rec.state === "stopping" || rec.state === "failed") return;
  rec.state = activity;
  rec.lastActivityAt = Date.now();
  pushRuntimeChanged(rec);
  notifyActivityListeners(sessionId, activity);
}

/** 用户操作刷新活动时刻，避免使用中的会话被按空闲回收。 */
export function markRuntimeUsedByUser(sessionId: SessionId): void {
  const rec = records.get(sessionId);
  if (!rec) return;
  rec.lastActivityAt = Date.now();
  pushRuntimeChanged(rec);
}

/**
 * 用户仍在看着该会话（心跳，docs/design/138）：只刷新使用时刻，**不**推渲染层。
 * 心跳只更新空闲回收依据，不需要让渲染层重绘。
 */
export function noteRuntimeTouched(sessionId: SessionId): void {
  const rec = records.get(sessionId);
  if (!rec) return;
  // 已结束记录等运行时对账，不接受迟到的心跳。
  if (!hasSession(sessionId)) return;
  if (rec.state === "cold" || rec.state === "stopping" || rec.state === "failed") return;
  rec.lastActivityAt = Date.now();
}

/** 安全检查仍发现工作时延后空闲起点。 */
export function deferRuntimeIdleReclaim(sessionId: SessionId): void {
  const rec = records.get(sessionId);
  if (rec && hasSession(sessionId)) rec.lastActivityAt = Date.now();
}

/**
 * 当前用户正在查看的会话（docs/design/138）：渲染层上报的 active 会话，
 * 该会话永不按空闲回收。心跳缺失或过期时由 idleReclaim 暂停自动回收。
 */
let watchedSessionId: SessionId | null = null;

export function noteWatchedSession(sessionId: SessionId | null): void {
  watchedSessionId = sessionId;
}

/** 读取当前登记的 active 会话，回收前必须重读而非复用扫描快照。 */
export function getWatchedSession(): SessionId | null {
  return watchedSessionId;
}

/**
 * 登记一次真实 spawn（含 SESSION_IPC.start 常规路径）。
 * 不做 ready 探针；渲染层可先看到 starting，再由 markRuntimeReady / waitRuntimeReady 推进。
 */
export function noteSessionSpawned(input: {
  sessionId: SessionId;
  sessionFile: string | null;
  cwd: string | null;
  reason?: SessionStartReason;
}): void {
  const reason = input.reason ?? "manual";
  records.delete(input.sessionId);
  const rec = ensureRecord(input.sessionId, {
    sessionFile: input.sessionFile,
    cwd: input.cwd,
  });
  if (rec.sessionFile == null && input.sessionFile) rec.sessionFile = input.sessionFile;
  if (rec.cwd == null && input.cwd) rec.cwd = input.cwd;
  rec.startedAt = Date.now();
  rec.reason = reason;
  rec.createdBy = reason;
  rec.extensionFingerprint = currentExtensionFingerprint(input.cwd);
  rec.state = "starting";
  rec.errorCode = undefined;
  rec.errorMessage = undefined;
  rec.readyPromise = null;
  rec.lastActivityAt = Date.now();
  pushRuntimeChanged(rec);
}

/** 标记运行时已可用（start IPC 模型对齐后 / ready 探针成功）。 */
export function markRuntimeReady(sessionId: SessionId): void {
  const rec = ensureRecord(sessionId, {});
  if (!hasSession(sessionId)) return;
  rec.readyPromise = null;
  rec.lastActivityAt = Date.now();
  rec.errorCode = undefined;
  rec.errorMessage = undefined;
  if (rec.state !== "busy") rec.state = "idle";
  pushRuntimeChanged(rec);
}

/** 扩展变更后：fingerprint 过期的存活 runtime 标 stale（只提示不重启）。 */
export function markExtensionStale(): void {
  for (const rec of records.values()) {
    if (rec.state !== "cold" && rec.state !== "failed") {
      pushRuntimeChanged(rec);
    }
  }
}

export function currentExtensionFingerprint(projectDir?: string | null): string | null {
  try {
    return getCatalogSnapshot(projectDir ?? null).fingerprint;
  } catch {
    return null;
  }
}

/**
 * 运行时就绪检查：对存活实例发轻量 state 探针。
 * spawn 成功不等于 ready；探针成功才把状态推进到 ready/idle。
 */
export async function waitRuntimeReady(
  sessionId: SessionId,
  timeoutMs = RUNTIME_READY_TIMEOUT_MS,
): Promise<void> {
  const rec = ensureRecord(sessionId, {});
  if (rec.state === "ready" || rec.state === "idle" || rec.state === "busy") {
    return;
  }
  if (rec.readyPromise) return rec.readyPromise;

  const run = (async () => {
    patchRecord(sessionId, { state: "starting" });
    const deadline = Date.now() + timeoutMs;
    let lastError = "runtime-ready-timeout";

    while (Date.now() < deadline) {
      if (!hasSession(sessionId)) {
        rec.readyPromise = null;
        patchRecord(sessionId, {
          state: "failed",
          errorCode: "runtime-ready-timeout",
          errorMessage: "pi 进程未存活",
        });
        throw Object.assign(new Error("pi 进程未存活"), {
          code: "runtime-ready-timeout" as SessionRuntimeErrorCode,
        });
      }
      try {
        const state = await fetchSessionState(sessionId, Math.max(1, deadline - Date.now()));
        if (!state || typeof state !== "object" || Array.isArray(state)) {
          throw new Error("state 返回无效状态");
        }
        if (!hasSession(sessionId) || records.get(sessionId) !== rec) {
          throw new Error("pi 进程已退出");
        }
        rec.readyPromise = null;
        rec.lastActivityAt = Date.now();
        patchRecord(sessionId, {
          state: rec.state === "busy" ? "busy" : "idle",
          errorMessage: undefined,
          errorCode: undefined,
        });
        return;
      } catch (err) {
        if (records.get(sessionId) !== rec) throw err;
        lastError = err instanceof Error ? err.message : String(err);
        if (Date.now() >= deadline) break;
        await new Promise((resolve) => {
          setTimeout(resolve, 200);
        });
      }
    }

    rec.readyPromise = null;
    patchRecord(sessionId, {
      state: "failed",
      errorCode: "runtime-ready-timeout",
      errorMessage: `运行时就绪探测超时：${lastError}`,
    });
    throw Object.assign(new Error("运行时就绪探测超时"), {
      code: "runtime-ready-timeout" as SessionRuntimeErrorCode,
    });
  })();

  rec.readyPromise = run;
  return run;
}

function classifyStartError(err: unknown): {
  code: SessionRuntimeErrorCode;
  message: string;
  limit?: SessionLimitReachedError;
} {
  const message = err instanceof Error ? err.message : String(err);
  const limitMatch = message.match(/并行会话已达上限（(\d+)）/);
  if (limitMatch) {
    const limit = Number(limitMatch[1]);
    return {
      code: "limit-reached",
      message,
      limit: {
        code: "limit-reached",
        limit,
        idleCandidateIds: listIdleCandidateIds(),
        message,
      },
    };
  }
  if (message.includes("正在结束")) {
    return { code: "shutting-down", message };
  }
  return { code: "spawn-failed", message };
}

/** idle 候选：runtime 为 idle/ready 且进程仍存活。 */
function listIdleCandidateIds(): SessionId[] {
  const out: SessionId[] = [];
  for (const rec of records.values()) {
    if ((rec.state === "idle" || rec.state === "ready") && hasSession(rec.sessionId)) {
      out.push(rec.sessionId);
    }
  }
  return out;
}

/**
 * 协调器入口：start/reuse + ready barrier + 原因登记。
 * 同 file 复用继续走 SessionRegistry；本层只叠加 runtime 状态。
 */
export async function ensureSessionReady(
  req: CoordinatorStartRequest,
): Promise<{ sessionId: SessionId; reused: boolean }> {
  const reason = req.reason ?? "manual";

  // 同 file 已有 ready 实例：直接复用，不二次 spawn
  if (req.sessionFile) {
    for (const rec of records.values()) {
      if (rec.sessionFile === req.sessionFile && hasSession(rec.sessionId)) {
        rec.lastActivityAt = Date.now();
        pushRuntimeChanged(rec);
        await waitRuntimeReady(rec.sessionId);
        return { sessionId: rec.sessionId, reused: true };
      }
    }
  }

  const requested = req.sessionId ? records.get(req.sessionId) : undefined;
  if (requested && hasSession(requested.sessionId)) {
    requested.lastActivityAt = Date.now();
    pushRuntimeChanged(requested);
    await waitRuntimeReady(requested.sessionId);
    return { sessionId: requested.sessionId, reused: true };
  }

  let sessionId: SessionId;
  try {
    sessionId = await startSession({
      sessionId: req.sessionId,
      cwd: req.cwd,
      sessionFile: req.sessionFile,
      reason,
    });
  } catch (err) {
    const classified = classifyStartError(err);
    if (req.sessionId) {
      ensureRecord(req.sessionId, {
        sessionFile: req.sessionFile ?? null,
        cwd: req.cwd ?? null,
      });
      patchRecord(req.sessionId, {
        state: "failed",
        errorCode: classified.code,
        errorMessage: classified.message,
        reason,
        readyPromise: null,
      });
    }
    if (classified.limit) {
      throw Object.assign(new Error(classified.message), {
        code: "limit-reached",
        limitInfo: classified.limit,
      });
    }
    throw Object.assign(new Error(classified.message), { code: classified.code });
  }

  // spawn 已登记实际 cwd/fingerprint；请求的缺省值不能覆盖它们。
  const rec =
    records.get(sessionId) ??
    ensureRecord(sessionId, {
      sessionFile: req.sessionFile ?? null,
      cwd: req.cwd ?? null,
    });
  const reused =
    rec.startedAt !== null &&
    (rec.state === "ready" || rec.state === "idle" || rec.state === "busy");

  if (!reused) {
    rec.reason = reason;
    if (rec.createdBy === null) rec.createdBy = reason;
    if (rec.startedAt === null) rec.startedAt = Date.now();
    if (rec.extensionFingerprint === null)
      rec.extensionFingerprint = currentExtensionFingerprint(rec.cwd);
    rec.errorCode = undefined;
    rec.errorMessage = undefined;
    patchRecord(sessionId, { state: "starting" });
  } else {
    rec.lastActivityAt = Date.now();
    pushRuntimeChanged(rec);
  }

  try {
    await waitRuntimeReady(sessionId);
  } catch (err) {
    const code = (err as { code?: SessionRuntimeErrorCode }).code;
    if (!reused) {
      try {
        disposeSession(sessionId);
      } catch {
        // dispose 失败不影响错误上抛
      }
      patchRecord(sessionId, {
        state: "failed",
        errorCode: code ?? "runtime-ready-timeout",
        errorMessage: err instanceof Error ? err.message : String(err),
        readyPromise: null,
      });
    }
    throw err;
  }

  return { sessionId, reused };
}

/** 该会话是否有激活事务在途（回收判定用）。 */
function hasActivationTxnFor(sessionId: SessionId): boolean {
  for (const key of activationLocks.keys()) {
    if (key.startsWith(`${sessionId}::`)) return true;
  }
  return false;
}

/** 主进程权威 runtime 快照。 */
export function listRuntimeSnapshots(): SessionRuntimeSnapshot[] {
  for (const rec of records.values()) {
    if (!hasSession(rec.sessionId) && rec.state !== "cold" && rec.state !== "failed") {
      rec.state = "cold";
      rec.readyPromise = null;
    }
  }
  return [...records.values()].map(toSnapshot);
}

/** 设置页的完整存活清单：只读内存，不向运行时发请求、不刷新活动时间。 */
export function listLiveSessionSnapshots(): LiveSessionSnapshot[] {
  return listRuntimeSnapshots().flatMap((snapshot) => {
    const pid = getSessionPid(snapshot.sessionId);
    return pid === null ? [] : [{ ...snapshot, pid }];
  });
}

/** 激活事务互斥：同 sessionId+contributionKey 合并重复点击。 */
export function withActivationLock<T>(
  sessionId: SessionId,
  contributionKey: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = lockKey(sessionId, contributionKey);
  const existing = activationLocks.get(key);
  if (existing) return existing as Promise<T>;
  const prior = [...activationLocks.entries()]
    .filter(([other]) => other.startsWith(`${sessionId}::`))
    .map(([, pending]) => pending);
  const run = prior.length ? Promise.allSettled(prior).then(fn) : fn();
  const promise = run.finally(() => {
    activationLocks.delete(key);
  });
  activationLocks.set(key, promise);
  return promise;
}

export function isActivationInFlight(sessionId: SessionId, contributionKey: string): boolean {
  return activationLocks.has(lockKey(sessionId, contributionKey));
}

/** Prompt 与模式事务共享主进程屏障，防止 IPC 到达顺序造成抢跑。 */
export function assertNoModeTransition(sessionId: SessionId): void {
  if ([...activationLocks.keys()].some((key) => key.startsWith(`${sessionId}::`))) {
    throw new Error("正在切换访问模式");
  }
}

/**
 * 指定会话是否有模式切换事务在途（assertNoModeTransition 的只读版）。
 * 调度器等非 UI 派发路径用它做冲突判定：切换中的会话视为忙，不插 prompt。
 */
export function hasModeTransition(sessionId: SessionId): boolean {
  return [...activationLocks.keys()].some((key) => key.startsWith(`${sessionId}::`));
}

/** 测试用。 */
export function __resetRuntimeCoordinatorForTests(): void {
  records.clear();
  activationLocks.clear();
  activityListeners.clear();
  watchedSessionId = null;
}

export { RUNTIME_IPC };
