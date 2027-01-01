import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PromptSource } from "../../shared/agent/inputOrigin";
import {
  type AgentCommand,
  type AgentOutput,
  type AgentTarget,
  SESSION_EVENT_TYPES,
} from "../../shared/agent/protocol";
import { RUNTIME_READY_TIMEOUT_MS } from "../../shared/contribution";
import { getI18nLocale } from "../../shared/i18n";
import type {
  PiAgentEvent,
  PiImageContent,
  PiQueuedMessages,
  PromptDisposition,
  QueueIntent,
  SessionId,
  SessionPushMessage,
  SessionStartRequest,
} from "../../shared/ipc";
import { SESSION_IPC, SESSION_UI_IPC } from "../../shared/ipc";
import { type AgentProcess, startSdkProcess, stopAgentProcess } from "../agent/agentProcess";
import { procService } from "../proc/procService";
import { getSettings } from "../settings/settings";
import { clearQuestionTools, observeQuestionTool } from "../view/interactionViews";
import {
  closeSessionViews,
  ensureViewHost,
  getViewHostRendezvousPath,
  retainSessionViews,
} from "../view/viewHost";
import { getMainWindow } from "../window/createMainWindow";
import {
  getSessionUiLedger,
  initSessionUi,
  type SessionUiAnswer,
  type SessionUiSink,
} from "./extensionUi";
import { nativeServiceError } from "./nativeServiceError";
import { PiDiagnostics } from "./piDiagnostics";
import { readDefaultModel } from "./piSettings";
import { QueuedImages } from "./queuedImages";
import {
  assertNoModeTransition,
  deferRuntimeIdleReclaim,
  getRuntimeState,
  markRuntimeActivity,
  markRuntimeExit,
  markRuntimeReady,
  markRuntimeUsedByUser,
  noteRuntimeSessionFile,
  noteSessionSpawned,
} from "./runtimeCoordinator";
import {
  getSessionComputerWait,
  noteSessionComputerTool,
  publishSessionActivity,
} from "./sessionActivity";
import { clearSessionCwd, noteSessionCwd } from "./sessionCwdRegistry";
import { publishSessionEvent, publishSessionUiEvent } from "./sessionEvents";
import {
  normalizeMaxParallelSessions,
  type SessionInstanceSnapshot,
  SessionRegistry,
  sessionFileKey,
} from "./sessionRegistry";

/**
 * 高频流式事件进帧合批（约 32ms）；边界事件立即 flush + 单条下发，
 * 避免状态机依赖被延迟到下一帧。
 */
const BATCHABLE_EVENT_TYPES = new Set<string>(["message_update", "tool_execution_update"]);

/** 高频流式事件合批窗口（ms）。 */
const EVENT_BATCH_MS = 32;

/** pi bash 工具名（后台进程快照边界）。 */
function isBashTool(toolName: string | undefined): boolean {
  return toolName === "bash" || toolName === "shell";
}

interface PendingRequest {
  resolve: (data: unknown) => void;
  reject: (error: Error) => void;
}

interface SessionInstance extends SessionInstanceSnapshot {
  child: AgentProcess | null;
  /** 同 id 重启 ++，用于 exit 回调过滤过期子进程。 */
  generation: number;
  nextRequestId: number;
  pendingRequests: Map<number, PendingRequest>;
  /** 空闲复核与压缩共用锁，避免新 prompt 在复核期间插入。 */
  manualCompactionPending: boolean;
  queuedImages: QueuedImages;
  diagnostics?: PiDiagnostics;
  eventBatch: PiAgentEvent[];
  eventBatchTimer: ReturnType<typeof setTimeout> | null;
  cwd: string;
}

const registry = new SessionRegistry();
/** 运行时实例：Map key 为 SessionId（≠ SessionSummary.id）。 */
const instances = new Map<SessionId, SessionInstance>();

function createSessionId(): SessionId {
  return `sess_${randomUUID()}`;
}

function push(sessionId: SessionId, message: Omit<SessionPushMessage, "sessionId">): void {
  const output = { ...message, sessionId } as SessionPushMessage;
  publishSessionEvent(output);
  getMainWindow()?.webContents.send(SESSION_IPC.output, output);
}

/**
 * 扩展 UI 子协议的传输：推给渲染层 + 写回该会话的进程。
 * 与 SessionPushMessage 分开一条通道，不改会话事件流的固定结构（docs/design/123）。
 */
const sessionUiSink: SessionUiSink = {
  push(message) {
    publishSessionUiEvent(message);
    const win = getMainWindow();
    if (!win) return false;
    win.webContents.send(SESSION_UI_IPC.output, message);
    return true;
  },
  sendAnswer(sessionId, answer) {
    const child = instances.get(sessionId)?.child;
    if (!child) return false;
    try {
      child.send({ kind: "answer", answer });
      return true;
    } catch {
      // 进程正在退出：调用方按「已不在」处理
      return false;
    }
  },
};

function sessionUi() {
  return getSessionUiLedger() ?? initSessionUi(sessionUiSink);
}

