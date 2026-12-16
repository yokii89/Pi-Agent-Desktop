import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { RUNTIME_READY_TIMEOUT_MS } from "../../shared/contribution";
import { t } from "../../shared/i18n";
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
import { PiDiagnostics } from "./piDiagnostics";
import { resolvePiCommand } from "./piLauncher";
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
import { clearSessionCwd, noteSessionCwd } from "./sessionCwdRegistry";
import { publishSessionEvent, publishSessionUiEvent } from "./sessionEvents";
import {
  normalizeMaxParallelSessions,
  type SessionInstanceSnapshot,
  SessionRegistry,
} from "./sessionRegistry";

/** 转发给渲染层的 pi 事件白名单：其余事件渲染层暂不需要。 */
const FORWARD_EVENT_TYPES = new Set<string>([
  "agent_start",
  "agent_end",
  "agent_settled",
  /** 插话 / 稍后队列全量快照（排队气泡与交付对账的数据源）。 */
  "queue_update",
  /** 档位变化（本应用设置 / 扩展设置 / 切模型被 clamp）；芯片据此对账。 */
  "thinking_level_changed",
  "message_start",
  "message_update",
  "message_end",
  /** 会话名变化（/name、扩展或 PiDesk rename）；渲染层据此更新侧栏标题。 */
  "session_info_changed",
  "tool_execution_start",
  "tool_execution_update",
  "tool_execution_end",
  "auto_retry_start",
  "auto_retry_end",
  "compaction_start",
  "compaction_end",
]);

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
  child: ChildProcessWithoutNullStreams | null;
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
 * 扩展 UI 子协议的传输：推给渲染层 + 写回该会话 pi 的 stdin。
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
  writeLine(sessionId, record) {
    const child = instances.get(sessionId)?.child;
    if (!child) return false;
    try {
      child.stdin.write(`${JSON.stringify(record)}\n`);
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

/** 指定 sessionId 是否有存活 pi RPC 进程。 */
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

function bindInstanceIO(inst: SessionInstance, child: ChildProcessWithoutNullStreams): void {
  const generation = inst.generation;
  /** 过期子进程（restart/dispose 后）的数据不得再写入当前实例。 */
  const stale = (): boolean => inst.generation !== generation || inst.child !== child;

  // stdin 按请求写入；stdout 用 StringDecoder + 手动 LF 分割，
  // 不能用 readline：它还会按 U+2028/U+2029 分行，而合法 JSON 字符串里允许这些码点
  const decoder = new StringDecoder("utf8");
  let lineBuffer = "";
  child.stdout.on("data", (chunk: Buffer) => {
    if (stale()) return;
    lineBuffer += decoder.write(chunk);
    let newlineAt = lineBuffer.indexOf("\n");
    while (newlineAt !== -1) {
      handleProtocolLine(inst, lineBuffer.slice(0, newlineAt).replace(/\r$/, ""));
      lineBuffer = lineBuffer.slice(newlineAt + 1);
      newlineAt = lineBuffer.indexOf("\n");
    }
  });
  child.stdout.on("end", () => {
    if (stale()) return;
    handleProtocolLine(inst, lineBuffer.replace(/\r$/, ""));
  });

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
  child.stderr.on("data", (chunk: Buffer) => {
    if (!stale()) diagnostics.write(chunk);
  });
  child.stderr.on("end", () => {
    if (!stale()) diagnostics.end();
  });

  // exit 可能早于最后一块 stderr，启动失败也可能只收到 error + close。
  child.once("close", (code) => {
    if (stale()) return;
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
  child.stdin.on("error", (error) => {
    if (!stale()) push(inst.id, { type: "error", payload: error.message });
  });
  child.on("error", (error) => {
    if (stale()) return;
    push(inst.id, { type: "error", payload: `pi 进程异常：${error.message}` });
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
  const { file, args } = resolvePiCommand(getSettings().piExecutablePath);
  args.push("--mode", "rpc");
  if (fork) {
    args.push("--fork", fork.sourceFile, "--session-id", fork.newId);
  } else if (sessionFile) {
    args.push("--session", sessionFile);
  }

  // View Host 失败不阻塞会话：扩展 SDK 探测不到 env 时回落 TUI/对话框
  let viewEnv: Awaited<ReturnType<typeof ensureViewHost>> | null = null;
  try {
    viewEnv = await ensureViewHost();
  } catch {
    viewEnv = null;
  }

  const env: NodeJS.ProcessEnv = { ...process.env };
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
    const { getCatalogSnapshot } = await import("../extension/contributionCatalog");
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
  inst.generation += 1;
  inst.childAlive = true;
  instances.set(sessionId, inst);
  syncRegistrySnapshot(inst);

  const child = spawn(file, args, { cwd, env, windowsHide: true });
  inst.child = child;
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
 * 把 settings 的 defaultProvider/defaultModel 写入目标会话（RPC set_model）。
 * target 为 "all" 时广播到所有存活实例。
 * 返回是否至少有一个目标成功对齐；失败按退避重试，覆盖冷启动模型表未就绪、
 * 以及 `--session` 恢复把旧 model_change 写回这两种竞态。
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
 * 启动 pi RPC 会话（多实例并行，docs/多会话并行架构方案）。
 * - 同 sessionFile 存活实例：返回既有 SessionId，不 spawn 第二个（决策 #4）
 * - 同 sessionId 再 start：先 dispose 该实例再 spawn（generation++）
 * - 超过 maxParallelSessions：失败，不自动杀最旧
 * stdout 为严格 JSONL（仅 LF 分隔）。
 */
const startsById = new Map<SessionId, Promise<SessionId>>();
const disposalPromises = new Map<SessionId, Promise<void>>();

/** 预热回收后等待实际退出再使用名额，不提前释放同 file 写入锁。 */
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

function sessionFileKey(file: string): string {
  const resolved = path.resolve(file);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isSessionFileReservedForRecovery(file: string): boolean {
  return reservedRecoveryFiles.has(sessionFileKey(file));
}

function isSessionFileLive(file: string): boolean {
  const key = sessionFileKey(file);
  return registry.listIds().some((id) => {
    const registered = registry.get(id)?.sessionFile;
    return !!registered && sessionFileKey(registered) === key;
  });
}

/** 准备原会话分支期间，普通历史启动不得抢先打开同一来源。 */
export function sessionFileInUse(file: string): boolean {
  return isSessionFileReservedForRecovery(file) || isSessionFileLive(file);
}

/** 单独预留运行时名额。核验 get_state 之前不能用来源或未确认的路径认领索引。 */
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
    const state = await request(runtimeId, "get_state", {}, RUNTIME_READY_TIMEOUT_MS);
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

/** 处理一行 pi 协议输出：事件（白名单转发）或请求响应（按 id 关联）。 */
function handleProtocolLine(inst: SessionInstance, line: string): void {
  if (!line.trim()) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return;
  }
  if (typeof parsed !== "object" || parsed === null) return;
  const record = parsed as { type?: unknown; id?: unknown };

  if (record.type === "response") {
    const id = typeof record.id === "number" ? record.id : -1;
    const pending = inst.pendingRequests.get(id);
    if (!pending) return;
    inst.pendingRequests.delete(id);
    const body = parsed as { success?: unknown; data?: unknown; error?: unknown };
    if (body.success === true) {
      pending.resolve(body.data);
    } else {
      pending.reject(new Error(typeof body.error === "string" ? body.error : "pi 请求失败"));
    }
    return;
  }

  // 扩展 UI 子协议：对话框方法必须应答，否则 pi 侧工具永久挂起（docs/design/122 §3）。
  // 放在白名单判定之前：它不是会话事件，不该被当成未知事件丢弃。
  if (record.type === "extension_ui_request") {
    sessionUi().handleRecord(inst.id, parsed);
    return;
  }

  if (record.type === "extension_error") {
    inst.diagnostics?.extensionError(parsed as Record<string, unknown>);
    return;
  }

  if (typeof record.type === "string" && FORWARD_EVENT_TYPES.has(record.type)) {
    const agentEvent = parsed as PiAgentEvent;
    observeQuestionTool(inst.id, agentEvent);
    const outputEvent =
      agentEvent.type === "queue_update"
        ? { type: "queue_update" as const, ...inst.queuedImages.update(agentEvent) }
        : agentEvent;
    // 工具/队列/压缩等扩展活动也算工作，不能仅依赖 agent_start 的到达顺序。
    deferRuntimeIdleReclaim(inst.id);
    if (agentEvent.type === "agent_start") {
      markRuntimeActivity(inst.id, "busy");
    } else if (agentEvent.type === "agent_settled") {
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
      procService.noteBashEnd(inst.id, agentEvent.toolCallId);
    }
    pushAgentEvent(inst, outputEvent);
  }
}

/** 向指定会话发送 RPC 请求并等待响应。 */
function request(
  sessionId: SessionId,
  command: string,
  fields: Record<string, unknown> = {},
  timeoutMs?: number,
): Promise<unknown> {
  const inst = getLiveInstance(sessionId);
  if (!inst?.child) {
    return Promise.reject(new Error("pi 会话未启动"));
  }
  if (command === "prompt" && inst.manualCompactionPending) {
    return Promise.reject(new Error("会话正在压缩，请等待完成后重试"));
  }
  // 读状态的后台轮询不续命；用户操作在写出前和应答后都记账，覆盖长耗时扩展命令。
  const userAction = !command.startsWith("get_") || command === "get_messages";
  if (userAction) markRuntimeUsedByUser(sessionId);
  const id = ++inst.nextRequestId;
  return new Promise<unknown>((resolve, reject) => {
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            inst.pendingRequests.delete(id);
            reject(new Error(`${command} 请求超时`));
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
      inst.child?.stdin.write(`${JSON.stringify({ type: command, ...fields, id })}\n`);
    } catch (error) {
      clearTimeout(timer);
      inst.pendingRequests.delete(id);
      reject(error instanceof Error ? error : new Error("写入 pi stdin 失败"));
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
      value.isRetrying === true
    ) {
      throw new Error("会话正在运行，请等待空闲后重试");
    }
    // 模型摘要可能耗时数分钟；仅转发 pi 原生事件，不合成 transcript 通知。
    await request(sessionId, "compact", {}, 10 * 60_000);
  } finally {
    inst.manualCompactionPending = false;
  }
}

export interface PromptSessionOptions {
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
  // 老 pi 的 prompt 响应没有 disposition：能成功只可能是非流式受理
  return value === "queued" || value === "handled" ? value : "started";
}

/**
 * 提交用户输入（RPC prompt；"/" 技能与模板由 pi 自动展开）。
 * `images` 对齐 rpc.md 的 `ImageContent[]`，随 prompt 一并进入 user content。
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
  } = { message: text };
  if (options?.images && options.images.length > 0) fields.images = options.images;
  if (options?.streamingBehavior) fields.streamingBehavior = options.streamingBehavior;
  const shadow = getLiveInstance(sessionId)?.queuedImages;
  const pending = shadow?.beginPrompt(
    text,
    options?.streamingBehavior ?? "followUp",
    fields.images,
  );
  return request(sessionId, "prompt", fields, options?.timeoutMs).then(
    (data) => {
      const disposition = parseDisposition(data);
      if (pending) shadow?.finishPrompt(pending, disposition);
      return disposition;
    },
    (error: unknown) => {
      if (pending) shadow?.finishPrompt(pending);
      throw error;
    },
  );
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
    const data = await request(sessionId, "clear_queue", {}, 5000);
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

/** 中断当前执行（RPC abort；pi 会在空闲后应答）。 */
export function abortSession(sessionId: SessionId): Promise<void> {
  clearQuestionTools(sessionId);
  sessionUi().dropSession(sessionId);
  return request(sessionId, "abort").then(() => undefined);
}

/** Existing desktop UI fire-and-forget wrapper. */
export function interruptSession(sessionId: SessionId): void {
  void abortSession(sessionId).catch(() => {});
}

/**
 * 渲染层作答扩展对话框（写回 `extension_ui_response`）。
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

/** 在途 RPC（包括非 agent 命令）必须得到应答，自动回收不得将其打断。 */
export function hasPendingSessionRequests(sessionId: SessionId): boolean {
  return (getLiveInstance(sessionId)?.pendingRequests.size ?? 0) > 0;
}

/**
 * 导出目标会话为 HTML（RPC `export_html`）：读的是 pi 内存中的会话状态，
 * 比 CLI 的独立导出多出系统提示词与工具定义；仅对存活实例可用。
 */
export function exportHtml(sessionId: SessionId, outputPath: string): Promise<void> {
  markRuntimeUsedByUser(sessionId);
  return request(sessionId, "export_html", { outputPath }).then(() => undefined);
}

/** 读取当前会话消息（RPC get_messages，恢复历史会话用）。 */
export async function fetchSessionMessages(sessionId: SessionId): Promise<unknown[]> {
  const data = await request(sessionId, "get_messages");
  // pi 实际返回 { messages: [...] } 包装对象；兼容裸数组以防协议回退
  if (Array.isArray(data)) return data;
  if (
    data &&
    typeof data === "object" &&
    Array.isArray((data as { messages?: unknown }).messages)
  ) {
    return (data as { messages: unknown[] }).messages;
  }
  return [];
}

/** 读取 pi 可用斜杠命令（RPC get_commands）。 */
export function fetchSlashCommands(sessionId: SessionId): Promise<unknown> {
  return request(sessionId, "get_commands");
}

/** 设置思考档位（RPC set_thinking_level；pi 会按当前模型能力 clamp）。 */
export function setThinkingLevel(sessionId: SessionId, level: string): Promise<void> {
  return request(sessionId, "set_thinking_level", { level }).then(() => undefined);
}

/**
 * 读取当前模型支持的思考档位（RPC get_available_thinking_levels）。
 * pi < 0.81 不认该命令会回 error；5 秒超时兜住不答的旧实现，调用方按「未知」回退。
 */
export function fetchAvailableThinkingLevels(sessionId: SessionId): Promise<unknown> {
  return request(sessionId, "get_available_thinking_levels", {}, 5000);
}

/** 设置会话名（RPC set_session_name；非空名字由 pi 追加 session_info）。 */
export function setSessionName(sessionId: SessionId, name: string): Promise<void> {
  return request(sessionId, "set_session_name", { name }).then(() => undefined);
}

/** 存活实例对应的会话文件；未启动或尚未落盘为 null。 */
export function getLiveSessionFile(sessionId: SessionId): string | null {
  return getLiveInstance(sessionId)?.sessionFile ?? null;
}

/** 会话文件当前是否有本应用存活的 pi 实例。 */
export function liveSessionIdForFile(file: string): SessionId | null {
  const direct = registry.sessionIdForFile(file);
  if (direct && hasSession(direct)) return direct;
  // 路径大小写 / 分隔符差异时按 resolve 后比较兜底
  const target = path.resolve(file);
  for (const id of listLiveSessions()) {
    const inst = instances.get(id);
    if (inst?.sessionFile && path.resolve(inst.sessionFile) === target) return id;
  }
  return null;
}

/** 读取会话状态（模型 / 思考档位等）。 */
export async function fetchSessionState(
  sessionId: SessionId,
  timeoutMs?: number,
): Promise<unknown> {
  const state = await request(sessionId, "get_state", {}, timeoutMs);
  const file =
    state && typeof state === "object"
      ? (state as { sessionFile?: unknown }).sessionFile
      : undefined;
  if (typeof file === "string" && file) {
    const inst = instances.get(sessionId);
    if (inst) {
      inst.sessionFile = file;
      registry.patch(sessionId, { sessionFile: file });
      noteRuntimeSessionFile(sessionId, file);
    }
  }
  return state;
}

/** 读取会话用量统计（RPC get_session_stats，含 contextUsage）。 */
export function fetchSessionStats(sessionId: SessionId, timeoutMs?: number): Promise<unknown> {
  return request(sessionId, "get_session_stats", {}, timeoutMs);
}

/** 切换模型（RPC set_model）。 */
export function setSessionModel(
  sessionId: SessionId,
  provider: string,
  modelId: string,
): Promise<unknown> {
  return request(sessionId, "set_model", { provider, modelId });
}

/** 读取可用模型列表（RPC get_available_models）。 */
export async function fetchAvailableModels(sessionId: SessionId): Promise<unknown> {
  const diagnostics = getLiveInstance(sessionId)?.diagnostics;
  const data = await request(sessionId, "get_available_models");
  return diagnostics ? diagnostics.checkModelList(data) : data;
}

/**
 * 重载会话配置（docs/design/39）：RPC switch_session 切回当前会话文件，
 * 触发 session_shutdown → session_start，MCP 扩展在 session_start 重读 mcp.json；
 * 对话历史保留。尚未落盘的空会话改发 new_session（同样触发 session_start 且无内容可丢）。
 * 忙碌中拒绝（switch 与运行中的 agent 竞争），由 UI 引导稍后重试。
 */
export async function reloadSessionConfig(sessionId: SessionId): Promise<{ switched: boolean }> {
  const runtimeState = getRuntimeState(sessionId);
  if (runtimeState === "busy" || runtimeState === "starting") {
    throw new Error("会话正在运行，请等待空闲后重试");
  }
  const state = await fetchSessionState(sessionId, 10_000);
  const file =
    state && typeof state === "object"
      ? (state as { sessionFile?: unknown }).sessionFile
      : undefined;
  getLiveInstance(sessionId)?.diagnostics?.beginReload();
  // 两条路径都会触发 session_before_switch，RPC success 仍可能携带 cancelled。
  const data =
    typeof file === "string" && file
      ? await request(sessionId, "switch_session", { sessionPath: file }, 15_000)
      : await request(sessionId, "new_session", {}, 15_000);
  const cancelled =
    data && typeof data === "object" && (data as { cancelled?: unknown }).cancelled === true;
  if (cancelled) {
    throw new Error(t("session.diagnostic.reloadCancelled"));
  }
  return { switched: true };
}

/**
 * 结束指定会话的 pi 进程：先关 stdin（pi 约定为干净退出），超时兜底 kill。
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
  inst.child = null;
  inst.childAlive = false;
  inst.shuttingDown = true;
  syncRegistrySnapshot(inst);
  flushEventBatch(inst);
  clearQuestionTools(sessionId);
  closeSessionViews(sessionId);
  // 后台进程登记保留（有意留下的服务）；只取消未决 bash 快照窗口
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
  const disposed = new Promise<void>((resolve) => child.once("close", () => resolve()));
  disposalPromises.set(sessionId, disposed);
  void disposed.finally(() => disposalPromises.delete(sessionId));
  try {
    child.stdin.end();
  } catch {
    // 进程已退出时忽略
  }
  // pi 收到 stdin EOF 后会先跑完收尾（MCP token 刷新落盘、扩展 dispose）再退，
  // 且关停一旦开始不再被 EOF / 单次信号打断（pi 1.5.1，#11599）。窗口给到 5s，
  // 否则强杀会把已换出的 refresh token 丢掉，下次启动就是 invalid_grant（#11692）。
  const killTimer = setTimeout(() => {
    try {
      child.kill();
    } catch {
      // 已退出时忽略
    }
  }, 5000);
  child.once("exit", () => {
    clearTimeout(killTimer);
    if (instances.get(sessionId)?.child === null) {
      registry.remove(sessionId);
      instances.delete(sessionId);
    }
  });
}

/** 应用退出：遍历全部实例 dispose，各 5s kill 兜底（will-quit）。 */
export function disposeAllSessions(): void {
  for (const id of [...instances.keys()]) {
    disposeSession(id);
  }
  closeSessionViews("all");
  registry.clear();
}
