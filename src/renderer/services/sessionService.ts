import type {
  HistoryMessageLocation,
  HistorySearchRequest,
  HistorySearchResult,
  SessionMessageTarget,
} from "../../shared/historySearch";
import type {
  PiChatMessage,
  PiImageContent,
  PiModelOption,
  PiModelState,
  PiQueuedMessages,
  PiSessionStats,
  PiSlashCommand,
  PromptDisposition,
  QueueIntent,
  RecoveredSession,
  SessionDisposeIdleResult,
  SessionId,
  SessionPushMessage,
  SessionRecoveryRequest,
  SessionRecoverySource,
  SessionRenameRequest,
  SessionStartRequest,
  SessionSummary,
  SessionTranscriptPayload,
  ThinkingLevelId,
} from "../../shared/ipc";
import type { TurnFileChanges } from "../../shared/turnFileChanges";
import { isModeTransitioning } from "../stores/modeTransitionBarrier";
import { unwrap } from "./ipc";
import { pideskApi } from "./pideskApi";
import { turnFileChangesService } from "./turnFileChangesService";

let pushListenersBound = false;
const pushListeners = new Set<(message: SessionPushMessage) => void>();

/**
 * 渲染层「当前」会话实例 id（Phase A 单桶兼容）。
 * Phase B 多桶后由 store 按 bucket 传入显式 sessionId。
 */
let currentSessionId: SessionId | null = null;
const promptEpochs = new Map<SessionId, number>();

function cancelPendingPrompt(sessionId: SessionId): void {
  promptEpochs.set(sessionId, (promptEpochs.get(sessionId) ?? 0) + 1);
  turnFileChangesService.coordinator.cancelPrepared(sessionId);
}

function requireCurrentId(): SessionId {
  if (!currentSessionId) throw new Error("会话未启动");
  return currentSessionId;
}

function ensureBound(): void {
  const api = pideskApi();
  if (pushListenersBound || !api) return;
  pushListenersBound = true;
  api.session.onOutput((message) => {
    turnFileChangesService.handle(message);
    for (const listener of pushListeners) listener(message);
  });
}

/**
 * Pi SDK 会话服务：渲染层自研 UI 的唯一数据源。
 * 请求-响应直通主进程；pi 事件经主进程白名单转发后在此分发。
 * 进程绑定型 API 一律带 SessionId（多实例路由）。
 */