function flushEventBatch(inst: SessionInstance): void {
  if (inst.eventBatchTimer !== null) {
    clearTimeout(inst.eventBatchTimer);
    inst.eventBatchTimer = null;
  }
  if (inst.eventBatch.length === 0) return;
  const events = inst.eventBatch;
  inst.eventBatch = [];
  push(inst.id, { type: "eventBatch", payload: events });
}

/** 高频流式事件入批；边界事件先 flush 再单条下发。 */
function pushAgentEvent(inst: SessionInstance, event: PiAgentEvent): void {
  if (BATCHABLE_EVENT_TYPES.has(event.type)) {
    inst.eventBatch.push(event);
    if (inst.eventBatchTimer === null) {
      inst.eventBatchTimer = setTimeout(() => {
        inst.eventBatchTimer = null;
        flushEventBatch(inst);
      }, EVENT_BATCH_MS);
    }
    return;
  }
  flushEventBatch(inst);
  push(inst.id, { type: "event", payload: event });
}

function syncRegistrySnapshot(inst: SessionInstance): void {
  registry.upsert({
    id: inst.id,
    sessionFile: inst.sessionFile,
    childAlive: inst.child !== null && !inst.shuttingDown,
    shuttingDown: inst.shuttingDown,
  });
}

function getLiveInstance(id: SessionId): SessionInstance | null {
  const inst = instances.get(id);
  if (!inst?.child || inst.shuttingDown) return null;
  return inst;
}

/** 指定 sessionId 是否有存活会话进程。 */
export function hasSession(id: SessionId): boolean {
  return getLiveInstance(id) !== null;
}

/** 读取存活会话的 PID；不启动进程，已进入关闭流程时返回 null。 */
export function getSessionPid(sessionId: SessionId): number | null {
  return getLiveInstance(sessionId)?.child?.pid ?? null;
}

/** 当前存活实例 id 列表（调试 / 对账 / 默认模型广播）。 */
export function listLiveSessions(): SessionId[] {
  return [...instances.values()]
    .filter((i) => i.child !== null && !i.shuttingDown)
    .map((i) => i.id);
}

function maxParallelSessions(): number {
  return normalizeMaxParallelSessions(getSettings().maxParallelSessions);
}

function buildInstance(id: SessionId, cwd: string, sessionFile: string | null): SessionInstance {
  return {
    id,
    sessionFile,
    childAlive: false,
    shuttingDown: false,
    child: null,
    generation: 0,
    nextRequestId: 0,
    pendingRequests: new Map(),
    manualCompactionPending: false,
    queuedImages: new QueuedImages(),
    eventBatch: [],
    eventBatchTimer: null,
    cwd,
  };
}

function bindInstanceIO(inst: SessionInstance, child: AgentProcess): void {
  const generation = inst.generation;
  /** 过期子进程（restart/dispose 后）的数据不得再写入当前实例。 */
  const stale = (): boolean => inst.generation !== generation || inst.child !== child;

  const diagnostics = new PiDiagnostics(
    (message) => {
      if (stale()) return;
      sessionUiSink.push({
        sessionId: inst.id,
        type: "notice",
        id: randomUUID(),
        payload: { level: "warning", message },
      });
    },
    (payload) => push(inst.id, { type: "error", payload }),
  );
  inst.diagnostics = diagnostics;
  child.stderr?.on("data", (chunk: Buffer) => {
    if (!stale()) diagnostics.write(chunk);
  });
  child.stderr?.on("end", () => {
    if (!stale()) diagnostics.end();
  });

  // exit 可能早于最后一块 stderr，启动失败也可能只收到 error + close。
  void child.closed.then((code) => {
    if (stale()) return;
    publishSessionActivity({ sessionId: inst.id, token: child, kind: "exit" });
    diagnostics.end();
    inst.child = null;
    inst.shuttingDown = false;
    inst.childAlive = false;
    flushEventBatch(inst);
    for (const pending of inst.pendingRequests.values()) {
      pending.reject(new Error("pi 进程已退出"));
    }
    inst.pendingRequests.clear();
    inst.queuedImages.reset();
    procService.noteSessionDisposed(inst.id);
    // pi 退出 → 旁路对端关闭；只回收该会话名下打开中的视图
    clearQuestionTools(inst.id);
    closeSessionViews(inst.id);
    // 未答的扩展对话框同样随进程结算（写不回也要撤窗）
    sessionUi().dropSession(inst.id);
    registry.remove(inst.id);
    // 实例对象保留与否：exit 后进程已死，移除 Map 以便同 file 冷启动新 id
    instances.delete(inst.id);
    markRuntimeExit(inst.id);
    clearSessionCwd(inst.id);
    push(inst.id, { type: "exit", payload: code ?? -1 });
  });
}

// 仅在主进程完成来源和项目核验后传入，不接受通用 start IPC 附带分支参数。
interface ForkLaunch {
  sourceFile: string;
  newId: string;
  cwd: string;
  beforeSpawn: () => Promise<void>;
}

