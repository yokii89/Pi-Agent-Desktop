import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { AppIconId } from "../shared/appIcon";
import type { BashJobRequest, BashJobRuntime } from "../shared/bashWorkspace";
import {
  COMPUTER_IPC,
  type ComputerApi,
  type ComputerTaskSnapshot,
} from "../shared/computer/tasks";
import {
  CONTINUOUS_VOICE_IPC,
  type ContinuousVoiceApi,
  type ContinuousVoiceSnapshot,
} from "../shared/continuousVoice";
import type {
  ActivateContributionRequest,
  ActivateContributionResult,
  ContributionCatalogSnapshot,
  ExtensionWorkerStatus,
  LiveSessionSnapshot,
  RuntimeViewingRequest,
  SessionRuntimeSnapshot,
  WorkerAcquireResult,
} from "../shared/contribution";
import { CATALOG_IPC, RUNTIME_IPC, WORKER_IPC } from "../shared/contribution";
import { DICTATION_IPC, type DictationApi, type DictationUpdate } from "../shared/dictation";
import type {
  GitHubAuthState,
  GitHubDeviceStart,
  GitHubDeviceStatus,
  GitHubSyncPreview,
  GitHubSyncResult,
} from "../shared/github";
import { GITHUB_IPC } from "../shared/github";
import type {
  HistoryMessageLocation,
  HistorySearchRequest,
  HistorySearchResult,
  SessionMessageTarget,
} from "../shared/historySearch";
import type {
  ApplyAppIconResult,
  BrowserBoundsRequest,
  BrowserCloseInstanceRequest,
  BrowserNavigateRequest,
  BrowserOpenLocalFileRequest,
  BrowserOverlaySuppressedRequest,
  BrowserPageMetadata,
  BrowserPagesSnapshot,
  BrowserPickModeRequest,
  BrowserPushMessage,
  BrowserReloadForReviewRequest,
  BrowserSaveScreenshotRequest,
  BrowserScreenshotResult,
  BrowserSetActiveInstanceRequest,
  BrowserViewportRequest,
  BrowserZoomRequest,
  ClipboardWriteImageRequest,
  ExtensionPushMessage,
  FsListResult,
  FsPreviewResult,
  FsReadResult,
  FsSaveImageRequest,
  FsSaveImageResult,
  FsSaveTextRequest,
  FsSaveTextResult,
  FsSearchHit,
  FsWatchPushMessage,
  GitBranchesResult,
  GitCheckoutRequest,
  GitCommitRequest,
  GitCommitResult,
  GitCompareSnapshotRequest,
  GitCompareSnapshotResult,
  GitDiffRequest,
  GitDiscardRequest,
  GitDiscardResult,
  GitFileDiff,
  GitLogRequest,
  GitLogResponse,
  GitPushPlan,
  GitPushRequest,
  GitPushResult,
  GitRollbackRequest,
  GitRollbackResult,
  GitSnapshotResult,
  GitStageRequest,
  GitStatusResult,
  GitWriteResult,
  InspectorBoxModel,
  InspectorDomTree,
  InspectorFloatHandoff,
  InspectorFloatStateMessage,
  InspectorNodeRequest,
  InspectorStyleData,
  IpcResult,
  ManagedProcess,
  McpConfigSnapshot,
  McpMarketSearchRequest,
  McpMarketSearchResult,
  McpProbeRequest,
  McpProbeResult,
  McpReloadResult,
  McpSaveServerRequest,
  McpSessionCommandRequest,
  PiApiKeyProviderOption,
  PiAuthSnapshot,
  PiCacheChange,
  PiCacheSettings,
  PiChatMessage,
  PiCredentialModelsRequest,
  PideskSettings,
  PiInfo,
  PiLocalResourceSetEnabledRequest,
  PiModelOption,
  PiModelOverrideSetRequest,
  PiModelOverrideSetResult,
  PiModelOverridesSnapshot,
  PiModelState,
  PiPackageInstallRequest,
  PiPackageRemoveRequest,
  PiPackageSetEnabledRequest,
  PiPackageSetResourceEnabledRequest,
  PiPackagesSnapshot,
  PiQueuedMessages,
  PiSessionStats,
  PiShellProbe,
  PiSlashCommand,
  ProcDetail,
  ProcDetailRequest,
  ProcOutputPushMessage,
  ProcOutputStartResult,
  ProcPushMessage,
  ProcStopAllResult,
  ProcStopResult,
  PromptDisposition,
  RecoveredSession,
  SessionDisposeIdleResult,
  SessionExportRequest,
  SessionGetModelsRequest,
  SessionId,
  SessionPromptRequest,
  SessionPushMessage,
  SessionRecoveryRequest,
  SessionRecoverySource,
  SessionRenameRequest,
  SessionRenameResult,
  SessionSetModelRequest,
  SessionSetThinkingLevelRequest,
  SessionStartRequest,
  SessionSummary,
  SessionTranscriptPayload,
  SessionUiPush,
  SessionUiRespondRequest,
  SessionUiRespondResult,
  StylePatchClearRequest,
  StylePatchExportRequest,
  StylePatchExportResult,
  StylePatchRequest,
  StylePatchResult,
  TerminalCreateRequest,
  TerminalCreateResult,
  TerminalPushMessage,
} from "../shared/ipc";
import {
  APP_ICON_IPC,
  AUTH_IPC,
  BROWSER_IPC,
  CLIPBOARD_IPC,
  EXTENSION_IPC,
  FAVICON_IPC,
  FS_IPC,
  GIT_IPC,
  INSPECTOR_FLOAT_IPC,
  MCP_IPC,
  MODEL_OVERRIDES_IPC,
  PI_IPC,
  PROC_IPC,
  PROJECT_IPC,
  SESSION_IPC,
  SESSION_UI_IPC,
  SETTINGS_IPC,
  TERMINAL_IPC,
  THEME_IPC,
  WALLPAPER_IPC,
  WINDOW_IPC,
} from "../shared/ipc";
import { NATIVE_SERVICE_IPC, type TelegramRequest } from "../shared/nativeServices";
import type {
  NotificationPushMessage,
  SystemToastActivated,
  SystemToastRequest,
} from "../shared/notification";
import { NOTIFICATION_IPC } from "../shared/notification";
import { REMOTE_IPC, type RemoteApi } from "../shared/remoteDesktop";
import type {
  RunNowOutcome,
  ScheduledTask,
  SchedulerSnapshot,
  SchedulerTaskInput,
} from "../shared/scheduler";
import { SCHEDULER_IPC } from "../shared/scheduler";
import type { UpdateStatus } from "../shared/update";
import { UPDATE_IPC } from "../shared/update";
import type { UsageQuery, UsageReport } from "../shared/usage";
import { USAGE_IPC } from "../shared/usage";
import type { ExtensionViewPush, ViewEvent } from "../shared/view";
import { VIEW_IPC } from "../shared/view";
import {
  type DesktopVoiceSnapshot,
  VOICE_IPC,
  type VoiceApi,
  type VoiceSnapshot,
} from "../shared/voice";
import type { WindowCloseDecision, WindowCloseRequest } from "../shared/windowClose";

