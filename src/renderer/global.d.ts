import type {
  ActivateContributionRequest,
  ActivateContributionResult,
  ContributionCatalogSnapshot,
  ExtensionWorkerStatus,
  LiveSessionSnapshot,
  PrefetchMetrics,
  PrefetchNotifyRequest,
  RuntimeViewingRequest,
  SessionRuntimeSnapshot,
  WorkerAcquireResult,
} from "../shared/contribution";
import type {
  GitHubAuthState,
  GitHubDeviceStart,
  GitHubDeviceStatus,
  GitHubSyncPreview,
  GitHubSyncResult,
} from "../shared/github";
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
import type {
  NotificationPushMessage,
  SystemToastActivated,
  SystemToastRequest,
} from "../shared/notification";
import type {
  RunNowOutcome,
  ScheduledTask,
  SchedulerSnapshot,
  SchedulerTaskInput,
} from "../shared/scheduler";
import type { UpdateStatus } from "../shared/update";
import type { UsageQuery, UsageReport } from "../shared/usage";
import type { ExtensionViewPush, ViewEvent } from "../shared/view";
import type { WindowCloseDecision, WindowCloseRequest } from "../shared/windowClose";

/** 渲染层可用的预加载白名单 API（与 src/preload/index.ts 保持同步）。 */
export interface PideskGlobalApi {
  voice: import("../shared/voice").VoiceApi;
  computer: import("../shared/computer/tasks").ComputerApi;
  remote: import("../shared/remoteDesktop").RemoteApi;
  window: {
    minimize(): Promise<IpcResult<null>>;
    toggleMaximize(): Promise<IpcResult<boolean>>;
    close(): Promise<IpcResult<null>>;
    onCloseRequest(callback: (request: WindowCloseRequest) => void): () => void;
    onCloseSettled(callback: (id: number) => void): () => void;
    closeReady(id: number): Promise<IpcResult<null>>;
    closeDecision(decision: WindowCloseDecision): Promise<IpcResult<null>>;
    isMaximized(): Promise<IpcResult<boolean>>;
    onWindowStateChange(callback: (isMaximized: boolean) => void): () => void;
    openExternal(url: string): Promise<IpcResult<null>>;
  };
  clipboard: {
    /** 向主窗口当前聚焦的编辑器派发原生 paste 事件，保留文字、图片和本地文件。 */
    paste(): Promise<IpcResult<null>>;
    /** 把 PNG dataURL 写入系统剪贴板（表格「复制为图片」）。 */
    writeImage(dataUrl: string): Promise<IpcResult<null>>;
  };
  inspectorFloat: {
    open(handoff?: InspectorFloatHandoff | null): Promise<IpcResult<boolean>>;
    dock(handoff?: InspectorFloatHandoff | null): Promise<IpcResult<null>>;
    /** 主窗占位条：请求浮窗自行停靠（交回草稿后关闭）。 */
    requestDock(): Promise<IpcResult<boolean>>;
    focus(): Promise<IpcResult<boolean>>;
    takeHandoff(): Promise<IpcResult<InspectorFloatHandoff | null>>;
    returnHandoff(handoff: InspectorFloatHandoff | null): Promise<IpcResult<null>>;
    onRequestReturn(callback: () => void): () => void;
    onRequestDock(callback: () => void): () => void;
    chatAdd(): Promise<IpcResult<null>>;
    /** 读取浮窗置顶（pin）状态。 */
    getPinned(): Promise<IpcResult<boolean>>;
    /** 设置浮窗置顶（pin），返回应用后的状态。 */
    setPinned(pinned: boolean): Promise<IpcResult<boolean>>;
    onState(callback: (message: InspectorFloatStateMessage) => void): () => void;
  };
  settings: {
    get(): Promise<IpcResult<PideskSettings>>;
    set(patch: Partial<PideskSettings>): Promise<IpcResult<PideskSettings>>;
    /** 切换应用图标：落盘并就地应用到窗口 / 任务栏 / 托盘 / 快捷方式。 */
    applyAppIcon(id: AppIconId): Promise<IpcResult<ApplyAppIconResult>>;
  };
  theme: {
    /** 读取本机强调色；不支持或读取失败时返回 null。 */
    getSystemAccentColor(): Promise<IpcResult<string | null>>;
    /** 订阅系统强调色变化，返回取消订阅函数。 */
    onSystemAccentColorChanged(callback: (color: string | null) => void): () => void;
  };
  wallpaper: {
    /** 打开系统文件选择器挑选本地壁纸（图片 / 视频）；取消返回 null。 */
    pick(): Promise<IpcResult<string | null>>;
  };
  favicon: {
    /** 主进程代为抓取站点 favicon（按 origin 落盘缓存），返回 data URL；失败为 null。 */
    get(url: string): Promise<IpcResult<{ dataUrl: string | null }>>;
  };
  notification: {
    /** 订阅主进程提示音播放推送（扩展 SDK）。 */
    onPlay(callback: (message: NotificationPushMessage) => void): () => void;
    /** 请求展示系统桌面 toast；返回是否实际弹出。 */
    showToast(req: SystemToastRequest): Promise<IpcResult<boolean>>;
    /** 订阅 toast 点击（主进程已聚焦窗口）。 */
    onActivated(callback: (payload: SystemToastActivated) => void): () => void;
  };
  project: {
    pick(defaultPath?: string | null): Promise<IpcResult<string | null>>;
  };
  pi: {
    info(): Promise<IpcResult<PiInfo>>;
    cache: {
      get(): Promise<IpcResult<PiCacheSettings>>;
      set(change: PiCacheChange): Promise<IpcResult<PiCacheSettings>>;
    };
    shell: {
      get(): Promise<IpcResult<PiShellProbe>>;
      set(path: string | null): Promise<IpcResult<PiShellProbe>>;
    };
    auth: {
      list(): Promise<IpcResult<PiAuthSnapshot>>;
      /** 用户主动查看单条已保存的 API Key。 */
      revealApiKey(id: string): Promise<IpcResult<string>>;
      listApiKeyProviders(): Promise<IpcResult<PiApiKeyProviderOption[]>>;
      /** 拉取当前正在配置的凭据的模型列表（不改激活项）。 */
      getModels(req: PiCredentialModelsRequest): Promise<IpcResult<PiModelOption[]>>;
      upsert(req: {
        id?: string | null;
        name: string;
        provider: string;
        apiKey?: string | null;
        baseUrl?: string | null;
        api?: string | null;
        preferredModel?: string | null;
      }): Promise<IpcResult<PiAuthSnapshot>>;
      setActive(id: string): Promise<IpcResult<PiAuthSnapshot>>;
      remove(id: string): Promise<IpcResult<PiAuthSnapshot>>;
      /** 导入 auth.json 中已有的 provider（origin=pi，不改写 auth.json）。 */
      import(provider: string): Promise<IpcResult<PiAuthSnapshot>>;
    };
  };
  mcp: {
    /** 读取用户级 mcp.json 快照（~/.pi/agent/mcp.json）。 */
    list(): Promise<IpcResult<McpConfigSnapshot>>;
    /** 探测真实连接状态（连接所有已启用的 server，可能较慢）；cwd 供读取项目级配置。 */
    probe(req?: McpProbeRequest): Promise<IpcResult<McpProbeResult>>;
    /** 新增 / 更新一条用户级 server（previousName 存在且与 name 不同 = 重命名）。 */
    save(req: McpSaveServerRequest): Promise<IpcResult<null>>;
    /** 删除一条用户级 server。 */
    remove(name: string): Promise<IpcResult<null>>;
    /** 经活跃会话执行 /mcp login|logout|reconnect。 */
    sessionCommand(req: McpSessionCommandRequest): Promise<IpcResult<{ sessionId: SessionId }>>;
    /** 重载活跃会话（原位，保留对话）。 */
    reloadSessions(sessionIds?: SessionId[]): Promise<IpcResult<McpReloadResult>>;
    /** MCP 市场搜索：空 query 走内置精选清单，非空走官方注册表（docs/design/41）。 */
    marketSearch(req: McpMarketSearchRequest): Promise<IpcResult<McpMarketSearchResult>>;
  };
  modelOverrides: {
    /** 读取 models.json 覆盖快照（~/.pi/agent/models.json，docs/design/49）。 */
    get(): Promise<IpcResult<PiModelOverridesSnapshot>>;
    /** 写入一条覆盖补丁（字段 null = 删除回到默认）并重载存活会话。 */
    set(req: PiModelOverrideSetRequest): Promise<IpcResult<PiModelOverrideSetResult>>;
  };
  session: {
    start(req: SessionStartRequest): Promise<IpcResult<SessionId>>;
    prompt(req: SessionPromptRequest): Promise<IpcResult<PromptDisposition>>;
    /** 清空插话 / 稍后队列并取回文本。 */
    clearQueue(sessionId: SessionId): Promise<IpcResult<PiQueuedMessages>>;
    /** 手动压缩指定存活且空闲的会话。 */
    compact(sessionId: SessionId): Promise<IpcResult<null>>;
    stop(sessionId: SessionId): Promise<IpcResult<null>>;
    dispose(sessionId: SessionId): Promise<IpcResult<null>>;
    /** 主进程确认空闲后结束 pi；保留历史与后台项目进程。 */
    disposeIdle(sessionId: SessionId): Promise<IpcResult<SessionDisposeIdleResult>>;
    list(cwd: string): Promise<IpcResult<SessionSummary[]>>;
    listAll(): Promise<IpcResult<SessionSummary[]>>;
    checkRecovery(file: string): Promise<IpcResult<SessionRecoverySource | null>>;
    recover(request: SessionRecoveryRequest): Promise<IpcResult<RecoveredSession>>;
    searchHistory(request: HistorySearchRequest): Promise<IpcResult<HistorySearchResult>>;
    locateHistoryMessage(
      target: SessionMessageTarget,
    ): Promise<IpcResult<HistoryMessageLocation | null>>;
    cancelHistorySearch(): Promise<IpcResult<null>>;
    cancelHistoryLocate(): Promise<IpcResult<null>>;
    messages(sessionId: SessionId): Promise<IpcResult<PiChatMessage[]>>;
    remove(file: string): Promise<IpcResult<null>>;
    /** 重命名会话（写入 pi session_info；空名清除）。 */
    rename(req: SessionRenameRequest): Promise<IpcResult<SessionRenameResult>>;
    /** 读取会话 JSONL 转为消息数组（磁盘优先展示，不依赖 pi 进程）。 */
    readTranscript(file: string): Promise<IpcResult<SessionTranscriptPayload>>;
    /** 导出会话记录为 Markdown 文件（系统保存对话框；取消返回 null）。 */
    exportMarkdown(req: SessionExportRequest): Promise<IpcResult<{ path: string } | null>>;
    /** 导出会话记录为 HTML 文件（pi 原生导出；系统保存对话框；取消返回 null）。 */
    exportHtml(req: SessionExportRequest): Promise<IpcResult<{ path: string } | null>>;
    getCommands(sessionId: SessionId): Promise<IpcResult<PiSlashCommand[]>>;
    getStaticCommands(cwd: string | null): Promise<IpcResult<PiSlashCommand[]>>;
    setThinkingLevel(req: SessionSetThinkingLevelRequest): Promise<IpcResult<null>>;
    getModelState(sessionId: SessionId): Promise<IpcResult<PiModelState>>;
    setModel(req: SessionSetModelRequest): Promise<IpcResult<PiModelOption>>;
    getModels(req?: SessionGetModelsRequest): Promise<IpcResult<PiModelOption[]>>;
    setDefaultModel(req: { provider: string; modelId: string }): Promise<IpcResult<null>>;
    /** 读取会话用量统计（上下文占用）。 */
    getStats(sessionId: SessionId): Promise<IpcResult<PiSessionStats>>;
    onOutput(callback: (message: SessionPushMessage) => void): () => void;
  };
  sessionUi: {
    /** 订阅扩展 UI 子协议推送（SDK 扩展对话框）。 */
    onOutput(callback: (message: SessionUiPush) => void): () => void;
    /** 作答扩展对话框。 */
    respond(req: SessionUiRespondRequest): Promise<IpcResult<SessionUiRespondResult>>;
  };
  proc: {
    list(sessionId: SessionId): Promise<IpcResult<ManagedProcess[]>>;
    stop(id: string): Promise<IpcResult<ProcStopResult>>;
    ignore(id: string): Promise<IpcResult<ManagedProcess | null>>;
    detail(req: ProcDetailRequest): Promise<IpcResult<ProcDetail>>;
    stopAll(sessionId: SessionId): Promise<IpcResult<ProcStopAllResult>>;
    onChanged(callback: (message: ProcPushMessage) => void): () => void;
    residualNotice(): Promise<IpcResult<boolean>>;
    outputStart(id: string): Promise<IpcResult<ProcOutputStartResult>>;
    outputStop(id: string): Promise<IpcResult<null>>;
    onOutput(callback: (message: ProcOutputPushMessage) => void): () => void;
  };
  terminal: {
    create(req: TerminalCreateRequest): Promise<IpcResult<TerminalCreateResult>>;
    input(id: string, data: string): Promise<IpcResult<null>>;
    resize(id: string, cols: number, rows: number): Promise<IpcResult<null>>;
    dispose(id: string): Promise<IpcResult<null>>;
    onOutput(callback: (message: TerminalPushMessage) => void): () => void;
  };
  fs: {
    list(dir: string): Promise<IpcResult<FsListResult>>;
    read(path: string): Promise<IpcResult<FsReadResult>>;
    /** 侧栏图片与音视频通过受限本地协议加载，IPC 仅返回元信息。 */
    preview(path: string): Promise<IpcResult<FsPreviewResult>>;
    search(dir: string, query: string): Promise<IpcResult<FsSearchHit[]>>;
    pickFile(): Promise<IpcResult<string | null>>;
    openPath(dir: string): Promise<IpcResult<null>>;
    /** 用 VS Code 打开目录；未安装时主进程返回可读错误。 */
    openInVsCode(dir: string): Promise<IpcResult<null>>;
    /** 在系统资源管理器中定位并选中路径。 */
    reveal(path: string): Promise<IpcResult<null>>;
    saveImageToDownloads(req: FsSaveImageRequest): Promise<IpcResult<FsSaveImageResult>>;
    /** 覆盖写入文本文件（侧栏就地编辑）；冲突不报错，回 `status: "conflict"`。 */
    save(req: FsSaveTextRequest): Promise<IpcResult<FsSaveTextResult>>;
    /** 订阅目录变动（引用计数 +1）；仅监听已展开目录。 */
    watch(dir: string): Promise<IpcResult<null>>;
    /** 退订目录变动（引用计数 -1）。 */
    unwatch(dir: string): Promise<IpcResult<null>>;
    /** 订阅目录变动推送（受影响目录集合）。 */
    onChanged(callback: (message: FsWatchPushMessage) => void): () => void;
    /** File → 本地绝对路径；无路径返回空串（Electron 32+ 弃用 File.path）。 */
    pathForFile(file: File): string;
  };
  git: {
    status(
      cwd: string,
      beforeTreeOid?: string,
      afterTreeOid?: string,
    ): Promise<IpcResult<GitStatusResult>>;
    diff(req: GitDiffRequest): Promise<IpcResult<GitFileDiff>>;
    snapshot(cwd: string): Promise<IpcResult<GitSnapshotResult>>;
    rollback(req: GitRollbackRequest): Promise<IpcResult<GitRollbackResult>>;
    compareSnapshot(req: GitCompareSnapshotRequest): Promise<IpcResult<GitCompareSnapshotResult>>;
    branches(cwd: string): Promise<IpcResult<GitBranchesResult>>;
    checkout(req: GitCheckoutRequest): Promise<IpcResult<GitBranchesResult>>;
    log(req: GitLogRequest): Promise<IpcResult<GitLogResponse>>;
    commitBody(cwd: string, oid: string): Promise<IpcResult<string>>;
    stage(req: GitStageRequest): Promise<IpcResult<GitWriteResult>>;
    unstage(req: GitStageRequest): Promise<IpcResult<GitWriteResult>>;
    discard(req: GitDiscardRequest): Promise<IpcResult<GitDiscardResult>>;
    commit(req: GitCommitRequest): Promise<IpcResult<GitCommitResult>>;
    pushPlan(cwd: string): Promise<IpcResult<GitPushPlan>>;
    push(req: GitPushRequest): Promise<IpcResult<GitPushResult>>;
  };
  browser: {
    respondPermission(requestId: number, allow: boolean): Promise<IpcResult<null>>;
    navigate(req: BrowserNavigateRequest): Promise<IpcResult<null>>;
    openLocalFile(req: BrowserOpenLocalFileRequest): Promise<IpcResult<null>>;
    reload(): Promise<IpcResult<null>>;
    /** 指定活跃页本次刷新成功后截图。 */
    reloadForReview(
      req: BrowserReloadForReviewRequest,
    ): Promise<IpcResult<BrowserScreenshotResult>>;
    back(): Promise<IpcResult<null>>;
    forward(): Promise<IpcResult<null>>;
    stop(): Promise<IpcResult<null>>;
    openExternal(): Promise<IpcResult<null>>;
    screenshot(): Promise<IpcResult<BrowserScreenshotResult>>;
    /** 只读当前页元信息，不截图或落盘。 */
    pageMetadata(): Promise<IpcResult<BrowserPageMetadata>>;
    pickStart(): Promise<IpcResult<null>>;
    pickStop(): Promise<IpcResult<null>>;
    setPickMode(req: BrowserPickModeRequest): Promise<IpcResult<null>>;
    inspectStyles(req: InspectorNodeRequest): Promise<IpcResult<InspectorStyleData>>;
    inspectBoxModel(req: InspectorNodeRequest): Promise<IpcResult<InspectorBoxModel>>;
    inspectDomTree(req: InspectorNodeRequest): Promise<IpcResult<InspectorDomTree>>;
    stylePatch(req: StylePatchRequest): Promise<IpcResult<StylePatchResult>>;
    stylePatchClear(req: StylePatchClearRequest): Promise<IpcResult<null>>;
    stylePatchExport(req: StylePatchExportRequest): Promise<IpcResult<StylePatchExportResult>>;
    setBounds(req: BrowserBoundsRequest): Promise<IpcResult<null>>;
    setViewport(req: BrowserViewportRequest): Promise<IpcResult<null>>;
    forceReload(): Promise<IpcResult<null>>;
    openDevTools(): Promise<IpcResult<null>>;
    setZoom(req: BrowserZoomRequest): Promise<IpcResult<null>>;
    clearCookies(): Promise<IpcResult<null>>;
    clearCache(): Promise<IpcResult<null>>;
    captureOverlayFreeze(): Promise<IpcResult<{ freeze: string | null }>>;
    setOverlaySuppressed(req: BrowserOverlaySuppressedRequest): Promise<IpcResult<null>>;
    saveScreenshot(req: BrowserSaveScreenshotRequest): Promise<IpcResult<{ path: string }>>;
    createInstance(): Promise<IpcResult<{ id: string }>>;
    closeInstance(req: BrowserCloseInstanceRequest): Promise<IpcResult<null>>;
    setActiveInstance(req: BrowserSetActiveInstanceRequest): Promise<IpcResult<null>>;
    listInstances(): Promise<IpcResult<BrowserPagesSnapshot>>;
    onOutput(callback: (message: BrowserPushMessage) => void): () => void;
  };
  extension: {
    skills(
      request: import("../shared/nativeServices").SkillsRequest,
    ): Promise<IpcResult<import("../shared/nativeServices").SkillsSnapshot>>;
    telegram(
      request: import("../shared/nativeServices").TelegramRequest,
    ): Promise<IpcResult<import("../shared/nativeServices").TelegramSnapshot>>;
    list(projectDir?: string | null): Promise<IpcResult<PiPackagesSnapshot>>;
    install(req: PiPackageInstallRequest): Promise<IpcResult<null>>;
    remove(req: PiPackageRemoveRequest): Promise<IpcResult<null>>;
    setEnabled(req: PiPackageSetEnabledRequest): Promise<IpcResult<null>>;
    setResourceEnabled(req: PiPackageSetResourceEnabledRequest): Promise<IpcResult<null>>;
    setLocalResourceEnabled(req: PiLocalResourceSetEnabledRequest): Promise<IpcResult<null>>;
    onOutput(callback: (message: ExtensionPushMessage) => void): () => void;
  };
  catalog: {
    list(projectDir?: string | null): Promise<IpcResult<ContributionCatalogSnapshot>>;
    refresh(projectDir?: string | null): Promise<IpcResult<ContributionCatalogSnapshot>>;
    onChanged(callback: (snapshot: ContributionCatalogSnapshot) => void): () => void;
  };
  runtime: {
    /** 只读全部存活会话，包含隐藏预热实例。 */
    liveSessions(): Promise<IpcResult<LiveSessionSnapshot[]>>;
    snapshot(): Promise<IpcResult<SessionRuntimeSnapshot[]>>;
    /** 上报用户正在查看的会话（docs/design/138）：该会话豁免空闲回收。 */
    noteViewing(req: RuntimeViewingRequest): Promise<IpcResult<null>>;
    onChanged(callback: (snapshot: SessionRuntimeSnapshot) => void): () => void;
  };
  worker: {
    acquire(): Promise<IpcResult<WorkerAcquireResult>>;
    release(): Promise<IpcResult<ExtensionWorkerStatus>>;
    status(): Promise<IpcResult<ExtensionWorkerStatus>>;
  };
  scheduler: {
    list(): Promise<IpcResult<SchedulerSnapshot>>;
    create(input: SchedulerTaskInput): Promise<IpcResult<ScheduledTask>>;
    update(id: string, patch: SchedulerTaskInput): Promise<IpcResult<ScheduledTask>>;
    remove(id: string): Promise<IpcResult<null>>;
    setEnabled(id: string, enabled: boolean): Promise<IpcResult<ScheduledTask>>;
    runNow(id: string): Promise<IpcResult<RunNowOutcome>>;
    onChanged(callback: (snapshot: SchedulerSnapshot) => void): () => void;
  };
  prefetch: {
    metrics(): Promise<IpcResult<PrefetchMetrics>>;
    notifyActive(req: PrefetchNotifyRequest): Promise<IpcResult<null>>;
  };
  usage: {
    /** 查询用量报表（扫描 pi 会话 JSONL 聚合；since 为 null 时统计全部历史）。 */
    query(req: UsageQuery): Promise<IpcResult<UsageReport>>;
  };
  update: {
    getVersion(): Promise<IpcResult<string>>;
    check(): Promise<IpcResult<UpdateStatus>>;
    download(): Promise<IpcResult<UpdateStatus>>;
    install(): Promise<IpcResult<null>>;
    getStatus(): Promise<IpcResult<UpdateStatus>>;
    onStatus(callback: (status: UpdateStatus) => void): () => void;
  };
  github: {
    deviceStart(): Promise<IpcResult<GitHubDeviceStart>>;
    deviceCancel(): Promise<IpcResult<null>>;
    onDeviceStatus(callback: (status: GitHubDeviceStatus) => void): () => void;
    getAuth(): Promise<IpcResult<GitHubAuthState>>;
    logout(): Promise<IpcResult<GitHubAuthState>>;
    syncPush(): Promise<IpcResult<GitHubSyncResult>>;
    syncPull(options?: { force?: boolean }): Promise<IpcResult<GitHubSyncResult>>;
    syncPreview(): Promise<IpcResult<GitHubSyncPreview>>;
  };
  view: {
    bashRuntime(
      req: import("../shared/bashWorkspace").BashJobRequest,
    ): Promise<IpcResult<import("../shared/bashWorkspace").BashJobRuntime>>;
    bashOpenLog(req: import("../shared/bashWorkspace").BashJobRequest): Promise<IpcResult<null>>;
    onOutput(callback: (message: ExtensionViewPush) => void): () => void;
    sendEvent(req: { id: string; event: ViewEvent }): Promise<IpcResult<null>>;
    reportLayout(req: { id: string; width: number; height?: number }): Promise<IpcResult<null>>;
    activateContribution(
      req: ActivateContributionRequest,
    ): Promise<IpcResult<ActivateContributionResult>>;
  };
}

declare global {
  interface Window {
    /** contextBridge 注入的 API；preload 加载失败时为 undefined，调用方需兜底。 */
    pidesk?: PideskGlobalApi;
  }
}