async function spawnInstance(
  sessionId: SessionId,
  req: SessionStartRequest,
  fork?: ForkLaunch,
): Promise<SessionInstance> {
  const cwd = fork?.cwd ?? (req.cwd && fs.existsSync(req.cwd) ? req.cwd : os.homedir());
  const sessionFile = req.sessionFile ?? null;
  const target: AgentTarget = fork
    ? { kind: "fork", sourceFile: fork.sourceFile, newId: fork.newId }
    : sessionFile
      ? { kind: "resume", file: sessionFile }
      : { kind: "create" };

  // View Host 失败不阻塞会话：扩展 SDK 探测不到 env 时回落 TUI/对话框
  let viewEnv: Awaited<ReturnType<typeof ensureViewHost>> | null = null;
  try {
    viewEnv = await ensureViewHost();
  } catch {
    viewEnv = null;
  }

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PIDESK_NATIVE_FEATURES: JSON.stringify(getSettings().nativeFeatures),
    PIDESK_LOCALE: getI18nLocale(),
  };
  if (viewEnv) {
    // 双前缀（docs/design/08 §12）：PIDESK_VIEW_* 为主，PI_VIEW_* 同值别名供其它宿主复用
    env.PIDESK_VIEW_ENDPOINT = viewEnv.endpoint;
    env.PIDESK_VIEW_TOKEN = viewEnv.token;
    env.PIDESK_VIEW_PROTOCOL = viewEnv.protocol;
    env.PIDESK_VIEW_SESSION = sessionId;
    env.PI_VIEW_ENDPOINT = viewEnv.endpoint;
    env.PI_VIEW_TOKEN = viewEnv.token;
    env.PI_VIEW_PROTOCOL = viewEnv.protocol;
    env.PI_VIEW_SESSION = sessionId;
    // 稳定 rendezvous（docs/design/15 P0-1）：Host 重启后 SDK 从该文件刷新 endpoint/token
    const rendezvous = viewEnv.rendezvousPath ?? getViewHostRendezvousPath();
    env.PIDESK_VIEW_RENDEZVOUS = rendezvous;
    env.PI_VIEW_RENDEZVOUS = rendezvous;
  }

  // Contribution key 映射（docs/design/16）：access-mode / panel / settings 都要透传，
  // 否则 Telegram 等 panel 扩展拿不到 key，Catalog 冷态绑定会失败。
  try {
    const { getCatalogSnapshot } = await import("../extension/contributionCatalog.js");
    const catalog = getCatalogSnapshot(cwd);
    const keyById: Record<string, string> = {};
    const ambiguous = new Set<string>();
    for (const entry of catalog.entries) {
      if (ambiguous.has(entry.id)) continue;
      if (keyById[entry.id] && keyById[entry.id] !== entry.key) {
        delete keyById[entry.id];
        ambiguous.add(entry.id);
        continue;
      }
      keyById[entry.id] = entry.key;
    }
    if (Object.keys(keyById).length > 0) {
      const encoded = JSON.stringify(keyById);
      env.PIDESK_VIEW_CONTRIBUTION_KEYS = encoded;
      env.PI_VIEW_CONTRIBUTION_KEYS = encoded;
    }
  } catch {
    // Catalog 扫描失败不阻塞会话
  }

  if (fork) await fork.beforeSpawn();
  const existing = instances.get(sessionId);
  // 并发同 id start 的兜底（TOCTOU 防护只覆盖带 sessionFile 的请求）：
  // 两次 start 都过了 decideStart 后，第二个 spawnInstance 会 generation++ 把
  // 第一个 child 顶成无人写入也无人 kill 的孤儿——发现存活实例直接收编返回
  if (existing?.child && !existing.shuttingDown) {
    return existing;
  }
  const inst = existing ?? buildInstance(sessionId, cwd, sessionFile);
  inst.cwd = cwd;
  inst.sessionFile = sessionFile;
  inst.shuttingDown = false;
  const generation = ++inst.generation;
  const child = startSdkProcess({ cwd, env, target }, (message) => {
    if (inst.generation === generation && inst.child === child) handleAgentOutput(inst, message);
  });
  inst.child = child;
  inst.childAlive = true;
  instances.set(sessionId, inst);
  noteSessionCwd(sessionId, cwd);
  // 后台进程登记以 JSONL 路径为跨重启锚点：SessionId 每次都换，sessionFile 不换
  procService.noteSessionFile(sessionId, sessionFile);
  noteSessionSpawned({
    sessionId,
    sessionFile,
    cwd,
    reason: req.reason ?? "manual",
  });
  bindInstanceIO(inst, child);
  syncRegistrySnapshot(inst);
  return inst;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * 把 settings 的 defaultProvider/defaultModel 写入目标会话。
 * target 为 "all" 时广播到所有存活实例。
 * 返回是否至少有一个目标成功对齐；失败按退避重试，覆盖冷启动模型表未就绪、
 * 以及 恢复会话时把旧 model_change 写回这两种竞态。
 */
export async function applyDefaultModelToSession(
  target: SessionId | "all" = "all",
  options?: { retries?: number; delayMs?: number },
): Promise<boolean> {
  const retries = options?.retries ?? 3;
  const delayMs = options?.delayMs ?? 300;
  const { provider, modelId } = readDefaultModel();
  if (!provider || !modelId) return false;

  const ids = target === "all" ? listLiveSessions() : hasSession(target) ? [target] : [];
  if (ids.length === 0) return false;

  let anyOk = false;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const live = ids.filter((id) => hasSession(id));
    if (live.length === 0) return anyOk;
    const results = await Promise.all(
      live.map(async (id) => {
        try {
          await setSessionModel(id, provider, modelId);
          return true;
        } catch {
          return false;
        }
      }),
    );
    if (results.some(Boolean)) {
      anyOk = true;
      if (results.every(Boolean)) return true;
    }
    if (attempt === retries) return anyOk;
    await sleep(delayMs * (attempt + 1));
  }
  return anyOk;
}