/**
 * 预加载白名单 API，命名空间 window.pidesk。
 * 渲染层可用接口必须在此定义并同步到 src/renderer/global.d.ts。
 */

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: unknown, payload: T): void => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld("pidesk", {
  remote: {
    snapshot: () => ipcRenderer.invoke(REMOTE_IPC.snapshot),
    enroll: (request) => ipcRenderer.invoke(REMOTE_IPC.enroll, request),
    account: (request) => ipcRenderer.invoke(REMOTE_IPC.account, request),
    cancelLogin: () => ipcRenderer.invoke(REMOTE_IPC.cancelLogin),
    resetEnrollment: (localOnly) => ipcRenderer.invoke(REMOTE_IPC.resetEnrollment, { localOnly }),
    desktops: (relayOrigin) => ipcRenderer.invoke(REMOTE_IPC.desktops, { relayOrigin }),
    removeDesktop: (relayOrigin, desktopId) =>
      ipcRenderer.invoke(REMOTE_IPC.removeDesktop, { relayOrigin, desktopId }),
    logout: () => ipcRenderer.invoke(REMOTE_IPC.logout),
    connect: () => ipcRenderer.invoke(REMOTE_IPC.connect),
    disconnect: () => ipcRenderer.invoke(REMOTE_IPC.disconnect),
    invite: () => ipcRenderer.invoke(REMOTE_IPC.invite),
    approve: (claimId) => ipcRenderer.invoke(REMOTE_IPC.approve, { claimId }),
    reject: () => ipcRenderer.invoke(REMOTE_IPC.reject),
    revoke: () => ipcRenderer.invoke(REMOTE_IPC.revoke),
  } satisfies RemoteApi,
  window: {
    /** 最小化窗口。 */
    minimize: (): Promise<IpcResult<null>> => ipcRenderer.invoke(WINDOW_IPC.minimize),
    /** 切换最大化/还原，返回切换后的最大化状态。 */
    toggleMaximize: (): Promise<IpcResult<boolean>> =>
      ipcRenderer.invoke(WINDOW_IPC.toggleMaximize),
    /** 关闭窗口。 */
    close: (): Promise<IpcResult<null>> => ipcRenderer.invoke(WINDOW_IPC.close),
    /** 订阅关窗询问与撤销；挂载弹窗后回 ready，用户作答没有超时。 */
    onCloseRequest: (callback: (request: WindowCloseRequest) => void): (() => void) =>
      subscribe<WindowCloseRequest>(WINDOW_IPC.closeRequest, callback),
    onCloseSettled: (callback: (id: number) => void): (() => void) =>
      subscribe<number>(WINDOW_IPC.closeSettled, callback),
    closeReady: (id: number): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(WINDOW_IPC.closeReady, id),
    closeDecision: (decision: WindowCloseDecision): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(WINDOW_IPC.closeDecision, decision),
    /** 查询当前是否最大化。 */
    isMaximized: (): Promise<IpcResult<boolean>> => ipcRenderer.invoke(WINDOW_IPC.getState),
    /** 订阅最大化状态变化（含双击拖拽区等系统触发的场景）。 */
    onWindowStateChange: (callback: (isMaximized: boolean) => void): (() => void) =>
      subscribe<boolean>(WINDOW_IPC.stateChanged, callback),
    /** 用系统默认浏览器打开 http(s) 外链。 */
    openExternal: (url: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(WINDOW_IPC.openExternal, { url }),
  },

  clipboard: {
    /** 向主窗口当前聚焦的编辑器派发原生 paste 事件，保留文字、图片和本地文件。 */
    paste: (): Promise<IpcResult<null>> => ipcRenderer.invoke(CLIPBOARD_IPC.paste),
    /** 把 PNG dataURL 写入系统剪贴板（表格「复制为图片」）。 */
    writeImage: (dataUrl: string): Promise<IpcResult<null>> => {
      const request: ClipboardWriteImageRequest = { dataUrl };
      return ipcRenderer.invoke(CLIPBOARD_IPC.writeImage, request);
    },
  },

  inspectorFloat: {
    /** 打开检查器浮窗（可选携带 handoff 草稿）。 */
    open: (handoff?: InspectorFloatHandoff | null): Promise<IpcResult<boolean>> =>
      ipcRenderer.invoke(INSPECTOR_FLOAT_IPC.open, { handoff: handoff ?? null }),
    /** 停靠回主窗（可选交回 handoff）。 */
    dock: (handoff?: InspectorFloatHandoff | null): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(INSPECTOR_FLOAT_IPC.dock, { handoff: handoff ?? null }),
    /** 聚焦已打开的浮窗。 */
    focus: (): Promise<IpcResult<boolean>> => ipcRenderer.invoke(INSPECTOR_FLOAT_IPC.focus),
    /** 浮窗就绪后取走 handoff。 */
    takeHandoff: (): Promise<IpcResult<InspectorFloatHandoff | null>> =>
      ipcRenderer.invoke(INSPECTOR_FLOAT_IPC.takeHandoff),
    /** 浮窗主动交回 handoff（关闭/停靠前）。 */
    returnHandoff: (handoff: InspectorFloatHandoff | null): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(INSPECTOR_FLOAT_IPC.returnHandoff, { handoff }),
    /** 订阅「请立刻交回 handoff」（点窗口 X）。 */
    onRequestReturn: (callback: () => void): (() => void) =>
      subscribe<void>(INSPECTOR_FLOAT_IPC.requestReturn, () => callback()),
    /** 订阅「请停靠回主窗」。 */
    onRequestDock: (callback: () => void): (() => void) =>
      subscribe<void>(INSPECTOR_FLOAT_IPC.requestDock, () => callback()),
    /** 请求浮窗自行停靠（主窗占位条）。 */
    requestDock: (): Promise<IpcResult<boolean>> =>
      ipcRenderer.invoke(INSPECTOR_FLOAT_IPC.dock, { handoff: null, fromHost: true }),
    /** 浮窗「加入对话」：主窗走 pickConfirm 写入会话芯片。 */
    chatAdd: (): Promise<IpcResult<null>> => ipcRenderer.invoke(INSPECTOR_FLOAT_IPC.chatAdd),
    /** 读取浮窗置顶（pin）状态。 */
    getPinned: (): Promise<IpcResult<boolean>> => ipcRenderer.invoke(INSPECTOR_FLOAT_IPC.getPinned),
    /** 设置浮窗置顶（pin），返回应用后的状态。 */
    setPinned: (pinned: boolean): Promise<IpcResult<boolean>> =>
      ipcRenderer.invoke(INSPECTOR_FLOAT_IPC.setPinned, { pinned }),
    /** 订阅浮窗开/关（主窗占位条）。 */
    onState: (callback: (message: InspectorFloatStateMessage) => void): (() => void) =>
      subscribe<InspectorFloatStateMessage>(INSPECTOR_FLOAT_IPC.state, callback),
  },

  computer: {
    consentSnapshot: () => ipcRenderer.invoke(COMPUTER_IPC.consentSnapshot),
    requestConsent: () => ipcRenderer.invoke(COMPUTER_IPC.requestConsent),
    decideConsent: (decision) => ipcRenderer.invoke(COMPUTER_IPC.decideConsent, decision),
    resetConsent: () => ipcRenderer.invoke(COMPUTER_IPC.resetConsent),
    onConsentChanged: (listener) => subscribe(COMPUTER_IPC.consentChanged, listener),
    active: () => ipcRenderer.invoke(COMPUTER_IPC.active),
    pause: (request) => ipcRenderer.invoke(COMPUTER_IPC.pause, request),
    endForAdjustment: (request) => ipcRenderer.invoke(COMPUTER_IPC.endForAdjustment, request),
    resume: (sessionId, taskId) =>
      ipcRenderer.invoke(COMPUTER_IPC.resume, taskId ? { sessionId, taskId } : sessionId),
    technique: (value) => ipcRenderer.invoke(COMPUTER_IPC.technique, value),
    choices: (sessionId) => ipcRenderer.invoke(COMPUTER_IPC.choices, sessionId),
    begin: (request) => ipcRenderer.invoke(COMPUTER_IPC.begin, request),
    snapshot: (sessionId) => ipcRenderer.invoke(COMPUTER_IPC.snapshot, sessionId),
    stop: (sessionId, taskId) =>
      ipcRenderer.invoke(COMPUTER_IPC.stop, taskId ? { sessionId, taskId } : sessionId),
    onChanged: (listener) => subscribe<ComputerTaskSnapshot>(COMPUTER_IPC.changed, listener),
    onReveal: (listener) => subscribe(COMPUTER_IPC.reveal, listener),
  } satisfies ComputerApi,
  dictation: {
    start: () => ipcRenderer.invoke(DICTATION_IPC.start),
    batch: (request) => ipcRenderer.invoke(DICTATION_IPC.batch, request),
    finish: (id) => ipcRenderer.invoke(DICTATION_IPC.finish, id),
    cancel: (id) => ipcRenderer.invoke(DICTATION_IPC.cancel, id),
    onChanged: (listener) => subscribe<DictationUpdate>(DICTATION_IPC.changed, listener),
  } satisfies DictationApi,
  voice: {
    snapshot: () => ipcRenderer.invoke(VOICE_IPC.snapshot),
    install: (id) => ipcRenderer.invoke(VOICE_IPC.install, id),
    remove: (id) => ipcRenderer.invoke(VOICE_IPC.remove, id),
    cancelDownload: () => ipcRenderer.invoke(VOICE_IPC.cancelDownload),
    begin: () => ipcRenderer.invoke(VOICE_IPC.begin),
    transcribe: (request) => ipcRenderer.invoke(VOICE_IPC.transcribe, request),
    cancel: (id) => ipcRenderer.invoke(VOICE_IPC.cancel, id),
    onSnapshot: (listener) => subscribe<VoiceSnapshot>(VOICE_IPC.changed, listener),
    desktopReady: () => ipcRenderer.invoke(VOICE_IPC.desktopReady),
    desktopStarted: (id) => ipcRenderer.invoke(VOICE_IPC.desktopStarted, id),
    desktopBatch: (request) => ipcRenderer.invoke(VOICE_IPC.desktopBatch, request),
    desktopRelease: (id) => ipcRenderer.invoke(VOICE_IPC.desktopRelease, id),
    desktopCancel: (id) => ipcRenderer.invoke(VOICE_IPC.desktopCancel, id),
    desktopAcknowledge: (id) => ipcRenderer.invoke(VOICE_IPC.desktopAcknowledge, id),
    onDesktopChanged: (listener) =>
      subscribe<DesktopVoiceSnapshot>(VOICE_IPC.desktopChanged, listener),
  } satisfies VoiceApi,
  continuousVoice: {
    snapshot: () => ipcRenderer.invoke(CONTINUOUS_VOICE_IPC.snapshot),
    start: (sessionId) => ipcRenderer.invoke(CONTINUOUS_VOICE_IPC.start, sessionId),
    stop: (id, error) => ipcRenderer.invoke(CONTINUOUS_VOICE_IPC.stop, error ? { id, error } : id),
    close: (id) => ipcRenderer.invoke(CONTINUOUS_VOICE_IPC.close, id),
    finish: (id) => ipcRenderer.invoke(CONTINUOUS_VOICE_IPC.finish, id),
    batch: (request) => ipcRenderer.invoke(CONTINUOUS_VOICE_IPC.batch, request),
    action: (request) => ipcRenderer.invoke(CONTINUOUS_VOICE_IPC.action, request),
    onChanged: (listener) =>
      subscribe<ContinuousVoiceSnapshot>(CONTINUOUS_VOICE_IPC.changed, listener),
  } satisfies ContinuousVoiceApi,

  settings: {
    get: (): Promise<IpcResult<PideskSettings>> => ipcRenderer.invoke(SETTINGS_IPC.get),
    /** 合并更新设置，返回更新后的完整设置。 */
    set: (patch: Partial<PideskSettings>): Promise<IpcResult<PideskSettings>> =>
      ipcRenderer.invoke(SETTINGS_IPC.set, patch),
    /** 切换应用图标：落盘并就地应用到窗口 / 任务栏 / 托盘 / 快捷方式。 */
    applyAppIcon: (id: AppIconId): Promise<IpcResult<ApplyAppIconResult>> =>
      ipcRenderer.invoke(APP_ICON_IPC.apply, id),
  },

  theme: {
    getSystemAccentColor: (): Promise<IpcResult<string | null>> =>
      ipcRenderer.invoke(THEME_IPC.getSystemAccentColor),
    onSystemAccentColorChanged: (callback: (color: string | null) => void): (() => void) =>
      subscribe<string | null>(THEME_IPC.systemAccentColorChanged, callback),
  },

  wallpaper: {
    /** 打开系统文件选择器挑选本地壁纸（图片 / 视频）；取消返回 null。 */
    pick: (): Promise<IpcResult<string | null>> => ipcRenderer.invoke(WALLPAPER_IPC.pick),
  },
  favicon: {
    /** 主进程代为抓取站点 favicon（按 origin 落盘缓存），返回 data URL；失败为 null。 */
    get: (url: string): Promise<IpcResult<{ dataUrl: string | null }>> =>
      ipcRenderer.invoke(FAVICON_IPC.get, { url }),
  },
  notification: {
    /** 订阅主进程推送的提示音播放请求（扩展 SDK notify，docs/design/18）。 */
    onPlay: (callback: (message: NotificationPushMessage) => void): (() => void) =>
      subscribe<NotificationPushMessage>(NOTIFICATION_IPC.output, callback),
    /** 请求展示系统桌面 toast；返回是否实际弹出（docs/design/24）。 */
    showToast: (req: SystemToastRequest): Promise<IpcResult<boolean>> =>
      ipcRenderer.invoke(NOTIFICATION_IPC.showToast, req),
    /** 订阅 toast 点击（主进程已聚焦窗口，渲染层负责切会话）。 */
    onActivated: (callback: (payload: SystemToastActivated) => void): (() => void) =>
      subscribe<SystemToastActivated>(NOTIFICATION_IPC.activated, callback),
  },

  project: {
    /** 打开系统文件夹选择器；取消返回 null。defaultPath 为空时落到 PiDeskProjects。 */
    pick: (defaultPath?: string | null): Promise<IpcResult<string | null>> =>
      ipcRenderer.invoke(PROJECT_IPC.pick, {
        defaultPath: defaultPath ?? null,
      }),
  },

  pi: {
    info: (): Promise<IpcResult<PiInfo>> => ipcRenderer.invoke(PI_IPC.info),
    cache: {
      /** 读取 pi 的全局缓存与终端提示。 */
      get: (): Promise<IpcResult<PiCacheSettings>> => ipcRenderer.invoke(PI_IPC.cacheGet),
      /** 仅提交此次修改的字段。 */
      set: (change: PiCacheChange): Promise<IpcResult<PiCacheSettings>> =>
        ipcRenderer.invoke(PI_IPC.cacheSet, change),
    },
    shell: {
      /** 探测 pi 将使用的 bash（按 pi 查找顺序）。 */
      get: (): Promise<IpcResult<PiShellProbe>> => ipcRenderer.invoke(PI_IPC.shellGet),
      /** 写入 / 清除 pi 自身的 shellPath 配置；path 为 null 表示清除。 */
      set: (path: string | null): Promise<IpcResult<PiShellProbe>> =>
        ipcRenderer.invoke(PI_IPC.shellSet, { path }),
    },
    auth: {
      /** 读取命名凭据列表（密钥掩码；同 provider 可多条）。 */
      list: (): Promise<IpcResult<PiAuthSnapshot>> => ipcRenderer.invoke(AUTH_IPC.list),
      /** 用户主动查看单条已保存的 API Key。 */
      revealApiKey: (id: string): Promise<IpcResult<string>> =>
        ipcRenderer.invoke(AUTH_IPC.revealApiKey, { id }),
      /** 常见 API Key provider 选项。 */
      listApiKeyProviders: (): Promise<IpcResult<PiApiKeyProviderOption[]>> =>
        ipcRenderer.invoke(AUTH_IPC.listApiKeyProviders),
      /** 拉取当前正在配置的凭据的模型列表（隔离探测，不改激活项）。 */
      getModels: (req: PiCredentialModelsRequest): Promise<IpcResult<PiModelOption[]>> =>
        ipcRenderer.invoke(AUTH_IPC.getModels, req),
      /** 新增 / 更新命名凭据。 */
      upsert: (req: {
        id?: string | null;
        name: string;
        provider: string;
        apiKey?: string | null;
        baseUrl?: string | null;
        api?: string | null;
        preferredModel?: string | null;
      }): Promise<IpcResult<PiAuthSnapshot>> => ipcRenderer.invoke(AUTH_IPC.upsert, req),
      /** 激活凭据（写入 auth.json 标准键 + pi defaultProvider）。 */
      setActive: (id: string): Promise<IpcResult<PiAuthSnapshot>> =>
        ipcRenderer.invoke(AUTH_IPC.setActive, { id }),
      /** 移除命名凭据。 */
      remove: (id: string): Promise<IpcResult<PiAuthSnapshot>> =>
        ipcRenderer.invoke(AUTH_IPC.remove, { id }),
      /** 导入 auth.json 中已有的 provider（origin=pi，不改写 auth.json）。 */
      import: (provider: string): Promise<IpcResult<PiAuthSnapshot>> =>
        ipcRenderer.invoke(AUTH_IPC.import, { provider }),
    },
  },

  mcp: {
    /** 读取用户级 mcp.json 快照（~/.pi/agent/mcp.json）。 */
    list: (): Promise<IpcResult<McpConfigSnapshot>> => ipcRenderer.invoke(MCP_IPC.list),
    /** 探测真实连接状态（独立 SDK 任务连接启用的服务器，可能较慢）；cwd 供读取项目级配置。 */
    probe: (req?: McpProbeRequest): Promise<IpcResult<McpProbeResult>> =>
      ipcRenderer.invoke(MCP_IPC.probe, req ?? {}),
    /** 新增 / 更新一条用户级 server（previousName 存在且与 name 不同 = 重命名）。 */
    save: (req: McpSaveServerRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(MCP_IPC.save, req),
    /** 删除一条用户级 server。 */
    remove: (name: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(MCP_IPC.remove, { name }),
    /** 经活跃会话执行 /mcp login|logout|reconnect。 */
    sessionCommand: (req: McpSessionCommandRequest): Promise<IpcResult<{ sessionId: SessionId }>> =>
      ipcRenderer.invoke(MCP_IPC.sessionCommand, req),
    /** 重载活跃会话（原位，保留对话）。 */
    reloadSessions: (sessionIds?: SessionId[]): Promise<IpcResult<McpReloadResult>> =>
      ipcRenderer.invoke(MCP_IPC.reloadSessions, { sessionIds }),
    /** MCP 市场搜索：空 query 走内置精选清单，非空走官方注册表（docs/design/41）。 */
    marketSearch: (req: McpMarketSearchRequest): Promise<IpcResult<McpMarketSearchResult>> =>
      ipcRenderer.invoke(MCP_IPC.marketSearch, req),
  },

  modelOverrides: {
    /** 读取 models.json 覆盖快照（~/.pi/agent/models.json，docs/design/49）。 */
    get: (): Promise<IpcResult<PiModelOverridesSnapshot>> =>
      ipcRenderer.invoke(MODEL_OVERRIDES_IPC.get),
    /** 写入一条覆盖补丁（字段 null = 删除回到默认）并重载存活会话。 */
    set: (req: PiModelOverrideSetRequest): Promise<IpcResult<PiModelOverrideSetResult>> =>
      ipcRenderer.invoke(MODEL_OVERRIDES_IPC.set, req),
  },

  session: {
    /**
     * 启动 Pi SDK 进程。
     * 同 sessionFile 存活实例复用（返回既有 SessionId）；否则新建实例。
     * 常驻到手动 dispose / 应用退出，切换视图不杀进程。
     */
    start: (req: SessionStartRequest): Promise<IpcResult<SessionId>> =>
      ipcRenderer.invoke(SESSION_IPC.start, req),
    /** 提交用户输入（返回 pi 的受理结果 started/queued/handled）。 */
    prompt: (req: SessionPromptRequest): Promise<IpcResult<PromptDisposition>> =>
      ipcRenderer.invoke(SESSION_IPC.prompt, req),
    /** 清空插话 / 稍后队列并取回文本。 */
    clearQueue: (sessionId: SessionId): Promise<IpcResult<PiQueuedMessages>> =>
      ipcRenderer.invoke(SESSION_IPC.clearQueue, { sessionId }),
    /** 手动压缩指定存活且空闲的会话。 */
    compact: (sessionId: SessionId): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(SESSION_IPC.compact, { sessionId }),
    /** 中断指定会话。 */
    stop: (sessionId: SessionId): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(SESSION_IPC.stop, { sessionId }),
    /** 结束指定会话的 pi 进程（历史 JSONL 保留）。 */
    dispose: (sessionId: SessionId): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(SESSION_IPC.dispose, { sessionId }),
    /** 主进程确认空闲后结束 pi；保留历史与后台项目进程。 */
    disposeIdle: (sessionId: SessionId): Promise<IpcResult<SessionDisposeIdleResult>> =>
      ipcRenderer.invoke(SESSION_IPC.disposeIdle, { sessionId }),
    /** 读取项目目录的 pi 会话历史。 */
    list: (cwd: string): Promise<IpcResult<SessionSummary[]>> =>
      ipcRenderer.invoke(SESSION_IPC.list, { cwd }),
    /** 读取全部 pi 会话历史（含各会话工作目录）。 */
    listAll: (): Promise<IpcResult<SessionSummary[]>> => ipcRenderer.invoke(SESSION_IPC.listAll),
    /** 查询历史的原工作目录是否已丢失。 */
    checkRecovery: (file: string): Promise<IpcResult<SessionRecoverySource | null>> =>
      ipcRenderer.invoke(SESSION_IPC.checkRecovery, file),
    /** 在用户所选的本机项目中创建会话分支。 */
    recover: (request: SessionRecoveryRequest): Promise<IpcResult<RecoveredSession>> =>
      ipcRenderer.invoke(SESSION_IPC.recover, request),
    /** Search saved original bodies; returns snippets rather than model context. */
    searchHistory: (request: HistorySearchRequest): Promise<IpcResult<HistorySearchResult>> =>
      ipcRenderer.invoke(SESSION_IPC.searchHistory, request),
    /** Read a separate saved body window without touching live transcript state. */
    locateHistoryMessage: (
      target: SessionMessageTarget,
    ): Promise<IpcResult<HistoryMessageLocation | null>> =>
      ipcRenderer.invoke(SESSION_IPC.locateHistoryMessage, target),
    cancelHistorySearch: (): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(SESSION_IPC.cancelHistorySearch),
    cancelHistoryLocate: (): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(SESSION_IPC.cancelHistoryLocate),
    /** 读取指定会话消息。 */
    messages: (sessionId: SessionId): Promise<IpcResult<PiChatMessage[]>> =>
      ipcRenderer.invoke(SESSION_IPC.messages, { sessionId }),
    /** 移除历史会话（会话 JSONL 文件移入系统回收站）。 */
    remove: (file: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(SESSION_IPC.remove, { file }),
    /** 重命名会话（写入 pi session_info；空名清除）。 */
    rename: (req: SessionRenameRequest): Promise<IpcResult<SessionRenameResult>> =>
      ipcRenderer.invoke(SESSION_IPC.rename, req),
    /** 读取会话 JSONL 转为消息数组（磁盘优先展示，不依赖 pi 进程）。 */
    readTranscript: (file: string): Promise<IpcResult<SessionTranscriptPayload>> =>
      ipcRenderer.invoke(SESSION_IPC.readTranscript, { file }),
    /** 导出会话记录为 Markdown 文件（系统保存对话框；取消返回 null）。 */
    exportMarkdown: (req: SessionExportRequest): Promise<IpcResult<{ path: string } | null>> =>
      ipcRenderer.invoke(SESSION_IPC.exportMarkdown, req),
    /** 导出会话记录为 HTML 文件（pi 原生导出；系统保存对话框；取消返回 null）。 */
    exportHtml: (req: SessionExportRequest): Promise<IpcResult<{ path: string } | null>> =>
      ipcRenderer.invoke(SESSION_IPC.exportHtml, req),
    /** 读取 pi 可用斜杠命令（按 sessionId 路由；未启动返回空）。 */
    getCommands: (sessionId: SessionId): Promise<IpcResult<PiSlashCommand[]>> =>
      ipcRenderer.invoke(SESSION_IPC.getCommands, { sessionId }),
    /** 只读静态技能/模板，不创建会话。 */
    getStaticCommands: (cwd: string | null): Promise<IpcResult<PiSlashCommand[]>> =>
      ipcRenderer.invoke(SESSION_IPC.getStaticCommands, { cwd }),
    /** 设置思考档位（仅作用于目标 sessionId）。 */
    setThinkingLevel: (req: SessionSetThinkingLevelRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(SESSION_IPC.setThinkingLevel, req),
    /** 读取目标会话的模型与思考档位（未启动时回退 pi 配置，不读其它实例）。 */
    getModelState: (sessionId: SessionId): Promise<IpcResult<PiModelState>> =>
      ipcRenderer.invoke(SESSION_IPC.getModelState, { sessionId }),
    /** 切换模型（目标会话存活时立即生效；无会话则只落盘 pi 默认模型，仍广播其它存活实例）。 */
    setModel: (req: SessionSetModelRequest): Promise<IpcResult<PiModelOption>> =>
      ipcRenderer.invoke(SESSION_IPC.setModel, req),
    /** 读取可用模型列表（force 时短连；否则钉死 sessionId）。 */
    getModels: (req?: SessionGetModelsRequest): Promise<IpcResult<PiModelOption[]>> =>
      ipcRenderer.invoke(SESSION_IPC.getModels, req),
    /** 仅写入 pi settings 默认模型。 */
    setDefaultModel: (req: { provider: string; modelId: string }): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(SESSION_IPC.setDefaultModel, req),
    /** 读取会话用量统计（上下文占用）。 */
    getStats: (sessionId: SessionId): Promise<IpcResult<PiSessionStats>> =>
      ipcRenderer.invoke(SESSION_IPC.getStats, { sessionId }),
    /** 订阅会话事件流 `{ sessionId, type: "event" | "eventBatch" | "exit" | "error", payload }`。 */
    onOutput: (callback: (message: SessionPushMessage) => void): (() => void) =>
      subscribe<SessionPushMessage>(SESSION_IPC.output, callback),
  },

  sessionUi: {
    /** 订阅扩展 UI 子协议推送（对话框请求 / 撤窗通知 / notify 降级提示）。 */
    onOutput: (callback: (message: SessionUiPush) => void): (() => void) =>
      subscribe<SessionUiPush>(SESSION_UI_IPC.output, callback),
    /** 作答扩展对话框；`settled:false` 表示该请求已被超时或会话结束先行结算。 */
    respond: (req: SessionUiRespondRequest): Promise<IpcResult<SessionUiRespondResult>> =>
      ipcRenderer.invoke(SESSION_UI_IPC.respond, req),
  },

  proc: {
    /** 列出该会话后台进程登记项。 */
    list: (sessionId: SessionId): Promise<IpcResult<ManagedProcess[]>> =>
      ipcRenderer.invoke(PROC_IPC.list, { sessionId }),
    /** 停止单个登记项。 */
    stop: (id: string): Promise<IpcResult<ProcStopResult>> =>
      ipcRenderer.invoke(PROC_IPC.stop, { id }),
    /** 标记忽略，本 session 不再展示。 */
    ignore: (id: string): Promise<IpcResult<ManagedProcess | null>> =>
      ipcRenderer.invoke(PROC_IPC.ignore, { id }),
    /** 进程详情（子树 / 端口 / 内存）。 */
    detail: (req: ProcDetailRequest): Promise<IpcResult<ProcDetail>> =>
      ipcRenderer.invoke(PROC_IPC.detail, req),
    /** 批量停止该会话全部存活登记项。 */
    stopAll: (sessionId: SessionId): Promise<IpcResult<ProcStopAllResult>> =>
      ipcRenderer.invoke(PROC_IPC.stopAll, { sessionId }),
    /** 订阅登记/状态变化（约 200ms 合批）。 */
    onChanged: (callback: (message: ProcPushMessage) => void): (() => void) =>
      subscribe<ProcPushMessage>(PROC_IPC.changed, callback),
    /** 消费上次非正常退出的残留提示（一次即 false）。 */
    residualNotice: (): Promise<IpcResult<boolean>> => ipcRenderer.invoke(PROC_IPC.residualNotice),
    /** 开始 tail 作业日志（方案 B）；无作业日志时 logPath 为 null。 */
    outputStart: (id: string): Promise<IpcResult<ProcOutputStartResult>> =>
      ipcRenderer.invoke(PROC_IPC.outputStart, { id }),
    /** 停止 tail（页签隐藏 / 切换选中 / 卸载都要调）。 */
    outputStop: (id: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(PROC_IPC.outputStop, { id }),
    /** 订阅作业日志增量（约 300ms 合批；type "ended" 表示跟随终止）。 */
    onOutput: (callback: (message: ProcOutputPushMessage) => void): (() => void) =>
      subscribe<ProcOutputPushMessage>(PROC_IPC.output, callback),
  },

  terminal: {
    create: (req: TerminalCreateRequest): Promise<IpcResult<TerminalCreateResult>> =>
      ipcRenderer.invoke(TERMINAL_IPC.create, req),
    input: (id: string, data: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(TERMINAL_IPC.input, { id, data }),
    resize: (id: string, cols: number, rows: number): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(TERMINAL_IPC.resize, { id, cols, rows }),
    dispose: (id: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(TERMINAL_IPC.dispose, { id }),
    /** 订阅终端流式输出（含实例 id）。 */
    onOutput: (callback: (message: TerminalPushMessage) => void): (() => void) =>
      subscribe<TerminalPushMessage>(TERMINAL_IPC.output, callback),
  },

  fs: {
    list: (dir: string): Promise<IpcResult<FsListResult>> =>
      ipcRenderer.invoke(FS_IPC.list, { dir }),
    read: (path: string): Promise<IpcResult<FsReadResult>> =>
      ipcRenderer.invoke(FS_IPC.read, { path }),
    /** 图片与音视频仅返回主进程签发的版本化 URL。 */
    preview: (path: string): Promise<IpcResult<FsPreviewResult>> =>
      ipcRenderer.invoke(FS_IPC.preview, { path }),
    search: (dir: string, query: string): Promise<IpcResult<FsSearchHit[]>> =>
      ipcRenderer.invoke(FS_IPC.search, { dir, query }),
    /** 系统文件选择器；取消返回 null。 */
    pickFile: (): Promise<IpcResult<string | null>> => ipcRenderer.invoke(FS_IPC.pickFile),
    /** 在系统文件管理器中打开目录（项目目录 / 会话工作目录）。 */
    openPath: (dir: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(FS_IPC.openPath, { dir }),
    /** 用 VS Code 打开目录（顶栏工作区按钮）；未安装时主进程返回可读错误。 */
    openInVsCode: (dir: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(FS_IPC.openInVsCode, { dir }),
    /** 在系统资源管理器中定位并选中路径（文件树右键）。 */
    reveal: (path: string): Promise<IpcResult<null>> => ipcRenderer.invoke(FS_IPC.reveal, { path }),
    /** 把 data URL 图片存到系统「下载」目录（lightbox 右键「保存图片」）。 */
    saveImageToDownloads: (req: FsSaveImageRequest): Promise<IpcResult<FsSaveImageResult>> =>
      ipcRenderer.invoke(FS_IPC.saveImageToDownloads, req),
    /** 覆盖写入文本文件（侧栏就地编辑）；冲突不报错，回 `status: "conflict"`。 */
    save: (req: FsSaveTextRequest): Promise<IpcResult<FsSaveTextResult>> =>
      ipcRenderer.invoke(FS_IPC.save, req),
    /** 订阅目录变动（引用计数 +1）；仅监听文件树中已展开的目录。 */
    watch: (dir: string): Promise<IpcResult<null>> => ipcRenderer.invoke(FS_IPC.watch, { dir }),
    /** 退订目录变动（引用计数 -1）。 */
    unwatch: (dir: string): Promise<IpcResult<null>> => ipcRenderer.invoke(FS_IPC.unwatch, { dir }),
    /** 订阅目录变动推送（受影响目录集合，已合批）。 */
    onChanged: (callback: (message: FsWatchPushMessage) => void): (() => void) =>
      subscribe<FsWatchPushMessage>(FS_IPC.changed, callback),
    /**
     * File → 本地绝对路径（docs/design/25）。
     * Electron 32+ 已移除 `File.path`，必须走 `webUtils.getPathForFile`；
     * 无本地路径时返回空串（如纯内存 Blob）。
     */
    pathForFile: (file: File): string => webUtils.getPathForFile(file),
  },

  git: {
    /** 读取仓库状态；指定轮末 tree 后固定本轮范围，不改动真实暂存区。 */
    status: (
      cwd: string,
      beforeTreeOid?: string,
      afterTreeOid?: string,
    ): Promise<IpcResult<GitStatusResult>> =>
      ipcRenderer.invoke(GIT_IPC.status, { cwd, beforeTreeOid, afterTreeOid }),
    /** 读取单个文件 diff（按 layer 决定基线）。 */
    diff: (req: GitDiffRequest): Promise<IpcResult<GitFileDiff>> =>
      ipcRenderer.invoke(GIT_IPC.diff, req),
    /** 拍摄工作区完整快照（含未跟踪），返回 tree OID。 */
    snapshot: (cwd: string): Promise<IpcResult<GitSnapshotResult>> =>
      ipcRenderer.invoke(GIT_IPC.snapshot, { cwd }),
    /** 将指定路径还原到快照时刻。 */
    rollback: (req: GitRollbackRequest): Promise<IpcResult<GitRollbackResult>> =>
      ipcRenderer.invoke(GIT_IPC.rollback, req),
    /** 对比工作区路径与指定快照。 */
    compareSnapshot: (
      req: GitCompareSnapshotRequest,
    ): Promise<IpcResult<GitCompareSnapshotResult>> =>
      ipcRenderer.invoke(GIT_IPC.compareSnapshot, req),
    /** 列出本地分支 + 当前分支 + 未提交变更数。 */
    branches: (cwd: string): Promise<IpcResult<GitBranchesResult>> =>
      ipcRenderer.invoke(GIT_IPC.branches, { cwd }),
    /** 检出分支（可选先创建）。 */
    checkout: (req: GitCheckoutRequest): Promise<IpcResult<GitBranchesResult>> =>
      ipcRenderer.invoke(GIT_IPC.checkout, req),
    /** 读取提交图（只读 log）。 */
    log: (req: GitLogRequest): Promise<IpcResult<GitLogResponse>> =>
      ipcRenderer.invoke(GIT_IPC.log, req),
    /** 读取单条提交说明，图谱行展开时才请求。 */
    commitBody: (cwd: string, oid: string): Promise<IpcResult<string>> =>
      ipcRenderer.invoke(GIT_IPC.commitBody, { cwd, oid }),
    /** 暂存指定路径。 */
    stage: (req: GitStageRequest): Promise<IpcResult<GitWriteResult>> =>
      ipcRenderer.invoke(GIT_IPC.stage, req),
    /** 取消暂存指定路径。 */
    unstage: (req: GitStageRequest): Promise<IpcResult<GitWriteResult>> =>
      ipcRenderer.invoke(GIT_IPC.unstage, req),
    /** 丢弃指定路径的本地改动（破坏性）。 */
    discard: (req: GitDiscardRequest): Promise<IpcResult<GitDiscardResult>> =>
      ipcRenderer.invoke(GIT_IPC.discard, req),
    /** 提交已暂存改动。 */
    commit: (req: GitCommitRequest): Promise<IpcResult<GitCommitResult>> =>
      ipcRenderer.invoke(GIT_IPC.commit, req),
    /** 读取推送计划（remote / branch / 领先提交数）。 */
    pushPlan: (cwd: string): Promise<IpcResult<GitPushPlan>> =>
      ipcRenderer.invoke(GIT_IPC.pushPlan, { cwd }),
    /** 推送当前分支到远程。 */
    push: (req: GitPushRequest): Promise<IpcResult<GitPushResult>> =>
      ipcRenderer.invoke(GIT_IPC.push, req),
  },

  browser: {
    respondPermission: (requestId: number, allow: boolean): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(BROWSER_IPC.respondPermission, requestId, allow),
    /** 地址导航（自动补全 scheme）。 */
    navigate: (req: BrowserNavigateRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(BROWSER_IPC.navigate, req),
    /** 在侧栏浏览器中打开本地 HTML 文件（file:// 专用通道，主进程校验）。 */
    openLocalFile: (req: BrowserOpenLocalFileRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(BROWSER_IPC.openLocalFile, req),
    reload: (): Promise<IpcResult<null>> => ipcRenderer.invoke(BROWSER_IPC.reload),
    /** 等待指定活跃页本次刷新成功后截图；失败不返回旧画面。 */
    reloadForReview: (
      req: BrowserReloadForReviewRequest,
    ): Promise<IpcResult<BrowserScreenshotResult>> =>
      ipcRenderer.invoke(BROWSER_IPC.reloadForReview, req),
    back: (): Promise<IpcResult<null>> => ipcRenderer.invoke(BROWSER_IPC.back),
    forward: (): Promise<IpcResult<null>> => ipcRenderer.invoke(BROWSER_IPC.forward),
    stop: (): Promise<IpcResult<null>> => ipcRenderer.invoke(BROWSER_IPC.stop),
    /** 用系统默认浏览器打开当前 URL。 */
    openExternal: (): Promise<IpcResult<null>> => ipcRenderer.invoke(BROWSER_IPC.openExternal),
    /** 视口截图（PNG base64 + 落盘路径）。 */
    screenshot: (): Promise<IpcResult<BrowserScreenshotResult>> =>
      ipcRenderer.invoke(BROWSER_IPC.screenshot),
    /** 只读当前页元信息，不截图或落盘。 */
    pageMetadata: (): Promise<IpcResult<BrowserPageMetadata>> =>
      ipcRenderer.invoke(BROWSER_IPC.pageMetadata),
    /** 进入 / 退出元素拾取会话。 */
    pickStart: (): Promise<IpcResult<null>> => ipcRenderer.invoke(BROWSER_IPC.pickStart),
    pickStop: (): Promise<IpcResult<null>> => ipcRenderer.invoke(BROWSER_IPC.pickStop),
    /** 拾取会话内切换子模式（圈选 / 浏览）。 */
    setPickMode: (req: BrowserPickModeRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(BROWSER_IPC.setPickMode, req),
    /** 检查器只读三件套（入参为该元素采集时的 nodeId）。 */
    inspectStyles: (req: InspectorNodeRequest): Promise<IpcResult<InspectorStyleData>> =>
      ipcRenderer.invoke(BROWSER_IPC.inspectStyles, req),
    inspectBoxModel: (req: InspectorNodeRequest): Promise<IpcResult<InspectorBoxModel>> =>
      ipcRenderer.invoke(BROWSER_IPC.inspectBoxModel, req),
    inspectDomTree: (req: InspectorNodeRequest): Promise<IpcResult<InspectorDomTree>> =>
      ipcRenderer.invoke(BROWSER_IPC.inspectDomTree, req),
    /** 样式热更改：全量替换某 selector 的调整声明。 */
    stylePatch: (req: StylePatchRequest): Promise<IpcResult<StylePatchResult>> =>
      ipcRenderer.invoke(BROWSER_IPC.stylePatch, req),
    /** 清除调整（selector=null 清空全部）。 */
    stylePatchClear: (req: StylePatchClearRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(BROWSER_IPC.stylePatchClear, req),
    /** 导出调整为 CSS 文本。 */
    stylePatchExport: (req: StylePatchExportRequest): Promise<IpcResult<StylePatchExportResult>> =>
      ipcRenderer.invoke(BROWSER_IPC.stylePatchExport, req),
    /** 同步面板宿主区域 bounds 与可见性（WebContentsView 主进程定位）。 */
    setBounds: (req: BrowserBoundsRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(BROWSER_IPC.setBounds, req),
    /** 响应式视口：手机预设传宽高，仅传宽度保持原行为，width 为 null 时跟随面板。 */
    setViewport: (req: BrowserViewportRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(BROWSER_IPC.setViewport, req),
    /** 忽略缓存强制刷新。 */
    forceReload: (): Promise<IpcResult<null>> => ipcRenderer.invoke(BROWSER_IPC.forceReload),
    /** 打开页面 DevTools（独立窗口）。 */
    openDevTools: (): Promise<IpcResult<null>> => ipcRenderer.invoke(BROWSER_IPC.openDevTools),
    /** 页面缩放（1 = 100%）。 */
    setZoom: (req: BrowserZoomRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(BROWSER_IPC.setZoom, req),
    /** 清除 persist:browser 分区 Cookie。 */
    clearCookies: (): Promise<IpcResult<null>> => ipcRenderer.invoke(BROWSER_IPC.clearCookies),
    /** 清除 persist:browser 分区 HTTP 缓存。 */
    clearCache: (): Promise<IpcResult<null>> => ipcRenderer.invoke(BROWSER_IPC.clearCache),
    /** 仅截取当前页冻结帧（视图仍可见）。 */
    captureOverlayFreeze: (): Promise<IpcResult<{ freeze: string | null }>> =>
      ipcRenderer.invoke(BROWSER_IPC.captureOverlayFreeze),
    /** 临时隐藏页面视图（区域截图 / 设置浮窗 / 更多菜单等）。 */
    setOverlaySuppressed: (req: BrowserOverlaySuppressedRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(BROWSER_IPC.setOverlaySuppressed, req),
    /** 将渲染层裁剪好的 PNG base64 落盘。 */
    saveScreenshot: (req: BrowserSaveScreenshotRequest): Promise<IpcResult<{ path: string }>> =>
      ipcRenderer.invoke(BROWSER_IPC.saveScreenshot, req),
    /** 新建浏览器页面实例，返回实例 id。 */
    createInstance: (): Promise<IpcResult<{ id: string }>> =>
      ipcRenderer.invoke(BROWSER_IPC.createInstance),
    /** 关闭指定浏览器页面实例。 */
    closeInstance: (req: BrowserCloseInstanceRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(BROWSER_IPC.closeInstance, req),
    /** 切换当前活跃的浏览器页面实例。 */
    setActiveInstance: (req: BrowserSetActiveInstanceRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(BROWSER_IPC.setActiveInstance, req),
    /** 列出全部浏览器页面实例。 */
    listInstances: (): Promise<IpcResult<BrowserPagesSnapshot>> =>
      ipcRenderer.invoke(BROWSER_IPC.listInstances),
    /** 订阅浏览器推送（navigated / picked / console / error / loading / pick / inspectInvalidated）。 */
    onOutput: (callback: (message: BrowserPushMessage) => void): (() => void) =>
      subscribe<BrowserPushMessage>(BROWSER_IPC.output, callback),
  },

  extension: {
    telegram: (request: TelegramRequest) =>
      ipcRenderer.invoke(NATIVE_SERVICE_IPC.telegram, request),
    /** 读取 pi packages 快照（全局 + 项目 + 本地资源目录）。 */
    list: (projectDir?: string | null): Promise<IpcResult<PiPackagesSnapshot>> =>
      ipcRenderer.invoke(EXTENSION_IPC.list, {
        projectDir: projectDir ?? null,
      }),
    /** 安装 package（spawn `pi install`）。 */
    install: (req: PiPackageInstallRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(EXTENSION_IPC.install, req),
    /** 卸载 package（spawn `pi remove`）。 */
    remove: (req: PiPackageRemoveRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(EXTENSION_IPC.remove, req),
    /** 启停 package（写 settings.packages）。 */
    setEnabled: (req: PiPackageSetEnabledRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(EXTENSION_IPC.setEnabled, req),
    /** 包内单资源启停。 */
    setResourceEnabled: (req: PiPackageSetResourceEnabledRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(EXTENSION_IPC.setResourceEnabled, req),
    /** 本地资源目录内单资源启停（settings 数组的 +/- 精确模式）。 */
    setLocalResourceEnabled: (req: PiLocalResourceSetEnabledRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(EXTENSION_IPC.setLocalResourceEnabled, req),
    /** 订阅安装/卸载子进程日志。 */
    onOutput: (callback: (message: ExtensionPushMessage) => void): (() => void) =>
      subscribe<ExtensionPushMessage>(EXTENSION_IPC.output, callback),
  },

  catalog: {
    /** 读取 Contribution Catalog 快照（冷态能力发现，不 spawn pi）。 */
    list: (projectDir?: string | null): Promise<IpcResult<ContributionCatalogSnapshot>> =>
      ipcRenderer.invoke(CATALOG_IPC.list, { projectDir: projectDir ?? null }),
    /** 强制重扫 Catalog。 */
    refresh: (projectDir?: string | null): Promise<IpcResult<ContributionCatalogSnapshot>> =>
      ipcRenderer.invoke(CATALOG_IPC.refresh, {
        projectDir: projectDir ?? null,
      }),
    /** 订阅 Catalog 变化推送。 */
    onChanged: (callback: (snapshot: ContributionCatalogSnapshot) => void): (() => void) =>
      subscribe<ContributionCatalogSnapshot>(CATALOG_IPC.changed, callback),
  },

  runtime: {
    /** 设置页完整存活清单。 */
    liveSessions: (): Promise<IpcResult<LiveSessionSnapshot[]>> =>
      ipcRenderer.invoke(RUNTIME_IPC.liveSessions),
    /** 读取主进程权威 runtime 快照（Renderer reload 对账）。 */
    snapshot: (): Promise<IpcResult<SessionRuntimeSnapshot[]>> =>
      ipcRenderer.invoke(RUNTIME_IPC.snapshot),
    /** 上报用户正在查看的会话（docs/design/138）：该会话豁免空闲回收。 */
    noteViewing: (req: RuntimeViewingRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(RUNTIME_IPC.noteViewing, req),
    /** 订阅 runtime 变化推送。 */
    onChanged: (callback: (snapshot: SessionRuntimeSnapshot) => void): (() => void) =>
      subscribe<SessionRuntimeSnapshot>(RUNTIME_IPC.changed, callback),
  },

  worker: {
    /** 设置「来自扩展」打开时获取 Worker lease。 */
    acquire: (): Promise<IpcResult<WorkerAcquireResult>> => ipcRenderer.invoke(WORKER_IPC.acquire),
    /** 关闭设置后释放 lease。 */
    release: (): Promise<IpcResult<ExtensionWorkerStatus>> =>
      ipcRenderer.invoke(WORKER_IPC.release),
    status: (): Promise<IpcResult<ExtensionWorkerStatus>> => ipcRenderer.invoke(WORKER_IPC.status),
  },

  scheduler: {
    /** 读取全量快照（任务 + 运行台账）。 */
    list: (): Promise<IpcResult<SchedulerSnapshot>> => ipcRenderer.invoke(SCHEDULER_IPC.list),
    /** 新建任务（主进程校验并推导下次触发时刻）。 */
    create: (input: SchedulerTaskInput): Promise<IpcResult<ScheduledTask>> =>
      ipcRenderer.invoke(SCHEDULER_IPC.create, input),
    /** 更新任务（按 id 覆盖输入字段）。 */
    update: (id: string, patch: SchedulerTaskInput): Promise<IpcResult<ScheduledTask>> =>
      ipcRenderer.invoke(SCHEDULER_IPC.update, { id, patch }),
    /** 删除任务及其运行台账。 */
    remove: (id: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(SCHEDULER_IPC.remove, { id }),
    /** 启停任务；重新启用不做错过补跑，从现在起算下一轮。 */
    setEnabled: (id: string, enabled: boolean): Promise<IpcResult<ScheduledTask>> =>
      ipcRenderer.invoke(SCHEDULER_IPC.setEnabled, { id, enabled }),
    /** 立即运行一次；派发结果异步回到台账（onChanged）。 */
    runNow: (id: string): Promise<IpcResult<RunNowOutcome>> =>
      ipcRenderer.invoke(SCHEDULER_IPC.runNow, { id }),
    /** 订阅快照变化推送（任务增删改、触发、补跑、台账更新）。 */
    onChanged: (callback: (snapshot: SchedulerSnapshot) => void): (() => void) =>
      subscribe<SchedulerSnapshot>(SCHEDULER_IPC.changed, callback),
  },

  usage: {
    /** 查询用量报表（扫描 pi 会话 JSONL 聚合；since/project 过滤，granularity 覆盖分桶粒度）。 */
    query: (req: UsageQuery): Promise<IpcResult<UsageReport>> =>
      ipcRenderer.invoke(USAGE_IPC.query, req),
  },

  update: {
    /** `app.getVersion()`（与安装包 package.json version 一致）。 */
    getVersion: (): Promise<IpcResult<string>> => ipcRenderer.invoke(UPDATE_IPC.getVersion),
    /** 手动检查更新（开发模式走 GitHub API）。 */
    check: (): Promise<IpcResult<UpdateStatus>> => ipcRenderer.invoke(UPDATE_IPC.check),
    /** 下载更新安装包（仅打包环境）。 */
    download: (): Promise<IpcResult<UpdateStatus>> => ipcRenderer.invoke(UPDATE_IPC.download),
    /** 退出并安装（需已下载）。 */
    install: (): Promise<IpcResult<null>> => ipcRenderer.invoke(UPDATE_IPC.install),
    /** 当前状态快照。 */
    getStatus: (): Promise<IpcResult<UpdateStatus>> => ipcRenderer.invoke(UPDATE_IPC.getStatus),
    /** 订阅状态迁移与下载进度。 */
    onStatus: (callback: (status: UpdateStatus) => void): (() => void) =>
      subscribe<UpdateStatus>(UPDATE_IPC.status, callback),
  },

  github: {
    /** 启动 Device Flow，返回验证码信息（docs/design/36）。 */
    deviceStart: (): Promise<IpcResult<GitHubDeviceStart>> =>
      ipcRenderer.invoke(GITHUB_IPC.deviceStart),
    deviceCancel: (): Promise<IpcResult<null>> => ipcRenderer.invoke(GITHUB_IPC.deviceCancel),
    /** 订阅 Device Flow 状态（pending / authorized / failed…）。 */
    onDeviceStatus: (callback: (status: GitHubDeviceStatus) => void): (() => void) =>
      subscribe<GitHubDeviceStatus>(GITHUB_IPC.deviceStatus, callback),
    getAuth: (): Promise<IpcResult<GitHubAuthState>> => ipcRenderer.invoke(GITHUB_IPC.getAuth),
    logout: (): Promise<IpcResult<GitHubAuthState>> => ipcRenderer.invoke(GITHUB_IPC.logout),
    syncPush: (): Promise<IpcResult<GitHubSyncResult>> => ipcRenderer.invoke(GITHUB_IPC.syncPush),
    syncPull: (options?: { force?: boolean }): Promise<IpcResult<GitHubSyncResult>> =>
      ipcRenderer.invoke(GITHUB_IPC.syncPull, options ?? {}),
    /** 下载前差异预览（不写本地）。 */
    syncPreview: (): Promise<IpcResult<GitHubSyncPreview>> =>
      ipcRenderer.invoke(GITHUB_IPC.syncPreview),
  },

  view: {
    bashRuntime: (req: BashJobRequest): Promise<IpcResult<BashJobRuntime>> =>
      ipcRenderer.invoke(VIEW_IPC.bashRuntime, req),
    bashOpenLog: (req: BashJobRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(VIEW_IPC.bashOpenLog, req),
    /** 订阅扩展视图 open / update / closed 推送。 */
    onOutput: (callback: (message: ExtensionViewPush) => void): (() => void) =>
      subscribe<ExtensionViewPush>(VIEW_IPC.output, callback),
    /** 回写用户事件（change / action / dismiss）到对应 Client。 */
    sendEvent: (req: { id: string; event: ViewEvent }): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(VIEW_IPC.sendEvent, req),
    /** 回传面板内容盒尺寸；主进程转成 `layout` envelope 发给扩展。 */
    reportLayout: (req: { id: string; width: number; height?: number }): Promise<IpcResult<null>> =>
      ipcRenderer.invoke(VIEW_IPC.layout, req),
    /** 原子激活 Catalog Contribution（冷态入口 → live → 确认）。 */
    activateContribution: (
      req: ActivateContributionRequest,
    ): Promise<IpcResult<ActivateContributionResult>> =>
      ipcRenderer.invoke(VIEW_IPC.activateContribution, req),
  },
});