export const sessionService = {
  /** 当前绑定的会话实例 id（由 sessionStore 在 setActive 时绑定）。 */
  getCurrentSessionId(): SessionId | null {
    return currentSessionId;
  },

  /** 将渲染层「当前」会话绑定到指定实例（多桶 active 切换时调用）。 */
  bindActiveSession(sessionId: SessionId | null): void {
    currentSessionId = sessionId;
  },

  /**
   * 启动 Pi SDK 进程。
   * 同 sessionFile 存活实例复用并返回既有 SessionId；否则新建。
   * 常驻到显式 dispose —— 切换 active 不会杀后台进程。
   * 不自动 bindActiveSession：由 store 在 setActive 时绑定。
   */
  async start(req: SessionStartRequest): Promise<SessionId> {
    const api = pideskApi();
    if (!api) return req.sessionId ?? `sess_local_${Date.now()}`;
    if (req.sessionId) turnFileChangesService.register(req.sessionId, req.cwd, req.sessionFile);
    const id = await unwrap(api.session.start(req));
    turnFileChangesService.register(id, req.cwd, req.sessionFile);
    return id;
  },

  /**
   * 提交用户输入；必须显式传 sessionId，避免与 setActive 竞态串会话。
   * `images` 为 pi ImageContent（base64 无 data: 前缀），随 prompt 进入模型上下文。
   * `streamingBehavior` 为运行中排队意图；返回 pi 的受理结果供发送方对账。
   */
  async prompt(
    text: string,
    sessionId?: SessionId,
    images?: PiImageContent[],
    streamingBehavior?: QueueIntent,
  ): Promise<PromptDisposition> {
    const api = pideskApi();
    if (!api) return "started";
    const id = sessionId ?? requireCurrentId();
    if (isModeTransitioning(id)) throw new Error("正在切换访问模式");
    const epoch = promptEpochs.get(id) ?? 0;
    await turnFileChangesService.prepare(id);
    if ((promptEpochs.get(id) ?? 0) !== epoch) throw new Error("已中断");
    if (isModeTransitioning(id)) {
      turnFileChangesService.coordinator.cancelPrepared(id);
      throw new Error("正在切换访问模式");
    }
    try {
      const disposition = await unwrap(
        api.session.prompt({
          sessionId: id,
          text,
          ...(images && images.length > 0 ? { images } : {}),
          ...(streamingBehavior ? { streamingBehavior } : {}),
        }),
      );
      if (disposition !== "started") turnFileChangesService.coordinator.cancelPrepared(id);
      return disposition;
    } catch (error) {
      turnFileChangesService.coordinator.cancelPrepared(id);
      throw error;
    }
  },

  /** 清空 pi 的插话 / 稍后队列并取回文本。 */
  async clearQueue(sessionId?: SessionId): Promise<PiQueuedMessages> {
    const api = pideskApi();
    if (!api) return { steering: [], followUp: [] };
    const id = sessionId ?? requireCurrentId();
    if (isModeTransitioning(id)) throw new Error("正在切换访问模式");
    return unwrap(api.session.clearQueue(id));
  },

  /** 手动压缩显式指定的存活会话；不启动或切换实例。 */
  async compact(sessionId: SessionId): Promise<void> {
    const api = pideskApi();
    if (!api) throw new Error("preload 未就绪");
    if (!sessionId) throw new Error("缺少 sessionId");
    if (isModeTransitioning(sessionId)) throw new Error("正在切换访问模式");
    await unwrap(api.session.compact(sessionId));
  },

  /** 中断指定会话；缺省当前实例。 */
  stop(sessionId?: SessionId): void {
    const api = pideskApi();
    const id = sessionId ?? currentSessionId;
    if (!api || !id) return;
    cancelPendingPrompt(id);
    api.session.stop(id).catch(() => {});
  },

  /** 结束指定会话的 pi 进程（历史 JSONL 保留）。 */
  dispose(sessionId?: SessionId): void {
    const api = pideskApi();
    const id = sessionId ?? currentSessionId;
    if (!api || !id) return;
    cancelPendingPrompt(id);
    if (id === currentSessionId) currentSessionId = null;
    api.session.dispose(id).catch(() => {});
  },

  /** 仅结束主进程确认空闲的 pi 实例；结果由 runtime/exit 推送对账。 */
  async disposeIdle(sessionId: SessionId): Promise<SessionDisposeIdleResult> {
    const api = pideskApi();
    if (!api) throw new Error("preload 未就绪");
    return unwrap(api.session.disposeIdle(sessionId));
  },

  list(cwd: string): Promise<SessionSummary[]> {
    const api = pideskApi();
    if (!api) return Promise.resolve([]);
    return unwrap(api.session.list(cwd)).catch(() => []);
  },

  /** 读取全部 pi 会话历史（含各会话工作目录，侧边栏按项目分组用）。 */
  listAll(): Promise<SessionSummary[]> {
    const api = pideskApi();
    if (!api) return Promise.resolve([]);
    return unwrap(api.session.listAll()).catch(() => []);
  },

  /** 冷打开时核对文件头的原目录，无需启动 pi。 */
  checkRecovery(file: string): Promise<SessionRecoverySource | null> {
    const api = pideskApi();
    return api ? unwrap(api.session.checkRecovery(file)) : Promise.resolve(null);
  },

  /** 用户确认的分支在主进程通过核验后才可用于导航。 */
  async recover(request: SessionRecoveryRequest): Promise<RecoveredSession> {
    const api = pideskApi();
    if (!api) throw new Error("preload 未就绪");
    const result = await unwrap(api.session.recover(request));
    turnFileChangesService.register(result.runtimeId, result.cwd, result.file);
    return result;
  },

  /** Search saved original user/assistant bodies; errors remain visible to callers. */
  searchHistory(request: HistorySearchRequest): Promise<HistorySearchResult> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    return unwrap(api.session.searchHistory(request));
  },

  /** Read a separate historical body window without changing the running transcript. */
  locateHistoryMessage(target: SessionMessageTarget): Promise<HistoryMessageLocation | null> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    return unwrap(api.session.locateHistoryMessage(target));
  },

  /** Cancel the active search when its dialog closes or its request is superseded. */
  cancelHistorySearch(): void {
    pideskApi()
      ?.session.cancelHistorySearch()
      .catch(() => {});
  },

  /** Cancel an obsolete historical lookup after navigation is dismissed. */
  cancelHistoryLocate(): void {
    pideskApi()
      ?.session.cancelHistoryLocate()
      .catch(() => {});
  },

  /** 读取当前会话消息（恢复历史会话时渲染）。 */
  async messages(sessionId?: SessionId): Promise<PiChatMessage[]> {
    const api = pideskApi();
    if (!api) return [];
    const id = sessionId ?? currentSessionId;
    if (!id) return [];
    return unwrap(api.session.messages(id)).catch(() => []);
  },

  /** 将新会话的统计缓存绑定到主进程已认领的历史文件。 */
  bindFileChanges(sessionId: SessionId, file: string): void {
    turnFileChangesService.bindFile(sessionId, file);
  },

  /** 读取已保存的派生统计；原始消息仍以 JSONL 为准。 */
  fileChangesHistory(file: string) {
    return turnFileChangesService.history(file);
  },

  /** 移除历史会话（会话 JSONL 移入系统回收站）。 */
  async remove(file: string): Promise<void> {
    const api = pideskApi();
    if (!api) return;
    await unwrap(api.session.remove(file));
  },

  /** 重命名会话（写入 pi session_info；空名清除，返回归一化后的名字）。 */
  async rename(req: SessionRenameRequest): Promise<string | null> {
    const api = pideskApi();
    if (!api) throw new Error("preload 未就绪");
    const result = await unwrap(api.session.rename(req));
    return result.name;
  },

  /** 读取会话 JSONL 转为消息数组（磁盘优先展示，不依赖 pi 进程）。 */
  async readTranscript(
    file: string,
  ): Promise<SessionTranscriptPayload & { fileChanges: TurnFileChanges[] }> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    const [transcript, fileChanges] = await Promise.all([
      unwrap(api.session.readTranscript(file)),
      turnFileChangesService.history(file),
    ]);
    return { ...transcript, fileChanges };
  },

  /** 导出会话记录为 Markdown 文件（系统保存对话框；取消返回 null）。 */
  exportMarkdown(file: string, title?: string): Promise<{ path: string } | null> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    return unwrap(api.session.exportMarkdown({ file, title }));
  },

  /** 导出会话记录为 HTML 文件（pi 原生导出；系统保存对话框；取消返回 null）。 */
  exportHtml(file: string, title?: string): Promise<{ path: string } | null> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    return unwrap(api.session.exportHtml({ file, title }));
  },

  /** 读取 pi 可用斜杠命令（目标会话未启动时返回空列表）。 */
  getCommands(sessionId?: SessionId): Promise<PiSlashCommand[]> {
    const api = pideskApi();
    const id = sessionId ?? currentSessionId;
    if (!api || !id) return Promise.resolve([]);
    return unwrap(api.session.getCommands(id)).catch(() => []);
  },

  /** 冷菜单只读取可静态发现的部分命令；不会启动会话。 */
  getStaticCommands(cwd: string | null): Promise<PiSlashCommand[]> {
    const api = pideskApi();
    if (!api) return Promise.resolve([]);
    return unwrap(api.session.getStaticCommands(cwd)).catch(() => []);
  },

  /** 设置思考档位；目标会话未启动时抛错。 */
  setThinkingLevel(level: ThinkingLevelId, sessionId?: SessionId): Promise<void> {
    const api = pideskApi();
    const id = sessionId ?? currentSessionId;
    if (!api || !id) return Promise.reject(new Error("会话未启动"));
    return unwrap(api.session.setThinkingLevel({ sessionId: id, level })).then(() => undefined);
  },

  /** 读取目标会话的模型与思考档位（未启动时回退 pi 配置）。 */
  getModelState(sessionId?: SessionId): Promise<PiModelState | null> {
    const api = pideskApi();
    const id = sessionId ?? currentSessionId;
    if (!api || !id) return Promise.resolve(null);
    return unwrap(api.session.getModelState(id)).catch(() => null);
  },

  /** 切换模型；无存活会话实例时仅落盘 pi 默认模型（新会话生效），并广播其它存活实例。 */
  setModel(provider: string, modelId: string, sessionId?: SessionId): Promise<PiModelOption> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    const id = sessionId ?? currentSessionId;
    return unwrap(api.session.setModel({ sessionId: id ?? undefined, provider, modelId }));
  },

  /** 读取可用模型列表（force 时短连；否则钉死目标 sessionId）。 */
  getModels(options?: { force?: boolean; sessionId?: SessionId }): Promise<PiModelOption[]> {
    const api = pideskApi();
    if (!api) return Promise.resolve([]);
    return unwrap(
      api.session.getModels({
        force: options?.force,
        sessionId: options?.sessionId ?? currentSessionId ?? undefined,
      }),
    );
  },

  /** 仅写入 pi settings 默认模型。 */
  setDefaultModel(provider: string, modelId: string): Promise<void> {
    const api = pideskApi();
    if (!api) return Promise.resolve();
    return unwrap(api.session.setDefaultModel({ provider, modelId })).then(() => undefined);
  },

  /** 读取会话用量统计（累计值与上下文，目标未启动返回 null）。 */
  getStats(sessionId?: SessionId): Promise<PiSessionStats | null> {
    const api = pideskApi();
    const id = sessionId ?? currentSessionId;
    if (!api || !id) return Promise.resolve(null);
    return unwrap(api.session.getStats(id)).catch(() => null);
  },

  /** 订阅会话推送（event / exit / error；状态机与消息组装在 store）。 */
  subscribe(callback: (message: SessionPushMessage) => void): () => void {
    ensureBound();
    pushListeners.add(callback);
    return () => pushListeners.delete(callback);
  },
};