/**
 * 启动 pi 会话（多实例并行，docs/多会话并行架构方案）。
 * - 同 sessionFile 存活实例：返回既有 SessionId，不 spawn 第二个（决策 #4）
 * - 同 sessionId 再 start：先 dispose 该实例再 spawn（generation++）
 * - 超过 maxParallelSessions：失败，不自动杀最旧
 */
const startsById = new Map<SessionId, Promise<SessionId>>();
const disposalPromises = new Map<SessionId, Promise<void>>();

/** 等待会话实际退出，不提前释放并发名额或同 file 写入锁。 */
export async function waitForSessionDisposal(sessionId: SessionId): Promise<void> {
  await disposalPromises.get(sessionId);
}

export function startSession(req: SessionStartRequest): Promise<SessionId> {
  const id = req.sessionId;
  if (!id) return startSessionOnce(req);
  const existing = startsById.get(id);
  if (existing) return existing;
  const pending = startSessionOnce(req).finally(() => startsById.delete(id));
  startsById.set(id, pending);
  return pending;
}

async function startSessionOnce(req: SessionStartRequest, fork?: ForkLaunch): Promise<SessionId> {
  const max = maxParallelSessions();
  const sessionFile = req.sessionFile;

  if (sessionFile && isSessionFileReservedForRecovery(sessionFile)) {
    return Promise.reject(new Error("RECOVERY_IN_PROGRESS"));
  }
  if (sessionFile) {
    const inflight = registry.fileStartInflight(sessionFile);
    if (inflight) return inflight;
  }

  const runStart = async (): Promise<SessionId> => {
    // 判定前再查一次（inflight 已 settle / 其它路径可能已写入）
    const decision = registry.decideStart(req, createSessionId, max);

    if (decision.kind === "reuse") {
      // 同 file 复用：可选回填 sessionId 请求（渲染层预生成 id 与既有不同时以既有为准）
      return decision.sessionId;
    }
    if (decision.kind === "reject" || decision.kind === "reject-limit") {
      throw new Error(decision.error);
    }

    const sessionId = decision.sessionId;
    if (decision.kind === "restart") {
      disposeSession(sessionId);
      await waitForSessionDisposal(sessionId);
    }

    // 在第一次 await 前预留额度，避免不同冷会话并发启动突破上限。
    registry.upsert({
      id: sessionId,
      sessionFile: sessionFile ?? null,
      childAlive: false,
      shuttingDown: false,
    });
    return spawnInstance(sessionId, req, fork)
      .then((inst) => {
        // 清理主进程 Map 中已不存在的孤儿会话视图，保证 Host 视图 sessionId ⊆ 存活实例
        retainSessionViews(new Set(listLiveSessions()));
        return inst.id;
      })
      .catch((error: unknown) => {
        if (!hasSession(sessionId)) registry.remove(sessionId);
        throw error;
      });
  };

  if (sessionFile) {
    return registry.beginFileStart(sessionFile, runStart);
  }
  return runStart();
}

const reservedRecoveryFiles = new Set<string>();

function isSessionFileReservedForRecovery(file: string): boolean {
  return reservedRecoveryFiles.has(sessionFileKey(file));
}

function isSessionFileLive(file: string): boolean {
  return registry.sessionIdForFile(file) !== null;
}

/** 准备原会话分支期间，普通历史启动不得抢先打开同一来源。 */
export function sessionFileInUse(file: string): boolean {
  return isSessionFileReservedForRecovery(file) || isSessionFileLive(file);
}

/** 单独预留运行时名额。核验 state 之前不能用来源或未确认的路径认领索引。 */
export async function startRecoveredSession(
  fork: ForkLaunch,
  verifyFile: (file: string) => Promise<void>,
): Promise<{ runtimeId: SessionId; file: string }> {
  const sourceKey = sessionFileKey(fork.sourceFile);
  if (reservedRecoveryFiles.has(sourceKey) || isSessionFileLive(fork.sourceFile)) {
    throw new Error("RECOVERY_INVALID_SOURCE");
  }
  reservedRecoveryFiles.add(sourceKey);
  let runtimeId: SessionId | null = null;
  try {
    runtimeId = await startSessionOnce({ cwd: fork.cwd, reason: "manual" }, fork);
    const inst = getLiveInstance(runtimeId);
    const state = await request(runtimeId, { op: "state" }, RUNTIME_READY_TIMEOUT_MS);
    if (
      !state ||
      typeof state !== "object" ||
      !("sessionId" in state) ||
      state.sessionId !== fork.newId ||
      !("sessionFile" in state) ||
      typeof state.sessionFile !== "string" ||
      !path.isAbsolute(state.sessionFile)
    ) {
      throw new Error("RECOVERY_INVALID_BRANCH");
    }
    const file = path.resolve(state.sessionFile);
    await verifyFile(file);
    if (!inst || getLiveInstance(runtimeId) !== inst || isSessionFileLive(file)) {
      throw new Error("RECOVERY_INVALID_BRANCH");
    }
    inst.sessionFile = file;
    registry.patch(runtimeId, { sessionFile: file });
    procService.noteSessionFile(runtimeId, file);
    noteRuntimeSessionFile(runtimeId, file);
    markRuntimeReady(runtimeId);
    return { runtimeId, file };
  } catch (error) {
    if (runtimeId) {
      const inst = getLiveInstance(runtimeId);
      if (inst) disposeSession(runtimeId);
    }
    throw error;
  } finally {
    reservedRecoveryFiles.delete(sourceKey);
  }
}

/** 先分流控制消息与扩展交互，只有白名单事件进入会话流。 */
function handleAgentOutput(inst: SessionInstance, message: AgentOutput): void {
  switch (message.kind) {
    case "computerAccessChanged":
      publishSessionActivity({ sessionId: inst.id, kind: "access" });
      return;
    case "service": {
      const child = inst.child;
      if (!child || inst.shuttingDown) return;
      const reply = (
        result: Extract<
          import("../../shared/agent/protocol").AgentInput,
          { kind: "serviceResult" }
        >,
      ) => {
        if (inst.child === child && !inst.shuttingDown) child.send(result);
      };
      void import("../extension/nativeServices.js")
        .then(({ sessionServiceCall }) => sessionServiceCall(inst.id, child, message.call))
        .then(
          (data) => reply({ kind: "serviceResult", id: message.id, ok: true, data }),
          (error: unknown) =>
            reply({
              kind: "serviceResult",
              id: message.id,
              ok: false,
              error: nativeServiceError(message.call, error),
            }),
        )
        .catch(() => {});
      return;
    }
    case "result": {
      const pending = inst.pendingRequests.get(message.id);
      if (!pending) return;
      inst.pendingRequests.delete(message.id);
      if (message.ok) pending.resolve(message.data);
      else pending.reject(new Error(message.error));
      return;
    }
    case "ui":
      sessionUi().handleRecord(inst.id, message.request);
      return;
    case "dismiss":
      sessionUi().dismiss(inst.id, message.id, message.reason);
      return;
    case "extensionError":
      inst.diagnostics?.extensionError(message.detail);
      return;
    case "warning":
      inst.diagnostics?.write(Buffer.from(`Warning: ${message.message}\n`));
      return;
    case "progress":
      return;
    case "error":
      push(inst.id, { type: "error", payload: message.message });
      return;
    case "event":
      break;
  }
  const event = message.event;
  if (!event || typeof event !== "object" || !("type" in event)) return;
  if (typeof event.type === "string" && SESSION_EVENT_TYPES.has(event.type)) {
    const agentEvent = event as PiAgentEvent;
    observeQuestionTool(inst.id, agentEvent);
    const outputEvent =
      agentEvent.type === "queue_update"
        ? { type: "queue_update" as const, ...inst.queuedImages.update(agentEvent) }
        : agentEvent;
    // 工具/队列/压缩等扩展活动也算工作，不能仅依赖 agent_start 的到达顺序。
    deferRuntimeIdleReclaim(inst.id);
    if (inst.child && agentEvent.type === "tool_execution_start")
      noteSessionComputerTool(inst.id, inst.child, agentEvent.toolCallId, agentEvent.toolName);
    else if (inst.child && agentEvent.type === "tool_execution_end")
      noteSessionComputerTool(inst.id, inst.child, agentEvent.toolCallId);
    if (agentEvent.type === "agent_start") {
      markRuntimeActivity(inst.id, "busy");
    } else if (agentEvent.type === "agent_settled") {
      if (inst.child)
        publishSessionActivity({ sessionId: inst.id, token: inst.child, kind: "settled" });
      // 会话级收口点才发 idle：agent_end 之后还可能自动重试／压缩恢复／before_settle 续跑，
      // 在它上面发 idle 会让调度器提前回填完成时刻（docs/design/76 §6.4）
      markRuntimeActivity(inst.id, "idle");
    }
    // 后台进程监控（docs/design/37）：只读旁路，不改 push 格式
    if (agentEvent.type === "tool_execution_start" && isBashTool(agentEvent.toolName)) {
      const rootPid = inst.child?.pid;
      if (typeof rootPid === "number") {
        procService.noteBashStart(inst.id, rootPid, agentEvent.toolCallId);
      }
    } else if (agentEvent.type === "tool_execution_end") {
      // toolName 在 end 事件里可缺省：一律按 toolCallId 收口 pending bash（无则 no-op）
      // SDK 只在真正进入 execute 后记录时长（包括抛错）。权限/参数拦截不能认领下一次调用的进程。
      const skipped = agentEvent.isError === true && agentEvent.durationMs === undefined;
      procService.noteBashEnd(inst.id, agentEvent.toolCallId, skipped);
    }
    pushAgentEvent(inst, outputEvent);
  }
}

/** 向指定会话提交操作；prompt 等待受理而非整轮结束。 */
function request(
  sessionId: SessionId,
  command: AgentCommand,
  timeoutMs?: number,
): Promise<unknown> {
  const inst = getLiveInstance(sessionId);
  if (!inst?.child) {
    return Promise.reject(new Error("pi 会话未启动"));
  }
  if (command.op === "prompt" && inst.manualCompactionPending) {
    return Promise.reject(new Error("会话正在压缩，请等待完成后重试"));
  }
  if (command.op === "prompt") {
    publishSessionActivity({
      sessionId,
      token: inst.child,
      kind: "input",
      origin: command.origin ?? { id: randomUUID(), source: "unknown" },
    });
  } else if (["abort", "reload", "setModel", "compact", "telegram"].includes(command.op)) {
    publishSessionActivity({
      sessionId,
      token: inst.child,
      kind: command.op === "reload" ? "reload" : command.op === "setModel" ? "model" : "abort",
    });
  }
  // 读状态的后台轮询不续命；用户操作在写出前和应答后都记账，覆盖长耗时扩展命令。
  const userAction = !["state", "commands", "stats", "models", "thinkingLevels"].includes(
    command.op,
  );
  if (userAction) markRuntimeUsedByUser(sessionId);
  const id = ++inst.nextRequestId;
  return new Promise<unknown>((resolve, reject) => {
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            inst.pendingRequests.delete(id);
            reject(new Error(`${command.op} 请求超时`));
          }, timeoutMs);
    inst.pendingRequests.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        if (userAction && instances.get(sessionId) === inst && inst.childAlive)
          markRuntimeUsedByUser(sessionId);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        if (userAction && instances.get(sessionId) === inst && inst.childAlive)
          markRuntimeUsedByUser(sessionId);
        reject(error);
      },
    });
    try {
      inst.child?.send({ kind: "request", id, command });
    } catch (error) {
      clearTimeout(timer);
      inst.pendingRequests.delete(id);
      reject(error instanceof Error ? error : new Error("向 pi 提交请求失败"));
    }
  });
}

/** 手动压缩指定的存活空闲实例；复核期间与压缩期间均拒绝并发执行。 */
export async function compactSession(sessionId: SessionId): Promise<void> {
  const inst = getLiveInstance(sessionId);
  if (!inst) throw new Error("pi 会话未启动");
  const canCompact = (): boolean => {
    const state = getRuntimeState(sessionId);
    return (state === "ready" || state === "idle") && inst.pendingRequests.size === 0;
  };
  if (inst.manualCompactionPending || !canCompact()) {
    throw new Error("会话正在运行，请等待空闲后重试");
  }
  const generation = inst.generation;
  inst.manualCompactionPending = true;
  try {
    const state = await fetchSessionState(sessionId, 5000);
    assertNoModeTransition(sessionId);
    if (getLiveInstance(sessionId) !== inst || inst.generation !== generation || !canCompact()) {
      throw new Error("会话状态已变化，请重试");
    }
    const value = state && typeof state === "object" ? (state as Record<string, unknown>) : null;
    if (
      value?.isStreaming !== false ||
      value.isCompacting !== false ||
      value.pendingMessageCount !== 0 ||
      (value.activeTaskCount !== undefined && value.activeTaskCount !== 0) ||
      value.isRetrying === true
    ) {
      throw new Error("会话正在运行，请等待空闲后重试");
    }
    // 模型摘要可能耗时数分钟；仅转发 pi 原生事件，不合成 transcript 通知。
    await request(sessionId, { op: "compact" }, 10 * 60_000);
  } finally {
    inst.manualCompactionPending = false;
  }
}

export interface PromptSessionOptions {
  /** Bound voice tasks must fail instead of silently entering a changed session's queue. */
  requireIdle?: boolean;
  /** Trusted host ingress; never copied from renderer request data. Missing means no desktop authority. */
  source?: PromptSource;
  images?: PiImageContent[];
  /** 运行中排队意图；空闲时 pi 忽略该字段（同时兜住本地运行态滞后的竞态）。 */
  streamingBehavior?: QueueIntent;
  /**
   * 超时未收到 pi 接受响应则 reject（调度器等无人值守路径用它，
   * 防止挂起的 pi 永久占住派发状态）；用户输入路径不传，保持无限等待。
   */
  timeoutMs?: number;
}

function parseDisposition(data: unknown): PromptDisposition {
  const value =
    data && typeof data === "object" ? (data as { disposition?: unknown }).disposition : undefined;
  if (value === "queued" || value === "handled" || value === "started") return value;
  throw new Error("Invalid prompt disposition");
}

/**
 * 提交用户输入（"/" 技能与模板由 pi 自动展开）。
 * `images` 使用 SDK 的 `ImageContent[]`，随 prompt 一并进入 user content。
 * 返回 pi 的受理结果（started / queued / handled），渲染层据此对账乐观消息。
 */
export function promptSession(
  sessionId: SessionId,
  text: string,
  options?: PromptSessionOptions,
): Promise<PromptDisposition> {
  markRuntimeUsedByUser(sessionId);
  const fields: {
    message: string;
    images?: PiImageContent[];
    streamingBehavior?: QueueIntent;
    requireIdle?: boolean;
  } = { message: text };
  if (options?.images && options.images.length > 0) fields.images = options.images;
  if (options?.streamingBehavior) fields.streamingBehavior = options.streamingBehavior;
  if (options?.requireIdle) fields.requireIdle = true;
  const origin = { id: randomUUID(), source: options?.source ?? "unknown" } as const;
  const token = getSessionProcessToken(sessionId);
  const shadow = getLiveInstance(sessionId)?.queuedImages;
  const pending = shadow?.beginPrompt(
    text,
    options?.streamingBehavior ?? "followUp",
    fields.images,
  );
  return request(sessionId, { op: "prompt", ...fields, origin }, options?.timeoutMs)
    .then(parseDisposition)
    .then(
      (disposition) => {
        if (token)
          publishSessionActivity({
            sessionId,
            token,
            kind: "accepted",
            inputId: origin.id,
            disposition,
          });
        if (pending) shadow?.finishPrompt(pending, disposition);
        return disposition;
      },
      (error: unknown) => {
        if (token)
          publishSessionActivity({
            sessionId,
            token,
            kind: "accepted",
            inputId: origin.id,
            disposition: "failed",
          });
        if (pending) shadow?.finishPrompt(pending);
        throw error;
      },
    );
}

/** Dedicated local ingress; remote prompt/queue APIs cannot select this operation or its provenance. */
export async function guideFeedbackSession(
  sessionId: SessionId,
  token: object,
  inputId: string,
  callId: string,
  text: string,
): Promise<void> {
  if (
    getSessionProcessToken(sessionId) !== token ||
    !getSessionComputerWait(sessionId, token, inputId, callId)
  )
    throw new Error("VOICE_GUIDE_CHANGED");
  const disposition = parseDisposition(
    await request(
      sessionId,
      {
        op: "guideFeedback",
        message: text,
        inputId,
        callId,
        origin: { id: randomUUID(), source: "local" },
      },
      5000,
    ),
  );
  if (disposition !== "queued") throw new Error("VOICE_GUIDE_CHANGED");
}

function toStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/** 清空 pi 队列并取回实际后缀；附上本进程保存的图片以供撤回/重排。 */
export async function clearSessionQueue(sessionId: SessionId): Promise<PiQueuedMessages> {
  const shadow = getLiveInstance(sessionId)?.queuedImages;
  const clearing = shadow?.beginClear();
  try {
    const data = await request(sessionId, { op: "clearQueue" }, 5000);
    const record = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
    const snapshot = {
      steering: toStringArray(record.steering),
      followUp: toStringArray(record.followUp),
    };
    return clearing && shadow ? shadow.finishClear(clearing, snapshot) : snapshot;
  } catch (error) {
    if (clearing) shadow?.cancelClear(clearing);
    throw error;
  }
}

/** 中断当前执行，等待内核空闲后应答。 */
export function abortSession(sessionId: SessionId): Promise<void> {
  clearQuestionTools(sessionId);
  sessionUi().dropSession(sessionId);
  return request(sessionId, { op: "abort" }).then(() => undefined);
}

/** Existing desktop UI fire-and-forget wrapper. */
export function interruptSession(sessionId: SessionId): void {
  void abortSession(sessionId).catch(() => {});
}

/**
 * 渲染层作答扩展对话框。
 * 返回 false = 该请求已被超时 / 会话结束先行结算，或应答与方法不匹配。
 */
export function respondSessionUi(
  sessionId: SessionId,
  id: string,
  answer: SessionUiAnswer,
): boolean {
  const accepted = sessionUi().respond(sessionId, id, answer);
  if (accepted) markRuntimeUsedByUser(sessionId);
  return accepted;
}

/** 自动回收只比较进程对象身份，避免异步探测结束后误关同 id 的新进程。 */
export function getSessionProcessToken(sessionId: SessionId): object | null {
  return getLiveInstance(sessionId)?.child ?? null;
}

/** 在途请求（包括非 agent 命令）必须得到应答，自动回收不得将其打断。 */
export function hasPendingSessionRequests(sessionId: SessionId): boolean {
  return (getLiveInstance(sessionId)?.pendingRequests.size ?? 0) > 0;
}

/**
 * 存活实例从内存导出 HTML，比独立导出多出系统提示词与工具定义。
 */
export function exportHtml(sessionId: SessionId, outputPath: string): Promise<void> {
  markRuntimeUsedByUser(sessionId);
  return request(sessionId, { op: "exportHtml", outputPath }).then(() => undefined);
}

/** 读取当前会话消息（恢复历史会话用）。 */
export async function fetchSessionMessages(sessionId: SessionId): Promise<unknown[]> {
  const data = await request(sessionId, { op: "messages" });
  if (
    data &&
    typeof data === "object" &&
    Array.isArray((data as { messages?: unknown }).messages)
  ) {
    return (data as { messages: unknown[] }).messages;
  }
  return [];
}

/** 读取 pi 可用斜杠命令。 */
export function fetchSlashCommands(sessionId: SessionId): Promise<unknown> {
  return request(sessionId, { op: "commands" });
}

export function deliverTelegram(
  sessionId: SessionId,
  command: Extract<AgentCommand, { op: "telegram" }>,
) {
  return request(sessionId, command);
}

/** 设置思考档位（pi 会按当前模型能力 clamp）。 */
export function setThinkingLevel(sessionId: SessionId, level: string): Promise<void> {
  return request(sessionId, { op: "setThinking", level }).then(() => undefined);
}

/** 读取当前模型支持的思考档位。 */
export function fetchAvailableThinkingLevels(sessionId: SessionId): Promise<unknown> {
  return request(sessionId, { op: "thinkingLevels" }, 5000);
}

/** 设置会话名（非空名字由 pi 追加 session_info）。 */
export function setSessionName(sessionId: SessionId, name: string): Promise<void> {
  return request(sessionId, { op: "rename", name }).then(() => undefined);
}

/** 存活实例对应的会话文件；未启动或尚未落盘为 null。 */
export function getLiveSessionFile(sessionId: SessionId): string | null {
  return getLiveInstance(sessionId)?.sessionFile ?? null;
}

/** 会话文件当前是否有本应用存活的 pi 实例。 */
export function liveSessionIdForFile(file: string): SessionId | null {
  return registry.findByFile(file)?.id ?? null;
}

/** 读取会话状态（模型 / 思考档位等）。 */
export async function fetchSessionState(
  sessionId: SessionId,
  timeoutMs?: number,
): Promise<unknown> {
  const state = await request(sessionId, { op: "state" }, timeoutMs);
  const file =
    state && typeof state === "object"
      ? (state as { sessionFile?: unknown }).sessionFile
      : undefined;
  if (typeof file === "string" && file) {
    const inst = instances.get(sessionId);
    if (inst) {
      // 新建时尚无文件名。首次拿到 SDK 路径后才能把后台进程关联到跨重启的 JSONL。
      if (inst.sessionFile !== file) procService.noteSessionFile(sessionId, file);
      inst.sessionFile = file;
      registry.patch(sessionId, { sessionFile: file });
      noteRuntimeSessionFile(sessionId, file);
    }
  }
  return state;
}

/** 读取会话用量统计（含 contextUsage）。 */
export function fetchSessionStats(sessionId: SessionId, timeoutMs?: number): Promise<unknown> {
  return request(sessionId, { op: "stats" }, timeoutMs);
}

/** 切换模型。 */
export function setSessionModel(
  sessionId: SessionId,
  provider: string,
  modelId: string,
): Promise<unknown> {
  return request(sessionId, { op: "setModel", provider, modelId });
}

/** 读取可用模型列表。 */
export async function fetchAvailableModels(sessionId: SessionId): Promise<unknown> {
  const diagnostics = getLiveInstance(sessionId)?.diagnostics;
  const data = await request(sessionId, { op: "models" });
  return diagnostics ? diagnostics.checkModelList(data) : data;
}

/** 原位重载资源，保持进程、会话文件及尚未落盘的历史。 */
export async function reloadSessionConfig(sessionId: SessionId): Promise<void> {
  const runtimeState = getRuntimeState(sessionId);
  if (runtimeState === "busy" || runtimeState === "starting") {
    throw new Error("会话正在运行，请等待空闲后重试");
  }
  getLiveInstance(sessionId)?.diagnostics?.beginReload();
  await request(sessionId, { op: "reload" }, 15_000);
}

/**
 * 结束指定会话的 pi 进程：先请求干净退出，超时兜底 kill。
 * 只影响该实例的 pending 与视图；历史 JSONL 保留。
 */
export function disposeSession(sessionId: SessionId): void {
  const inst = instances.get(sessionId);
  if (!inst) {
    registry.remove(sessionId);
    return;
  }
  const child = inst.child;
  if (inst.shuttingDown) return;
  if (child) publishSessionActivity({ sessionId, token: child, kind: "exit" });
  inst.child = null;
  inst.childAlive = false;
  inst.shuttingDown = true;
  syncRegistrySnapshot(inst);
  flushEventBatch(inst);
  clearQuestionTools(sessionId);
  closeSessionViews(sessionId);
  // 取消本实例尚未完成的认领与探测，保留用户有意留下的服务。
  procService.noteSessionDisposed(sessionId);
  for (const pending of inst.pendingRequests.values()) {
    pending.reject(new Error("pi 会话已结束"));
  }
  inst.pendingRequests.clear();
  inst.queuedImages.reset();
  // 未答的扩展对话框随会话一起结算（写回失败也无妨，渲染层必须收到撤窗通知）
  sessionUi().dropSession(sessionId);
  // 显式 dispose 也推 exit，渲染层桶状态与「进程已不在」对齐（B5）
  markRuntimeExit(sessionId);
  clearSessionCwd(sessionId);
  push(sessionId, { type: "exit", payload: 0 });
  if (!child) {
    registry.remove(sessionId);
    instances.delete(sessionId);
    return;
  }
  const disposed = stopAgentProcess(child).then(() => {
    disposalPromises.delete(sessionId);
    if (instances.get(sessionId)?.child === null) {
      registry.remove(sessionId);
      instances.delete(sessionId);
    }
  });
  disposalPromises.set(sessionId, disposed);
}

/** 应用退出：遍历全部实例 dispose，各 5s kill 兜底（will-quit）。 */
export function disposeAllSessions(): void {
  for (const id of [...instances.keys()]) {
    disposeSession(id);
  }
  closeSessionViews("all");
  registry.clear();
}
