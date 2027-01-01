import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { SessionStartReason } from "../../shared/contribution";
import { t } from "../../shared/i18n";
import type {
  PiAgentEvent,
  PiImageContent,
  PiModelInputModality,
  PiModelOption,
  PiQueuedMessages,
  PiSessionStats,
  PiSlashCommand,
  PromptDisposition,
  QueueIntent,
  SessionId,
  SessionRecoverySource,
  SessionSummary,
} from "../../shared/ipc";
import { isThinkingLevelId } from "../../shared/ipc";
import { runStopReason } from "../../shared/sessionRunSignals";
import type { BrowserConsoleError, BrowserContextItem } from "../services/browserService";
import { piService } from "../services/piService";
import { procService } from "../services/procService";
import { sessionService } from "../services/sessionService";
import { settingsService } from "../services/settingsService";
import { normalizeCwdKey } from "../services/slashCommandCache";
import { readSlashCommandMenu } from "../services/slashCommandMenu";
import { turnFileChangesService } from "../services/turnFileChangesService";
import { prefetchService } from "../services/workerService";
import { buildUserHistory } from "../utils/composerHistory";
import type { UserMessageImage } from "../utils/imageAttach";
import { buildPageContext } from "../utils/pageContext";
import { applyComposerAccessMode } from "./composerAccessMode";
import {
  type ComposerDraftContent,
  type ComposerDraftHandle,
  composerDraftKey,
} from "./composerDrafts";
import {
  getComposerThinkingLevel,
  THINKING_FALLBACK_LEVELS,
  useComposerStore,
} from "./composerStore";
import { createContextUsageRefresh } from "./contextUsageRefresh";
import {
  type ModelRefreshOptions,
  resolveModelThinking,
  shouldRefreshLoadedModel,
} from "./modelThinking";
import { isModeTransitioning } from "./modeTransitionBarrier";
import { useProjectStore } from "./projectStore";
import {
  applyEntries,
  applyModelContext,
  attentionKindForStopReason,
  claimFile,
  clearAttention,
  clearStartPending,
  convertQueueItem,
  createBucketsState,
  deriveRunningFiles,
  dropFileIndex,
  emptyBucket,
  ensureBucket,
  findCommandBorrowSessionId,
  getActiveBucket,
  indexFileOnly,
  isFileProcessAlive,
  isFileRunning,
  loadMessagesIntoBucket,
  moveQueueItem,
  patchBucket,
  removeQueueItem,
  type SessionAttentionKind,
  type SessionBucketsState,
  type SessionPhase,
  sameQueue,
  setActiveKey,
  setAttention,
} from "./sessionBuckets";
import { notifySessionRuntimeContext } from "./sessionContextBridge";
import { type PendingSend, SessionPendingSends } from "./sessionPendingSends";
import {
  type QueuedMessage,
  type QueuedMessagePayloads,
  restoreQueuedMessages,
  SessionQueuePayloads,
  withQueueIntent,
} from "./sessionQueuePayloads";
import { lastUserRetryPayload } from "./sessionRetryPayload";
import type { SessionEntry } from "./sessionTranscript";
import { type PageId, useUiStore } from "./uiStore";
import { useRuntimeReconciliation } from "./useRuntimeReconciliation";

interface SessionPromptContext {
  items?: BrowserContextItem[];
  consoleErrors?: BrowserConsoleError[];
  images?: PiImageContent[];
  displayImages?: UserMessageImage[];
  /** 仅窗口内保留，用于排队消息撤回编辑，不进入 IPC 或 prompt。 */
  draft?: ComposerDraftContent;
}

/** 低频会话元数据与动作：侧栏、标题、输入栏、run 头按钮等；不订阅 entries。 */
interface SessionMetaValue {
  /** Bind a voice result to its original session, including a manually started empty session. */
  bindVoiceDraft: (sessionId: string) => import("./composerDrafts").ComposerDraftHandle;
  phase: SessionPhase;
  /** 当前 active 桶的运行时 SessionId；空态为 null。 */
  activeSessionId: SessionId | null;
  /** 全部 pi 会话历史（含各会话工作目录，侧边栏按项目分组展示）。 */
  allSessions: SessionSummary[];
  /** 活动会话对应的 JSONL 文件（恢复历史会话时非空）。 */
  activeSessionFile: string | null;
  /** Explicit navigation revision, including reopening the same session. */
  navigationRevision: number;
  /** Read the synchronous revision before accepting an asynchronous navigation result. */
  readNavigationRevision: () => number;
  /**
   * 会话文件 → 待读标记（侧栏状态图标；docs/design/82）。
   * done / error 由 run 收口写入，unread 由行菜单写入；获得焦点即清。
   */
  attentionFiles: ReadonlyMap<string, SessionAttentionKind>;
  /** 运行中的会话 JSONL 集合（侧栏多旋转）。 */
  runningFiles: ReadonlySet<string>;
  /** 在工作区内置顶的会话文件（数组顺序即置顶顺序）；条目固定在其所属列表最前。 */
  pinnedFiles: string[];
  /** 全局置顶的会话文件（数组顺序即置顶顺序）；从原分组提出，固定展示在侧栏「置顶」分区（docs/design/45）。 */
  globalPinnedFiles: string[];
  /** 已归档的会话（JSONL 绝对路径 → 归档时间 Unix ms）；侧栏主列表不展示，管理入口在设置页（docs/design/32）。 */
  archivedFiles: Record<string, number>;
  /**
   * 项目分组内未置顶会话的手动顺序（项目 id → JSONL 路径数组；docs/design/109）。
   * 未登记的分组保持时间倒序；置顶会话不受影响。
   */
  sessionOrder: Readonly<Record<string, string[]>>;
  /** 写入某个项目分组的手动顺序（拖拽落位 / 行菜单上移下移）。 */
  setSessionOrder: (groupKey: string, files: string[]) => void;
  /** 主进程当前 active 会话是否有存活 pi 进程。 */
  processAlive: boolean;
  /** 存活 pi 进程的会话数（含后台 Tab）；> 0 表示存在任意活跃会话。 */
  liveSessionCount: number;
  /** 切换目标 JSONL 文件；null 表示无进行中的切换（仅 active）。 */
  switchingTo: string | null;
  /** 历史是否已从磁盘/缓存装载（仅 active）。 */
  transcriptReady: boolean;
  /** active 桶冷启动进行中（send 触发的 spawn 未 settle；PiColdStartBar 驱动源）。 */
  startPending: boolean;
  /** pi 配置 / 会话生效的模型展示。 */
  modelLabel: string;
  /** 当前模型 provider（输入栏模型芯片品牌图标）；未知为 null。 */
  modelProvider: string | null;
  /** 当前模型 id（输入栏模型芯片品牌图标）；未知为 null。 */
  modelId: string | null;
  /** 当前模型输入模态（null = 未知，不拦附图）。 */
  modelInput: PiModelInputModality[] | null;
  /** 当前会话正在压缩；独立于 agent 轮次，停止入口仍保持可用。 */
  compacting: boolean;
  /** 当前会话生效的工作目录。 */
  sessionWorkingDir: string | null;
  /** 当前会话首条非空用户消息（标题回退用）。 */
  firstUserText: string | null;
  /**
   * 读取任意会话桶里最新一条非空用户消息（压成单行）；桶不存在或无用户消息时返回 null。
   * 走 ref 直读，订阅者（toast 标题解析）不会因流式 delta 每帧重算。
   */
  readLastUserText: (sessionId: SessionId | null) => string | null;
  /** 按需启动会话（不改 phase），供模型等操作预热。 */
  ensureSession: (reason?: SessionStartReason) => Promise<SessionId | null>;
  /**
   * 拉取 pi 斜杠命令（docs/会话进程懒加载方案 §5.2）：active 存活走自身实例；
   * 冷桶借用同 cwd 存活实例或命中缓存；未命中只读静态目录，不启动进程。
   */
  getSlashCommands: () => Promise<PiSlashCommand[]>;
  /** 新建任务：新建空桶并设为 active，**不杀**其它会话进程（Ctrl+N）。 */
  newSession: () => void;
  togglePin: (file: string) => void;
  /** 全局置顶开关（docs/design/45）：置顶条目从原分组提出，进入侧栏顶部「置顶」分区。 */
  toggleGlobalPin: (file: string) => void;
  /** 手动标记会话未读（行菜单）；已浏览会话由既有的清除副作用消化。 */
  markSessionUnread: (file: string) => void;
  /** 归档会话：JSONL 保留；有存活实例先结束，active 让位，置顶联动清除（docs/design/32）。 */
  archiveSession: (file: string) => void;
  /** 取消归档：会话回到侧栏主列表（设置页归档面板「恢复」用）。 */
  unarchiveSession: (file: string) => void;
  renameSession: (file: string, title: string) => void;
  /** 移除历史会话（回收站）：若 file 有存活实例则先 dispose 再删文件。 */
  removeSession: (file: string) => Promise<void>;
  /**
   * 侧栏「结束进程」：dispose 该 file 对应实例，JSONL 保留。
   * keepBackground=true 时保留后台进程登记（不 stopAll）。
   */
  endSessionProcess: (file: string, opts?: { keepBackground?: boolean }) => void;
  /** 该 file 是否有存活 pi 实例（行菜单「结束进程」可见性）。 */
  isFileProcessAlive: (file: string) => boolean;
  /** 该 file 是否正在 running（确认文案用）。 */
  isFileRunning: (file: string) => boolean;
  /**
   * 提交用户输入。返回 pi 的受理结果；失败/被门禁拦下返回 null。
   * 运行中默认作为「稍后」排队；`/steer <内容>` 由输入栏解析为「插话」。
   */
  send: (
    text: string,
    context?: SessionPromptContext,
    intent?: QueueIntent,
  ) => Promise<PromptDisposition | null>;
  /** 停止：队列非空时先取回完整草稿，再 abort active 实例。 */
  stop: () => void;
  canRetryLastUser: boolean;
  retryLastUserMessage: () => Promise<void>;
  /**
   * 输入栏 ↑ / ↓ 历史召回的读数：当前会话的用户输入，最新在前、重复只留最近一次。
   * 按键时即时读桶，不做订阅——流式 delta 每帧换 entries，订阅会把整个输入栏重渲染。
   */
  readUserHistory: () => string[];
  addSnapshot: (snapshot: { base64: string; url: string }) => void;
  /** 恢复 / 切换历史会话（setActive + 读盘展示；无进程不 spawn，发送才拉起）。 */
  openSessionFile: (file: string, cwd?: string) => Promise<void>;
  /** 原目录缺失时仍可阅读，用户选择目标项目后才能继续。 */
  recoverySource: SessionRecoverySource | null;
  recoverToProject: (projectId: string, projectDir: string) => Promise<void>;
  /** 侧栏历史重扫（定时任务派发新会话等主进程侧落盘变化的外部刷新入口）。 */
  refreshSidebarSessions: () => Promise<void>;
  /** 运行时 SessionId → JSONL 路径（桌面通知点击回跳，docs/design/24）。 */
  getSessionFileById: (sessionId: string) => string | null;
  /** JSONL 路径 → 运行时 SessionId（后台进程归属查询用）。 */
  getSessionIdForFile: (file: string) => SessionId | null;
  refreshModelState: (options?: ModelRefreshOptions) => Promise<void>;
  /** 立即拉取上下文用量；消息完成另走合并调度，不轮询流式增量。 */
  refreshContextUsage: (sessionId?: SessionId) => Promise<void>;
}

/** 高频会话文档流：仅 SessionView / 相关条目组件订阅（active 桶）。 */
interface SessionTranscriptValue {
  entries: SessionEntry[];
}

/** 独立用量订阅：统计刷新只更新用量入口与浮窗，不唤醒输入编辑器和侧栏。 */
interface SessionContextUsageValue {
  entries: SessionEntry[];
  sessionStats: PiSessionStats | null;
  contextWindow: number | null;
  autoCompactionEnabled: boolean;
}

/**
 * 会话队列：只在快照真正变化时换引用。
 * 队列动作是用户触发的突发（重排会连清带排产生一串 queue_update），
 * 放进低频 meta 会让每个 meta 消费方跟着重渲染，单开一条 context 只唤 QueueTray。
 */
interface SessionQueueValue {
  /** active 桶的 pi 队列快照（插话 / 稍后）。 */
  queue: PiQueuedMessages;
  /** 正在执行 clear_queue 重写（单条动作的瞬态空快照不算最后一条离开）。 */
  queueClearing: boolean;
  /** 编辑：全清后取回该条完整草稿到主输入栏，其余按原序重新排队。 */
  takeBackQueuedItem: (kind: QueueIntent, index: number, source: string) => Promise<boolean>;
  /** 删除：全清后移除该条，不回填输入栏。 */
  discardQueuedItem: (kind: QueueIntent, index: number, source: string) => Promise<boolean>;
  /** 插话 ⇄ 稍后：全清后移到另一队列末尾。 */
  convertQueuedItem: (kind: QueueIntent, index: number, source: string) => Promise<boolean>;
  /** 同种类内换位（拖动 / 键盘）；`to` 是移除后的最终下标。 */
  moveQueuedItem: (kind: QueueIntent, from: number, to: number, source: string) => Promise<boolean>;
}

/** 队列重排结果：removed 保留目标条的完整载荷（排序动作为 null）。 */
type QueueRewrite = (
  cleared: QueuedMessagePayloads,
) => (QueuedMessagePayloads & { removed: QueuedMessage | null }) | null;

/** 无队列时的稳定空快照（避免队列 context 每次渲染换引用）。 */
const EMPTY_QUEUE: PiQueuedMessages = { steering: [], followUp: [] };
const EMPTY_USAGE_ENTRIES: SessionEntry[] = [];

const SessionMetaContext = createContext<SessionMetaValue | null>(null);
const SessionTranscriptContext = createContext<SessionTranscriptValue | null>(null);
const SessionContextUsageContext = createContext<SessionContextUsageValue | null>(null);
const SessionQueueContext = createContext<SessionQueueValue | null>(null);

type BucketsAction =
  | { type: "replace"; state: SessionBucketsState }
  | { type: "setState"; fn: (prev: SessionBucketsState) => SessionBucketsState };

type StartBucketOpts = {
  sessionFile?: string;
  cwd?: string;
  makeActive?: boolean;
  reason?: SessionStartReason;
};

function bucketsReducer(state: SessionBucketsState, action: BucketsAction): SessionBucketsState {
  if (action.type === "replace") return action.state;
  return action.fn(state);
}

function newLocalSessionId(): SessionId {
  return `sess_ui_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
}

/** 待用新会话 id（docs/design/44 A2）：带 cwd 绑定，跨项目即作废。 */
type PendingNewChatRef = { current: { cwd: string | null; id: SessionId } | null };

/** 消费待用新会话 id：cwd 不匹配则丢弃（预热实例由主进程 hint 清理）。 */
function takePendingNewChat(ref: PendingNewChatRef, cwd: string | null): SessionId | null {
  const pending = ref.current;
  ref.current = null;
  return pending && pending.cwd === cwd ? pending.id : null;
}

/** 尚未落盘 JSONL 的会话在侧栏用的占位 file key。 */
const PENDING_FILE_PREFIX = "pending:";

function pendingFileKey(sessionId: SessionId): string {
  return `${PENDING_FILE_PREFIX}${sessionId}`;
}

/** 是否为尚未落盘的占位会话行（侧栏乐观插入）；导出供 UI 层做菜单可见性判定。 */
export function isPendingFile(file: string): boolean {
  return file.startsWith(PENDING_FILE_PREFIX);
}

function sessionIdFromPendingFile(file: string): SessionId | null {
  return isPendingFile(file) ? file.slice(PENDING_FILE_PREFIX.length) : null;
}

function firstUserTextOf(entries: SessionEntry[]): string | null {
  for (const entry of entries) {
    if (entry.kind === "user" && entry.text.trim()) {
      return entry.text.replace(/\s+/g, " ").trim();
    }
  }
  return null;
}

function lastUserTextOf(entries: SessionEntry[]): string | null {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry.kind === "user" && entry.text.trim()) {
      return entry.text.replace(/\s+/g, " ").trim();
    }
  }
  return null;
}

/**
 * 磁盘历史 + 未落盘会话的乐观侧栏条目。
 * 新会话在 pi 写出 JSONL 前也要能立刻出现在左侧列表。
 * 注意：sessionFile 为 pending: 占位时仍视为「未落盘」。
 * `pendingRows` 是发送瞬间登记的乐观行（按 sessionId）：冷启动期间桶还没有
 * 用户消息、也还没 running，只有它能撑住这一行，否则侧栏的乐观行会被
 * 桶变更后的重算冲掉，要等进程起完才出现。
 */
export function mergeSessionLists(
  disk: SessionSummary[],
  buckets: ReadonlyMap<
    SessionId,
    {
      sessionId: SessionId;
      sessionFile: string | null;
      cwd: string | null;
      entries: SessionEntry[];
      processAlive: boolean;
      phase: SessionPhase;
    }
  >,
  pendingNames?: ReadonlyMap<string, string | null>,
  pendingRows?: ReadonlyMap<SessionId, SessionSummary>,
): SessionSummary[] {
  const pending: SessionSummary[] = [];
  for (const bucket of buckets.values()) {
    const realFile =
      bucket.sessionFile && !isPendingFile(bucket.sessionFile) ? bucket.sessionFile : null;
    if (realFile) continue;
    const seed = pendingRows?.get(bucket.sessionId) ?? null;
    const firstUser = firstUserTextOf(bucket.entries) ?? seed?.firstUserMessage ?? null;
    const interesting =
      Boolean(firstUser) ||
      bucket.processAlive ||
      bucket.phase === "running" ||
      Boolean(bucket.sessionFile && isPendingFile(bucket.sessionFile)) ||
      seed != null;
    if (!interesting) continue;
    const file =
      bucket.sessionFile && isPendingFile(bucket.sessionFile)
        ? bucket.sessionFile
        : pendingFileKey(bucket.sessionId);
    const now = Date.now();
    pending.push({
      file,
      id: bucket.sessionId,
      startedAt: seed?.startedAt ?? now,
      updatedAt: seed?.updatedAt ?? now,
      firstUserMessage: firstUser ?? "新会话",
      sessionName: pendingNames?.get(file) ?? null,
      cwd: bucket.cwd,
    });
  }
  if (pending.length === 0) return disk;
  return [...pending, ...disk].sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * 从磁盘 diff 里挑出本会话新建的 JSONL（claim 判定纯逻辑，便于单测）。
 * 首条用户消息能精确对应（两侧都归一化空白）时优先精确匹配：
 * 两个新会话的 JSONL 几乎同时落盘时，先认领的桶按 startedAt 抢「最新」会拿错文件；
 * 无匹配时回退「最新优先」（created 已按 startedAt 降序，即原行为）。
 */
export function pickClaimedFile(
  created: SessionSummary[],
  taken: ReadonlySet<string>,
  firstUserText: string | null,
): string | null {
  const free = created.filter((s) => !taken.has(s.file) && !isPendingFile(s.file));
  if (free.length === 0) return null;
  if (firstUserText) {
    const hit = free.find(
      (s) =>
        s.firstUserMessage != null &&
        s.firstUserMessage.replace(/\s+/g, " ").trim() === firstUserText,
    );
    if (hit) return hit.file;
  }
  return free[0]?.file ?? null;
}

/** 会话状态（多实例并行 + 单 active，docs/多会话并行架构方案 Phase B）。 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const { currentProject, selectProject, readSelectedProjectId, revealProjectFolders } =
    useProjectStore();
  const { page, navigate, showToast } = useUiStore();
  const { syncThinkingState, drafts } = useComposerStore();
  const [bucketsState, dispatchBuckets] = useReducer(bucketsReducer, undefined, createBucketsState);
  const [allSessions, setAllSessions] = useState<SessionSummary[]>([]);
  const [pinnedFiles, setPinnedFiles] = useState<string[]>([]);
  const [globalPinnedFiles, setGlobalPinnedFiles] = useState<string[]>([]);
  const [archivedFiles, setArchivedFiles] = useState<Record<string, number>>({});
  const [sessionOrder, setSessionOrderState] = useState<Record<string, string[]>>({});
  const sessionOrderRef = useRef<Record<string, string[]>>({});
  sessionOrderRef.current = sessionOrder;
  const [modelLabel, setModelLabel] = useState("pi");
  const [modelProvider, setModelProvider] = useState<string | null>(null);
  const [modelId, setModelId] = useState<string | null>(null);
  const [modelInput, setModelInput] = useState<PiModelInputModality[] | null>(null);
  const [switchingToFile, setSwitchingToFile] = useState<string | null>(null);

  const bucketsStateRef = useRef(bucketsState);
  bucketsStateRef.current = bucketsState;
  const pageRef = useRef<PageId>("session");
  pageRef.current = page;
  /** 本 run 最近一次 assistant stopReason（agent_settled 据此区分完成/失败）。 */
  const lastStopReasonsRef = useRef(new Map<SessionId, string>());
  const allSessionsRef = useRef<SessionSummary[]>([]);
  /** 未落盘会话的名字（pending key → name）；认领真实文件后随 pi JSONL 走。 */
  const pendingNamesRef = useRef<Map<string, string | null>>(new Map());
  /**
   * 发送瞬间登记的乐观侧栏行（sessionId → 摘要）。
   * 桶侧要等冷启动返回、乐观气泡落桶才「有趣」，中间任何一次侧重算都会把行冲掉，
   * 所以这一行必须有独立于桶 state 的登记；认领到真实 JSONL 或启动失败时撤销。
   */
  const pendingRowsRef = useRef<Map<SessionId, SessionSummary>>(new Map());
  const cwdRef = useRef<string | undefined>(undefined);
  cwdRef.current = currentProject?.dir;
  /** 高频动作只读 ref，避免 useCallback 依赖桶 state 导致闭包过期。 */
  const activeKeyRef = useRef<SessionId | null>(null);
  activeKeyRef.current = bucketsState.activeKey;
  const activeIntentRef = useRef(0);
  const [navigationRevision, setNavigationRevision] = useState(0);
  const [recoverySource, setRecoverySource] = useState<SessionRecoverySource | null>(null);
  const readNavigationRevision = useCallback(() => activeIntentRef.current, []);
  /** 待用新会话 id（docs/design/44 A2）：点击"新建会话"即对它预热，发送时消费。 */
  const pendingNewChatRef = useRef<{ cwd: string | null; id: SessionId } | null>(null);
  /** 在途的单条队列动作：stop 等它落定再 abort，避免重排的消息在停止后开新一轮。 */
  const queueActionInFlightRef = useRef<Promise<boolean> | null>(null);
  /**
   * 正在执行「停止 = 取回队列再 abort」的层数：期间拒绝新的队列动作，
   * 否则 clear_queue 与重排交错，取回文本后 stop 的 abort 又让重排消息开了新一轮。
   */
  const queueStopsRef = useRef(0);
  const queuePayloads = useRef(new SessionQueuePayloads());
  const pendingSends = useRef(new SessionPendingSends());

  const activeBucket = getActiveBucket(bucketsState);
  const phase = activeBucket?.phase ?? "empty";
  const processAlive = activeBucket?.processAlive ?? false;
  const transcriptReady = activeBucket?.transcriptReady ?? false;
  const startPending = activeBucket?.startPending ?? false;
  /** 侧栏选中态：未落盘时用 pending key，保证乐观历史行能高亮。 */
  const activeSessionFile =
    activeBucket?.sessionFile && !isPendingFile(activeBucket.sessionFile)
      ? activeBucket.sessionFile
      : activeBucket &&
          (activeBucket.processAlive ||
            activeBucket.phase === "running" ||
            activeBucket.entries.some((e) => e.kind === "user"))
        ? (activeBucket.sessionFile ?? pendingFileKey(activeBucket.sessionId))
        : null;
  const sessionWorkingDir = activeBucket?.cwd ?? currentProject?.dir ?? null;

  /**
   * 生成中的文件集合只随 agent_start / agent_settled 这类阶段边界变化，
   * 但流式 delta 每帧都会改 bucketsState。保留内容相同的旧集合，
   * meta context 才不会每帧换身份、把整个侧栏列表拖进重渲染。
   */
  const runningFilesRef = useRef<ReadonlySet<string>>(new Set());
  const runningFiles = useMemo(() => {
    const next = deriveRunningFiles(bucketsState);
    const prev = runningFilesRef.current;
    if (next.size === prev.size && [...next].every((file) => prev.has(file))) return prev;
    runningFilesRef.current = next;
    return next;
  }, [bucketsState]);

  // runningFiles 只含生成中的会话；存活但空闲的进程是 processAlive && phase === "idle"，
  // 不在内。MCP 面板的重载 / /mcp 动作面向所有活跃会话（主进程回退到任一存活实例），
  // 前置判定用进程存活口径而不是 active 桶。
  const liveSessionCount = useMemo(() => {
    let count = 0;
    for (const bucket of bucketsState.buckets.values()) {
      if (bucket.processAlive) count += 1;
    }
    return count;
  }, [bucketsState]);

  const setState = useCallback((fn: (prev: SessionBucketsState) => SessionBucketsState) => {
    dispatchBuckets({ type: "setState", fn });
  }, []);
  useRuntimeReconciliation(setState);

  /** active 切换：绑定 sessionService 当前 id（进程绑定型 IPC 路由用）。 */
  const bindActive = useCallback((id: SessionId | null) => {
    activeIntentRef.current += 1;
    setNavigationRevision(activeIntentRef.current);
    setRecoverySource(null);
    sessionService.bindActiveSession(id);
    activeKeyRef.current = id;
  }, []);

  // 首页换项目后，旧项目预启动的空实例不能承接新项目的提示词。
  useEffect(() => {
    const id = activeKeyRef.current;
    const bucket = id ? bucketsStateRef.current.buckets.get(id) : undefined;
    if (
      !id ||
      bucket?.phase !== "empty" ||
      normalizeCwdKey(bucket.cwd) === normalizeCwdKey(currentProject?.dir ?? null)
    )
      return;
    setState((prev) => (prev.activeKey === id ? setActiveKey(prev, null) : prev));
    bindActive(null);
  }, [currentProject?.dir, bindActive, setState]);

  /** 磁盘 listAll 最近一次结果（claim diff 用）；侧栏展示 = disk + pending 合并。 */
  const diskSessionsRef = useRef<SessionSummary[]>([]);
  const refreshTimerRef = useRef<number | null>(null);

  /**
   * 侧栏行 = 磁盘 + 未落盘桶（含发送瞬间登记的乐观行）。
   * 桶已经不在了（进程结束 / 迁移）就撤销登记，避免留下没有归属的行。
   */
  const buildSidebarRows = useCallback((disk: SessionSummary[]): SessionSummary[] => {
    const buckets = bucketsStateRef.current.buckets;
    for (const sessionId of pendingRowsRef.current.keys()) {
      if (!buckets.has(sessionId)) pendingRowsRef.current.delete(sessionId);
    }
    return mergeSessionLists(disk, buckets, pendingNamesRef.current, pendingRowsRef.current);
  }, []);

  const applyDiskSessions = useCallback(
    (disk: SessionSummary[]): SessionSummary[] => {
      diskSessionsRef.current = disk;
      allSessionsRef.current = disk;
      setAllSessions(buildSidebarRows(disk));
      return disk;
    },
    [buildSidebarRows],
  );

  /**
   * 单个会话改名：真实文件同时改磁盘快照（否则下一次 rematerialize 会把名字冲掉）；
   * pending 行记在 map 里，认领 JSONL 后以磁盘为准。
   */
  const applySessionName = useCallback((file: string, name: string | null): void => {
    if (isPendingFile(file)) pendingNamesRef.current.set(file, name);
    const patch = (list: SessionSummary[]): SessionSummary[] =>
      list.map((session) => (session.file === file ? { ...session, sessionName: name } : session));
    setAllSessions((prev) => patch(prev));
    allSessionsRef.current = patch(allSessionsRef.current);
    if (!isPendingFile(file)) {
      diskSessionsRef.current = patch(diskSessionsRef.current);
    }
  }, []);

  /** 桶状态变化后重算侧栏（不发起 listAll）。 */
  const rematerializeSidebar = useCallback((): void => {
    setAllSessions(buildSidebarRows(diskSessionsRef.current));
  }, [buildSidebarRows]);

  /**
   * 桶提交后再刷新侧栏。
   * setState 是异步的：同 tick 里 bucketsStateRef 仍是旧值，
   * 必须等 React 提交（本 effect）再 merge，否则乐观历史永远出不来。
   */
  const sidebarSyncKey = useMemo(() => {
    const parts: string[] = [];
    for (const b of bucketsState.buckets.values()) {
      const first = firstUserTextOf(b.entries);
      parts.push(
        [
          b.sessionId,
          b.sessionFile ?? "",
          b.processAlive ? "1" : "0",
          b.phase,
          first ? "1" : "0",
          String(b.entries.length),
        ].join(":"),
      );
    }
    return parts.sort().join("|");
  }, [bucketsState]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: sidebarSyncKey 作为桶变更触发器，不在闭包内读取
  useEffect(() => {
    rematerializeSidebar();
  }, [sidebarSyncKey, rematerializeSidebar]);

  /** 同步写入一条 pending 摘要（发送瞬间，不依赖 bucket 提交）。 */
  const upsertPendingSummary = useCallback(
    (sessionId: SessionId, text: string, cwd: string | null): void => {
      const file = pendingFileKey(sessionId);
      const summary: SessionSummary = {
        file,
        id: sessionId,
        startedAt: Date.now(),
        updatedAt: Date.now(),
        firstUserMessage: text.replace(/\s+/g, " ").trim() || "新会话",
        sessionName: pendingNamesRef.current.get(file) ?? null,
        cwd,
      };
      setAllSessions((prev) => [summary, ...prev.filter((s) => s.file !== file)]);
      pendingRowsRef.current.set(sessionId, summary);
    },
    [],
  );

  /** 回收预插的 pending 行（start 失败时），避免孤儿占位；下次 merge 本也会自然清掉。 */
  const dropPendingSummary = useCallback((sessionId: SessionId): void => {
    const file = pendingFileKey(sessionId);
    pendingNamesRef.current.delete(file);
    pendingRowsRef.current.delete(sessionId);
    setAllSessions((prev) => prev.filter((s) => s.file !== file));
  }, []);

  const loadSessions = useCallback(async (): Promise<SessionSummary[]> => {
    const disk = await sessionService.listAll();
    return applyDiskSessions(disk);
  }, [applyDiskSessions]);

  /** 侧栏刷新：短防抖，避免高频 agent 事件打爆 listAll。 */
  const refreshSessions = useCallback(async (): Promise<void> => {
    if (refreshTimerRef.current != null) return;
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      void loadSessions();
    }, 120);
  }, [loadSessions]);

  /**
   * 为指定会话认领 JSONL 文件（**不得**用 active file 顶替后台会话）。
   * 并发 agent_start 时对 claim 做串行队列，避免两个无 file 桶抢同一条 diff。
   */
  const claimQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const claimSessionFile = useCallback(
    async (sessionId: SessionId): Promise<string | null> => {
      const run = async (): Promise<string | null> => {
        const current = bucketsStateRef.current.buckets.get(sessionId);
        if (current?.sessionFile) {
          sessionService.bindFileChanges(sessionId, current.sessionFile);
          return current.sessionFile;
        }
        const before = diskSessionsRef.current;
        const sessions = await loadSessions();
        const now = bucketsStateRef.current.buckets.get(sessionId);
        if (now?.sessionFile) return now.sessionFile;
        const known = new Set(before.map((s) => s.file));
        const created = sessions
          .filter((s) => !known.has(s.file))
          .sort((a, b) => b.startedAt - a.startedAt);
        const taken = new Set(
          [...bucketsStateRef.current.fileIndex.keys()].concat(
            [...bucketsStateRef.current.buckets.values()]
              .map((b) => b.sessionFile)
              .filter((f): f is string => f != null),
          ),
        );
        const bucket = bucketsStateRef.current.buckets.get(sessionId);
        const claimed = pickClaimedFile(created, taken, firstUserTextOf(bucket?.entries ?? []));
        if (claimed) {
          sessionService.bindFileChanges(sessionId, claimed);
          setState((prev) => {
            let next = claimFile(prev, sessionId, claimed);
            next = dropFileIndex(next, pendingFileKey(sessionId));
            return next;
          });
          // 磁盘列表乐观合并，侧栏立刻从 pending 换成真实文件
          const pendingKey = pendingFileKey(sessionId);
          const pendingName = pendingNamesRef.current.get(pendingKey) ?? null;
          const diskMatch = sessions.find((s) => s.file === claimed);
          pendingNamesRef.current.delete(pendingKey);
          pendingRowsRef.current.delete(sessionId);
          const optimistic: SessionSummary = {
            file: claimed,
            id: sessionId,
            startedAt: Date.now(),
            updatedAt: Date.now(),
            firstUserMessage: firstUserTextOf(bucket?.entries ?? []),
            sessionName: diskMatch?.sessionName ?? pendingName,
            cwd: bucket?.cwd ?? null,
          };
          diskSessionsRef.current = [
            optimistic,
            ...diskSessionsRef.current.filter((s) => s.file !== claimed),
          ];
          allSessionsRef.current = diskSessionsRef.current;
          rematerializeSidebar();
        } else {
          rematerializeSidebar();
        }
        return claimed;
      };
      const task = claimQueueRef.current.then(run, run);
      claimQueueRef.current = task.catch(() => undefined);
      return task;
    },
    [loadSessions, rematerializeSidebar, setState],
  );

  /** 发送后立刻在侧栏出现，并轮询认领 JSONL（不等整轮收口）。 */
  const scheduleClaim = useCallback(
    (sessionId: SessionId): void => {
      const delays = [250, 600, 1200, 2500, 5000];
      let i = 0;
      const tick = (): void => {
        void claimSessionFile(sessionId).then((file) => {
          rematerializeSidebar();
          if (file) return;
          if (i < delays.length) {
            const delay = delays[i];
            i += 1;
            window.setTimeout(tick, delay);
          }
        });
      };
      window.setTimeout(tick, 150);
    },
    [claimSessionFile, rematerializeSidebar],
  );

  const contextUsageRefresh = useMemo(
    () =>
      createContextUsageRefresh(sessionService.getStats, (id, stats) => {
        setState((prev) => {
          const bucket = prev.buckets.get(id);
          if (!bucket) return prev;
          return patchBucket(prev, id, {
            sessionStats: stats,
            contextWindow: stats.contextUsage?.contextWindow ?? bucket.contextWindow,
          });
        });
      }),
    [setState],
  );

  useEffect(() => () => contextUsageRefresh.clear(), [contextUsageRefresh]);

  /** 手动操作、切会话与收口立即刷新；同会话在途请求完成后补读。 */
  const refreshContextUsage = useCallback(
    async (sessionId?: SessionId): Promise<void> => {
      const id = sessionId ?? activeKeyRef.current;
      if (id) await contextUsageRefresh.refresh(id);
    },
    [contextUsageRefresh],
  );

  /** 模型状态请求序号：冷启动「补发档位 → 再刷新」与切会话并发时只认最后一次。 */
  const modelStateSeqRef = useRef(0);

  const modelCatalog = useRef<readonly PiModelOption[]>([]);
  const loadedModels = useRef(new Map<SessionId, string>());
  const refreshModelState = useCallback(
    async (options?: ModelRefreshOptions): Promise<void> => {
      const seq = ++modelStateSeqRef.current;
      const id = activeKeyRef.current;
      const stale = () => seq !== modelStateSeqRef.current || id !== activeKeyRef.current;
      const state = id ? await sessionService.getModelState(id) : null;
      if (stale()) return;
      const info = state?.modelLabel ? null : await piService.info();
      if (stale() || (!state?.modelLabel && !info)) return;
      const provider = state?.modelProvider ?? info?.provider ?? null;
      const model = state?.modelId ?? info?.model ?? null;
      const prefix = provider ? `${provider}/` : "";
      const suffix = info?.thinkingLevel ? `:${info.thinkingLevel}` : "";
      setModelLabel(state?.modelLabel ?? (model ? `${prefix}${model}${suffix}` : "pi"));
      setModelProvider(provider);
      setModelId(model);
      setModelInput(state?.modelInput ?? null);
      if (id && state) {
        const bucket = bucketsStateRef.current.buckets.get(id);
        const contextChanged = bucket?.contextWindow !== (state.contextWindow ?? null);
        if (contextChanged) contextUsageRefresh.cancel(id);
        setState((prev) => applyModelContext(prev, id, state));
        if (contextChanged && bucket?.processAlive) void refreshContextUsage(id);
      }
      if (options?.catalog) modelCatalog.current = options.catalog;
      const current = (item: PiModelOption) => item.provider === provider && item.modelId === model;
      let option = modelCatalog.current.find(current);
      if (
        options?.probe &&
        provider &&
        model &&
        !state?.availableThinkingLevels.length &&
        !option?.availableThinkingLevels?.length
      ) {
        const list = await sessionService.getModels({ sessionId: id ?? undefined }).catch(() => []);
        if (stale()) return;
        modelCatalog.current = list;
        option = list.find(current);
      }
      const { level, levels } = resolveModelThinking(
        state,
        option,
        getComposerThinkingLevel(),
        THINKING_FALLBACK_LEVELS,
      );
      syncThinkingState(level, levels);
    },
    [contextUsageRefresh, refreshContextUsage, setState, syncThinkingState],
  );

  /**
   * 启动 / 复用实例。同 file 复用时主进程返回既有 SessionId，不 spawn 第二个。
   * 不同 file 可并行 start；**不再**用全局 startSeq 取消另一次 spawn。
   */
  /** start 成功后的 file → sessionId 缓存（reload 后 fileIndex 为空时用于 dispose/remove）。 */
  const sessionIdByFileRef = useRef(new Map<string, SessionId>());

  const runStartBucket = useCallback(
    async (bucketId: SessionId, opts: StartBucketOpts): Promise<SessionId | null> => {
      const activeAtStart = activeKeyRef.current;
      const intentAtStart = activeIntentRef.current;
      const cwdAtStart = cwdRef.current;
      setState((prev) =>
        patchBucket(prev, bucketId, {
          sessionFile: opts.sessionFile ?? prev.buckets.get(bucketId)?.sessionFile ?? null,
          cwd: opts.cwd ?? prev.buckets.get(bucketId)?.cwd ?? null,
        }),
      );
      try {
        // 传入 bucketId：新 spawn 时 PIDESK_VIEW_SESSION = 渲染层桶 id，与 active 对齐。
        // 同 file 复用时主进程仍返回既有权威 id，下方 remap。
        const id = await sessionService.start({
          sessionId: bucketId,
          cwd: opts.cwd,
          sessionFile: opts.sessionFile,
          reason: opts.reason ?? "send",
        });
        if (opts.sessionFile) sessionIdByFileRef.current.set(opts.sessionFile, id);
        if (id !== bucketId) {
          pendingSends.current.remap(bucketId, id);
          drafts.move(composerDraftKey(bucketId, null), composerDraftKey(id, null));
          // 临时桶换成权威 id 时，pending 行上的名字跟着换 key，别留在旧 id 下
          const from = pendingFileKey(bucketId);
          const to = pendingFileKey(id);
          if (pendingNamesRef.current.has(from)) {
            if (!pendingNamesRef.current.has(to)) {
              pendingNamesRef.current.set(to, pendingNamesRef.current.get(from) ?? null);
            }
            pendingNamesRef.current.delete(from);
          }
        }
        const shouldActivate =
          opts.makeActive !== false &&
          activeKeyRef.current === activeAtStart &&
          activeIntentRef.current === intentAtStart &&
          (activeAtStart !== null || cwdAtStart === cwdRef.current);
        setState((prev) => {
          let next = prev;
          if (id !== bucketId) {
            // 权威 id 与临时桶不同：迁移到权威 id，保留 transcript / switchId
            const src = prev.buckets.get(bucketId);
            if (src && !prev.buckets.has(id)) {
              const buckets = new Map(prev.buckets);
              buckets.delete(bucketId);
              buckets.set(
                id,
                emptyBucket(id, {
                  processAlive: true,
                  phase: src.phase === "running" ? "running" : "idle",
                  compacting: src.compacting,
                  sessionFile: opts.sessionFile ?? src.sessionFile,
                  cwd: opts.cwd ?? src.cwd,
                  transcriptReady: src.transcriptReady,
                  switching: src.switching,
                  switchId: src.switchId,
                  entries: src.entries,
                  contextUsageEntries: src.contextUsageEntries,
                  // 冷启动进度条随桶迁移保留，spawn 成功前不能提前消失（§3.2）
                  startPending: src.startPending,
                }),
              );
              next = { ...prev, buckets };
            } else {
              next = patchBucket(prev, id, {
                processAlive: true,
                switchId: src?.switchId ?? prev.buckets.get(id)?.switchId ?? 0,
                transcriptReady:
                  src?.transcriptReady ?? prev.buckets.get(id)?.transcriptReady ?? false,
              });
            }
            if (opts.sessionFile) {
              const fileIndex = new Map(next.fileIndex);
              fileIndex.set(opts.sessionFile, id);
              next = { ...next, fileIndex };
            }
          } else {
            next = patchBucket(prev, id, { processAlive: true });
            if (opts.sessionFile) next = claimFile(next, id, opts.sessionFile);
          }
          // active 必须钉在主进程返回的权威 id 上，才能与 View 的 sessionId 对齐
          if (shouldActivate) {
            next = setActiveKey(next, id);
          }
          return next;
        });
        if (shouldActivate) bindActive(id);
        notifySessionRuntimeContext(id, {
          cwd: opts.cwd ?? null,
          sessionFile: opts.sessionFile ?? null,
          processAlive: true,
        });
        if (shouldActivate) {
          void prefetchService
            .notifyActive({
              sessionId: id,
              sessionFile: opts.sessionFile ?? null,
              cwd: opts.cwd ?? null,
            })
            .catch(() => {});
        }
        void refreshModelState();
        return id;
      } catch (err) {
        const message = err instanceof Error ? err.message : "pi 启动失败";
        showToast(message);
        setState((prev) => patchBucket(prev, bucketId, { processAlive: false }));
        return null;
      }
    },
    [bindActive, drafts, refreshModelState, setState, showToast],
  );

  /**
   * 同桶并发 start（显式 ensureSession ∥ send）合并为一次 IPC start：
   * 主进程的 TOCTOU 防护只覆盖带 sessionFile 的请求，无 file 的并发 start
   * 会各自 spawn 并把第一个 child 顶成孤儿；opts 以首拍为准。
   */
  const startInflightRef = useRef(new Map<SessionId, Promise<SessionId | null>>());
  const startBucket = useCallback(
    (bucketId: SessionId, opts: StartBucketOpts): Promise<SessionId | null> => {
      const inflight = startInflightRef.current.get(bucketId);
      if (inflight) return inflight;
      const task = runStartBucket(bucketId, opts).finally(() => {
        startInflightRef.current.delete(bucketId);
      });
      startInflightRef.current.set(bucketId, task);
      return task;
    },
    [runStartBucket],
  );

  // Git 统计按会话与稳定工具锚点回填，切换 active 不改变正在采样的轮次。
  useEffect(
    () =>
      turnFileChangesService.coordinator.subscribe((capture) => {
        if (!capture.summary) return;
        const summary = capture.summary;
        setState((prev) => applyEntries(prev, capture.sessionId, { type: "fileChanges", summary }));
      }),
    [setState],
  );

  // pi 事件流：按 sessionId 写入对应桶
  useEffect(() => {
    void refreshSessions();

    const applySideEffects = (sessionId: SessionId, event: PiAgentEvent): void => {
      const { type } = event;
      if (type === "message_end" || type === "auto_retry_end") {
        const reason = runStopReason(event, lastStopReasonsRef.current.get(sessionId));
        if (reason) lastStopReasonsRef.current.set(sessionId, reason);
        else lastStopReasonsRef.current.delete(sessionId);
      }
      if (type === "message_end" && event.message.role === "assistant") {
        if (sessionId === activeKeyRef.current) {
          const shouldRefresh = shouldRefreshLoadedModel(
            loadedModels.current,
            sessionId,
            event.message,
          );
          if (shouldRefresh) {
            void sessionService
              .getModels({ sessionId })
              .then((models) => {
                if (sessionId !== activeKeyRef.current) return;
                if (models.length === 0) {
                  loadedModels.current.delete(sessionId);
                  return;
                }
                modelCatalog.current = models;
                void refreshModelState({ catalog: models });
              })
              .catch(() => loadedModels.current.delete(sessionId));
          }
        }
      }
      setState((prev) => {
        let next = ensureBucket(prev, sessionId);
        const bucket = next.buckets.get(sessionId);
        if (type === "agent_start") {
          next = patchBucket(next, sessionId, { phase: "running" });
          return next;
        }
        if (type === "agent_settled") {
          // agent_end 不再置 idle：自动重试／压缩恢复／before_settle 续跑都接在它后面，
          // 只有 settled 表示本轮真的收口（docs/design/76 §6.2）
          next = patchBucket(next, sessionId, { phase: "idle" });
          return next;
        }
        if (bucket) return prev;
        return next;
      });
      if (
        type === "message_end" &&
        (event.message.role === "user" ||
          event.message.role === "assistant" ||
          event.message.role === "toolResult")
      ) {
        // pi 在 message_end 后持久化消息；合并等待也让统计读取落在持久化之后。
        contextUsageRefresh.schedule(sessionId);
      }
      if (type === "agent_start") {
        // 新一轮开始：上一轮的待读标记作废（侧栏改回运行点阵）
        lastStopReasonsRef.current.delete(sessionId);
        const file = bucketsStateRef.current.buckets.get(sessionId)?.sessionFile;
        if (file) setState((prev) => clearAttention(prev, file));
        void claimSessionFile(sessionId);
        scheduleClaim(sessionId);
      } else if (type === "agent_settled") {
        // 认领 JSONL、侧栏重排、待读标记、上下文用量都跟着收口点走
        const stopReason = runStopReason(event, lastStopReasonsRef.current.get(sessionId));
        lastStopReasonsRef.current.delete(sessionId);
        const aborted = stopReason === "aborted";
        void claimSessionFile(sessionId).then((file) => {
          rematerializeSidebar();
          if (!file) return;
          const st = bucketsStateRef.current;
          const focused = st.activeKey === sessionId && pageRef.current === "session";
          // 用户主动中断的一轮不算「有新结果待读」；正在看的会话直接算已读
          if (aborted || focused) return;
          setState((prev) => setAttention(prev, file, attentionKindForStopReason(stopReason)));
        });
        void refreshContextUsage(sessionId);
      } else if (type === "compaction_end") {
        // 压缩后 percent 可能为 null；新的有效 assistant 消息完成后恢复数字。
        void refreshContextUsage(sessionId);
      }
    };

    return sessionService.subscribe((message) => {
      const sessionId = message.sessionId;

      // pi 侧改名（/name、扩展、本应用 rename 的回执）：标题只存 session_info
      if (message.type === "event" && message.payload.type === "session_info_changed") {
        const raw = message.payload.name;
        const name = typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
        const bucket = bucketsStateRef.current.buckets.get(sessionId);
        if (!bucket) {
          void refreshSessions();
          return;
        }
        // 尚未认领 JSONL 的会话用 pending key：改名要立刻反映到侧栏，不能等磁盘列表
        const file = bucket.sessionFile ?? pendingFileKey(sessionId);
        const known = allSessionsRef.current.some((s) => s.file === file);
        applySessionName(file, name);
        if (!known) void refreshSessions();
        return;
      }

      // 档位变化（扩展调用 / 切模型被 pi clamp / 本应用设置回执）：
      // 只认 active 会话；切回其它会话时由 refreshModelState 拉真值
      if (message.type === "event" && message.payload.type === "thinking_level_changed") {
        if (sessionId === activeKeyRef.current && isThinkingLevelId(message.payload.level)) {
          syncThinkingState(message.payload.level, []);
        }
      }

      // 队列变化：queue_update 是全量快照；收缩 = 交付（主动 clear_queue 时除外）
      if (message.type === "event" && message.payload.type === "queue_update") {
        const { steering, followUp } = message.payload;
        const delivered = queuePayloads.current.update(sessionId, message.payload);
        const capture = turnFileChangesService.coordinator.get(sessionId);
        const continuesTurn = capture !== null && !capture.settled;
        setState((prev) => {
          const bucket = prev.buckets.get(sessionId);
          if (!bucket) return prev;
          const nextQueue = { steering, followUp };
          // 同一快照重复推送：不动 state，也就不触发一次全量渲染
          if (sameQueue(bucket.queue, nextQueue)) return prev;
          let next = prev;
          if (!bucket.queueClearing) {
            // 交付的排队消息落成普通用户气泡；文本取服务端（与写进 JSONL 的展开文本一致）
            for (const queued of delivered) {
              next = applyEntries(next, sessionId, {
                type: "userMessage",
                text: queued.text,
                images: queued.displayImages,
                continuesTurn,
              });
            }
          }
          return patchBucket(next, sessionId, { queue: nextQueue });
        });
        return;
      }

      if (message.type === "event") {
        applySideEffects(sessionId, message.payload);
        setState((prev) =>
          applyEntries(prev, sessionId, { type: "event", event: message.payload }),
        );
        return;
      }
      if (message.type === "eventBatch") {
        for (const event of message.payload) {
          applySideEffects(sessionId, event);
        }
        setState((prev) =>
          applyEntries(prev, sessionId, { type: "events", events: message.payload }),
        );
        return;
      }
      if (message.type === "exit") {
        const recovered = queuePayloads.current.release(sessionId);
        if (recovered.length > 0) {
          restoreQueuedMessages(drafts.bind(composerDraftKey(sessionId, null)), recovered);
        }
        contextUsageRefresh.cancel(sessionId);
        loadedModels.current.delete(sessionId);
        // 运行中进程消失 = 崩溃：侧栏按「未正常结束」标记（idle 后手动结束不打扰）
        const crashed = bucketsStateRef.current.buckets.get(sessionId)?.phase === "running";
        lastStopReasonsRef.current.delete(sessionId);
        setState((prev) => {
          let next = ensureBucket(prev, sessionId);
          const bucket = next.buckets.get(sessionId);
          // 结束进程：transcript 保留，phase 停在 idle，不落 empty（不闪 WelcomeSplash）
          const phaseOut: SessionPhase = bucket?.phase === "empty" ? "empty" : "idle";
          next = patchBucket(next, sessionId, {
            processAlive: false,
            phase: phaseOut,
            switching: false,
            // 进程退出后队列不会再交付
            queue: { steering: [], followUp: [] },
            queueClearing: false,
          });
          // 进程退出时收口仍 open 的 run，否则 run 头计时会永远走下去
          next = applyEntries(next, sessionId, { type: "userStop" });
          // fileIndex 保留：侧栏状态展示仍要用；进程死透后同 file 冷启动由 start 重写索引
          return next;
        });
        if (crashed) {
          const st = bucketsStateRef.current;
          const file = st.buckets.get(sessionId)?.sessionFile;
          const focused = st.activeKey === sessionId && pageRef.current === "session";
          if (file && !focused) setState((prev) => setAttention(prev, file, "error"));
        }
        notifySessionRuntimeContext(sessionId, { processAlive: false });
        if (sessionId === activeKeyRef.current) void refreshModelState();
        void refreshSessions();
        return;
      }
      // stderr / 进程异常：按 sessionId 入桶，不写 active
      console.warn("[pi]", sessionId, message.payload);
      setState((prev) =>
        applyEntries(prev, sessionId, {
          type: "processError",
          message: message.payload,
        }),
      );
    });
  }, [
    applySessionName,
    refreshSessions,
    claimSessionFile,
    scheduleClaim,
    rematerializeSidebar,
    setState,
    refreshContextUsage,
    refreshModelState,
    contextUsageRefresh,
    syncThinkingState,
    drafts,
  ]);

  // 回到会话页且 active 的 file 有待读标记 → 清除该条（不误清其它文件）
  useEffect(() => {
    if (page !== "session" || !activeSessionFile) return;
    if (!bucketsState.attentionFiles.has(activeSessionFile)) return;
    setState((prev) => clearAttention(prev, activeSessionFile));
  }, [page, activeSessionFile, bucketsState.attentionFiles, setState]);

  useEffect(() => {
    void refreshModelState();
  }, [refreshModelState]);

  // 冷会话可能在首次打开后才由预热进程就绪。
  useEffect(() => {
    if (processAlive && bucketsState.activeKey) void refreshContextUsage(bucketsState.activeKey);
  }, [refreshContextUsage, bucketsState.activeKey, processAlive]);

  useEffect(() => {
    let cancelled = false;
    void settingsService.get().then((settings) => {
      if (cancelled || !settings) return;
      setPinnedFiles(settings.pinnedSessions);
      setGlobalPinnedFiles(settings.globalPinnedSessions);
      setArchivedFiles(settings.archivedSessions);
      setSessionOrderState(settings.sessionOrder);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /** 预热：active 已有进程直接 true；否则冷启动 active（无 file 的新桶）。 */
  const ensureSession = useCallback(
    async (reason: SessionStartReason = "slash-command"): Promise<SessionId | null> => {
      const id = activeKeyRef.current;
      const st = bucketsStateRef.current;
      if (id) {
        const bucket = st.buckets.get(id);
        if (bucket?.processAlive) return id;
        if (recoverySource && bucket?.sessionFile === recoverySource.file) return null;
        const started = await startBucket(id, {
          sessionFile: bucket?.sessionFile ?? undefined,
          cwd: bucket?.cwd ?? cwdRef.current,
          makeActive: true,
          reason,
        });
        return started;
      }
      const newId =
        takePendingNewChat(pendingNewChatRef, cwdRef.current ?? null) ?? newLocalSessionId();
      const started = await startBucket(newId, { cwd: cwdRef.current, makeActive: true, reason });
      return started;
    },
    [recoverySource, startBucket],
  );

  /**
   * 斜杠命令列表（docs/会话进程懒加载方案 §5.2）：命令内容由 pi 配置 + cwd 下的
   * 扩展 / skills / prompt 模板决定，与会话内容无关，同 cwd 可共享。
   * active 存活 → 自身实例（顺手回写缓存）；冷桶 → 借用同 cwd 存活实例；
   * 借用落空或不存在 → 读 cwd 缓存 → 静态技能/模板，不为菜单启动进程。
   */
  const getSlashCommands = useCallback(async (): Promise<PiSlashCommand[]> => {
    const id = activeKeyRef.current;
    const st = bucketsStateRef.current;
    const bucket = id ? (st.buckets.get(id) ?? null) : null;
    const cwd = bucket?.cwd ?? cwdRef.current ?? null;
    return readSlashCommandMenu(
      cwd,
      bucket?.processAlive ? id : null,
      findCommandBorrowSessionId(st, cwd),
    );
  }, []);

  /**
   * 新建任务：切到空态（activeKey=null），**不杀**其它会话进程。
   * 首次 send / ensureSession 时再冷启动新实例。
   */
  const newSession = useCallback((): void => {
    setSwitchingToFile(null);
    setState((prev) => setActiveKey(prev, null));
    bindActive(null);
    navigate("session");
    void refreshSessions();
    // docs/design/44 A2：生成/复用待用 id 并立即预热（无 sessionFile = 待用新会话）；
    // 不建桶、不切 active，UX 与现状一致，发送时消费该实例。
    const cwd = cwdRef.current ?? null;
    const existing = pendingNewChatRef.current;
    const id = existing && existing.cwd === cwd ? existing.id : newLocalSessionId();
    pendingNewChatRef.current = { cwd, id };
    void prefetchService
      .notifyActive({ sessionId: id, sessionFile: null, cwd, intent: "open" })
      .catch(() => {});
  }, [bindActive, navigate, refreshSessions, setState]);

  const commitPinned = useCallback((next: string[]): void => {
    setPinnedFiles(next);
    void settingsService.set({ pinnedSessions: next });
  }, []);

  /**
   * 写入某个项目分组的手动顺序（docs/design/109）：传整组未置顶会话的文件数组；
   * 空数组 = 该组没有手动顺序，直接从表里删掉，不留空键。
   */
  const setSessionOrder = useCallback((groupKey: string, files: string[]): void => {
    const next = { ...sessionOrderRef.current };
    if (files.length === 0) {
      if (next[groupKey] === undefined) return;
      delete next[groupKey];
    } else {
      next[groupKey] = files;
    }
    sessionOrderRef.current = next;
    setSessionOrderState(next);
    void settingsService.set({ sessionOrder: next });
  }, []);

  const togglePin = useCallback(
    (file: string): void => {
      commitPinned(
        pinnedFiles.includes(file) ? pinnedFiles.filter((f) => f !== file) : [...pinnedFiles, file],
      );
    },
    [pinnedFiles, commitPinned],
  );

  const commitGlobalPinned = useCallback((next: string[]): void => {
    setGlobalPinnedFiles(next);
    void settingsService.set({ globalPinnedSessions: next });
  }, []);

  /** 全局置顶（docs/design/45）：从原分组提出，固定展示在侧栏顶部「置顶」分区。 */
  const toggleGlobalPin = useCallback(
    (file: string): void => {
      commitGlobalPinned(
        globalPinnedFiles.includes(file)
          ? globalPinnedFiles.filter((f) => f !== file)
          : [...globalPinnedFiles, file],
      );
    },
    [globalPinnedFiles, commitGlobalPinned],
  );

  /** 手动标记未读（侧栏行菜单）；当前正在浏览的会话由清除副作用立即消化。 */
  const markSessionUnread = useCallback(
    (file: string): void => {
      setState((prev) => setAttention(prev, file, "unread"));
    },
    [setState],
  );

  const commitArchived = useCallback((next: Record<string, number>): void => {
    setArchivedFiles(next);
    void settingsService.set({ archivedSessions: next });
  }, []);

  /**
   * 归档会话（docs/design/32）：JSONL 不动，仅记 PiDesk 侧标记。
   * 与删除同款前置——同 file 存活实例先 dispose（归档即收起，不再有进程双写）、
   * active 让位回空态；置顶与归档互斥，未读标记一并清掉。
   */
  const archiveSession = useCallback(
    (file: string): void => {
      const st = bucketsStateRef.current;
      const id = st.fileIndex.get(file) ?? sessionIdByFileRef.current.get(file) ?? undefined;
      const wasActive =
        id !== undefined && st.activeKey === id
          ? true
          : st.activeKey === null
            ? false
            : st.buckets.get(st.activeKey as SessionId)?.sessionFile === file;
      if (id && (st.buckets.get(id)?.processAlive || isFileProcessAlive(st, file))) {
        sessionService.dispose(id);
      }
      sessionIdByFileRef.current.delete(file);
      if (pinnedFiles.includes(file)) commitPinned(pinnedFiles.filter((f) => f !== file));
      if (globalPinnedFiles.includes(file)) {
        commitGlobalPinned(globalPinnedFiles.filter((f) => f !== file));
      }
      commitArchived({ ...archivedFiles, [file]: Date.now() });
      setState((prev) => {
        let next = dropFileIndex(prev, file);
        next = clearAttention(next, file);
        if (id) {
          const buckets = new Map(next.buckets);
          buckets.delete(id);
          next = { ...next, buckets };
        }
        if (wasActive) next = setActiveKey(next, null);
        return next;
      });
      if (wasActive) bindActive(null);
      void refreshSessions();
    },
    [
      archivedFiles,
      bindActive,
      commitArchived,
      commitGlobalPinned,
      commitPinned,
      globalPinnedFiles,
      pinnedFiles,
      refreshSessions,
      setState,
    ],
  );

  const unarchiveSession = useCallback(
    (file: string): void => {
      if (archivedFiles[file] === undefined) return;
      const next = { ...archivedFiles };
      delete next[file];
      commitArchived(next);
    },
    [archivedFiles, commitArchived],
  );

  /**
   * 重命名：唯一存储是 pi JSONL 的 session_info。
   * 未落盘的新会话带着运行时 id，由主进程走存活实例；空名 = 清除。
   */
  const renameSession = useCallback(
    (file: string, title: string): void => {
      const trimmed = title.trim();
      const sessionId =
        bucketsStateRef.current.fileIndex.get(file) ??
        sessionIdByFileRef.current.get(file) ??
        sessionIdFromPendingFile(file);
      const previous =
        allSessionsRef.current.find((session) => session.file === file)?.sessionName ?? null;
      const optimistic = trimmed || null;
      applySessionName(file, optimistic);
      void sessionService
        .rename({ file, name: trimmed, ...(sessionId ? { sessionId } : {}) })
        .then((name) => {
          applySessionName(file, name);
          void refreshSessions();
        })
        .catch((err) => {
          console.warn("[session] 重命名失败", err);
          // 回滚乐观值：pending 行没有磁盘列表可刷新，留着错名字会一直显示
          applySessionName(file, previous);
          if (isPendingFile(file) && previous === null) pendingNamesRef.current.delete(file);
          showToast(t("sidenav.session.renameFailed"));
          void refreshSessions();
        });
    },
    [applySessionName, refreshSessions, showToast],
  );

  /** 侧栏「结束进程」：dispose + 清 fileIndex；bucket/entries 保留。 */
  const endSessionProcess = useCallback(
    (file: string, opts?: { keepBackground?: boolean }): void => {
      const st = bucketsStateRef.current;
      const id = st.fileIndex.get(file) ?? sessionIdByFileRef.current.get(file) ?? null;
      if (!id) return;
      sessionIdByFileRef.current.delete(file);
      // 默认一并结束后台进程；keepBackground 时保留（docs/design/37 §6）
      if (!opts?.keepBackground) {
        void procService.stopAll(id);
      }
      sessionService.dispose(id);
      if (activeKeyRef.current === id) {
        // 保持中央区可回看 transcript，仅解绑 IPC 当前实例
        sessionService.bindActiveSession(null);
      }
      setState((prev) => {
        let next = dropFileIndex(prev, file);
        next = patchBucket(next, id, { processAlive: false, phase: "idle", switching: false });
        return next;
      });
      void refreshSessions();
    },
    [refreshSessions, setState],
  );

  const isFileProcessAliveCb = useCallback((file: string) => {
    const st = bucketsStateRef.current;
    if (isFileProcessAlive(st, file)) return true;
    // reload 后 fileIndex 可能为空：退回 start 缓存 + 桶 processAlive
    const cached = sessionIdByFileRef.current.get(file);
    return Boolean(cached && st.buckets.get(cached)?.processAlive);
  }, []);

  const isFileRunningCb = useCallback((file: string) => {
    const st = bucketsStateRef.current;
    if (isFileRunning(st, file)) return true;
    const cached = sessionIdByFileRef.current.get(file);
    if (!cached) return false;
    const bucket = st.buckets.get(cached);
    return Boolean(bucket?.processAlive && (bucket.phase === "running" || bucket.compacting));
  }, []);

  /** 删除任务：有存活实例先 dispose，再删 JSONL（结束 ≠ 删除）。 */
  const removeSession = useCallback(
    async (file: string): Promise<void> => {
      // 乐观 pending：只清本地桶，不碰磁盘
      const pendingId = sessionIdFromPendingFile(file);
      if (pendingId) {
        const st0 = bucketsStateRef.current;
        const b = st0.buckets.get(pendingId);
        if (b?.processAlive) sessionService.dispose(pendingId);
        if (st0.activeKey === pendingId) {
          setState((prev) => setActiveKey(prev, null));
          bindActive(null);
        }
        setState((prev) => {
          const buckets = new Map(prev.buckets);
          buckets.delete(pendingId);
          let next = { ...prev, buckets };
          next = dropFileIndex(next, file);
          return next;
        });
        pendingNamesRef.current.delete(file);
        rematerializeSidebar();
        return;
      }

      const st = bucketsStateRef.current;
      const id = st.fileIndex.get(file) ?? sessionIdByFileRef.current.get(file) ?? undefined;
      const wasActive =
        id !== undefined && st.activeKey === id
          ? true
          : st.activeKey === null
            ? false
            : st.buckets.get(st.activeKey as SessionId)?.sessionFile === file;
      // 同 file 存活实例必须先 dispose，避免删 JSONL 后进程仍双写
      // 删除整条会话：后台进程一并回收（结束 ≠ 删除，但删除是丢弃语义）
      if (id) void procService.stopAll(id);
      if (id && (st.buckets.get(id)?.processAlive || isFileProcessAlive(st, file))) {
        sessionService.dispose(id);
      }
      sessionIdByFileRef.current.delete(file);
      try {
        await sessionService.remove(file);
      } catch (err) {
        showToast(err instanceof Error ? err.message : t("common.removeFailed"));
        return;
      }
      if (pinnedFiles.includes(file)) commitPinned(pinnedFiles.filter((f) => f !== file));
      if (globalPinnedFiles.includes(file)) {
        commitGlobalPinned(globalPinnedFiles.filter((f) => f !== file));
      }
      if (archivedFiles[file] !== undefined) {
        const nextArchived = { ...archivedFiles };
        delete nextArchived[file];
        commitArchived(nextArchived);
      }
      setState((prev) => {
        let next = dropFileIndex(prev, file);
        next = clearAttention(next, file);
        if (id) {
          const buckets = new Map(next.buckets);
          buckets.delete(id);
          next = { ...next, buckets };
        }
        if (wasActive) {
          next = setActiveKey(next, null);
        }
        return next;
      });
      if (wasActive) bindActive(null);
      void refreshSessions();
    },
    [
      archivedFiles,
      bindActive,
      commitArchived,
      commitGlobalPinned,
      commitPinned,
      globalPinnedFiles,
      pinnedFiles,
      refreshSessions,
      rematerializeSidebar,
      setState,
      showToast,
    ],
  );

  /** Roll back only the cancelled request; the live process and migrated draft remain usable. */
  const discardPendingSend = useCallback(
    (request: PendingSend): void => {
      setState((prev) => {
        let next = prev;
        for (const id of request.rollbackSessionIds) {
          const bucket = next.buckets.get(id);
          if (!bucket) continue;
          const ownsOptimistic = bucket.entries.some(
            (entry) => entry.kind === "user" && entry.id === request.id && entry.optimistic,
          );
          next = applyEntries(next, id, { type: "discardOptimisticUser", id: request.id });
          if (
            ownsOptimistic &&
            pendingSends.current.isLatest(request, id) &&
            !pendingSends.current.hasUncancelled(id)
          ) {
            next = patchBucket(next, id, { phase: "idle" });
          }
          if (!pendingSends.current.hasStartPending(id)) next = clearStartPending(next, id);
        }
        return next;
      });
    },
    [setState],
  );

  const send = useCallback(
    async (
      text: string,
      context?: SessionPromptContext,
      intent: QueueIntent = "followUp",
    ): Promise<PromptDisposition | null> => {
      let trimmed = text.trim();
      // Keep the old JSONL and its process bound. Never use another session's cached plan.
      const action =
        trimmed === "/clear"
          ? "clear"
          : /^\/plan +(new|execute-new)$/i.test(trimmed)
            ? "plan"
            : undefined;
      if (action && !context?.items?.length && !context?.images?.length) {
        const id = activeKeyRef.current;
        let owner = id;
        // 提交命令才可启动；菜单的静态目录不能决定同名扩展的桌面动作。
        if (!id || !bucketsStateRef.current.buckets.get(id)?.processAlive) {
          owner = await ensureSession("slash-command");
        }
        if (!owner || activeKeyRef.current !== owner) return null;
        const revision = activeIntentRef.current;
        const commands = await sessionService.getCommands(owner);
        if (activeKeyRef.current !== owner || revision !== activeIntentRef.current) return null;
        const command = commands.find((item) => item.desktopAction === action);
        if (command) {
          if (action === "clear") {
            newSession();
            return "handled";
          }
          if (!command.planPath) {
            showToast(t("native.noPlan"));
            return null;
          }
          trimmed = t("native.executePlan", { path: command.planPath });
          newSession();
        }
      }
      const items = context?.items ?? [];
      const images = context?.images ?? [];
      const displayImages = context?.displayImages ?? [];
      const promptText =
        items.length > 0
          ? buildPageContext({ text: trimmed, items, consoleErrors: context?.consoleErrors ?? [] })
          : trimmed;
      if (!trimmed && items.length === 0 && images.length === 0) return null;
      // 冷启动补发要的是「用户此刻选的档位」：start 内的 refreshModelState 可能在
      // 补发前就把 composer 同步成 pi 当前档位，必须提前快照
      const thinkingLevelAtSend = getComposerThinkingLevel();

      let targetId = activeKeyRef.current;
      const cwdAtSend = cwdRef.current ?? null;
      const sourceBucket = targetId ? bucketsStateRef.current.buckets.get(targetId) : undefined;
      if (sourceBucket?.compacting) return null;
      if (recoverySource && sourceBucket?.sessionFile === recoverySource.file) return null;
      const sourceKey = composerDraftKey(targetId, cwdRef.current ?? null, sourceBucket?.phase);
      const sourceDraft = drafts.bind(sourceKey);
      const accessModeAtSend = sourceDraft.getAccessMode();
      const fromHome = targetId === null || sourceBucket?.phase === "empty";
      if (isModeTransitioning(targetId)) return null;
      if (!targetId) {
        // docs/design/44 A2：优先消费"新建会话"预热的待用 id（命中则主进程直接复用实例）
        targetId =
          takePendingNewChat(pendingNewChatRef, cwdRef.current ?? null) ?? newLocalSessionId();
        setState((prev) =>
          patchBucket(prev, targetId as SessionId, {
            phase: "empty",
            cwd: cwdRef.current,
          }),
        );
      }
      const bucket = bucketsStateRef.current.buckets.get(targetId) ?? null;
      /**
       * 运行中发送：不插乐观用户气泡（排队气泡由 queue_update 产生），
       * 由 streamingBehavior 交 pi 自己判断「开新一轮」还是「排队」，避免 agent_end 竞态。
       */
      const queueing = bucket?.processAlive === true && bucket.phase === "running";
      let sid = targetId as SessionId;
      const targetDraftKey = composerDraftKey(sid, null);
      if (fromHome) {
        // 提交后立即把首页草稿和 active 会话迁到目标桶；冷启动期间直接显示对话。
        if (!drafts.move(sourceKey, targetDraftKey, sourceDraft)) {
          showToast(t("session.input.targetDraftOccupied"));
          return null;
        }
        setState((prev) => {
          let next = ensureBucket(prev, sid);
          next = patchBucket(next, sid, { cwd: cwdRef.current, phase: "running" });
          return setActiveKey(next, sid);
        });
        bindActive(sid);
      }
      const request = pendingSends.current.begin(sid, !bucket?.processAlive);
      try {
        if (!queueing) {
          setState((prev) => {
            let next = applyEntries(prev, sid, {
              type: "userMessage",
              id: request.id,
              echoText: promptText,
              text: trimmed,
              items,
              consoleErrors: context?.consoleErrors,
              images: displayImages.length > 0 ? displayImages : undefined,
              optimistic: true,
            });
            next = patchBucket(next, sid, { phase: "running" });
            const current = next.buckets.get(sid);
            if (current && !current.sessionFile) {
              next = indexFileOnly(next, sid, pendingFileKey(sid));
            }
            return next;
          });
        }
        // 同步乐观行（发送瞬间上侧栏，不等 setState 提交）：无 file 桶的 start 恒返回
        // bucketId（无 file 不可能 reuse），先于 start 插入才不会被主进程 start 内的
        // 模型对齐请求 拖延；已有真实 JSONL 的会话磁盘行已覆盖，不插 pending。
        // 排队不参与：侧栏标题已由首条消息决定。
        if (!queueing && !bucket?.sessionFile) {
          // 仅图无文时侧栏标题不能空白（docs/design/21）
          const pendingTitle =
            trimmed ||
            (displayImages.length > 0 ? `[图片] ${displayImages[0]?.name ?? ""}`.trim() : "");
          upsertPendingSummary(targetId, pendingTitle, bucket?.cwd ?? cwdRef.current ?? null);
        }
        if (!bucket?.processAlive) {
          // 冷启动进度条驱动源（docs/会话进程懒加载方案 §3.2）：成功/失败都要收尾；
          // 清理走 clearStartPending 判桶存在——迁移分支会 delete 旧桶，
          // patchBucket 的 ensureBucket 会把已删桶复活成僵尸桶
          setState((prev) => patchBucket(prev, targetId as SessionId, { startPending: true }));
          let started: SessionId | null = null;
          try {
            started = await startBucket(targetId, {
              sessionFile: bucket?.sessionFile ?? undefined,
              cwd: bucket?.cwd ?? cwdRef.current,
              makeActive: true,
            });
          } finally {
            pendingSends.current.finishStart(request);
            setState((prev) => {
              let next = prev;
              for (const id of new Set([targetId as SessionId, request.sessionId])) {
                if (!pendingSends.current.hasStartPending(id)) next = clearStartPending(next, id);
              }
              return next;
            });
          }
          if (pendingSends.current.isCancelled(request)) {
            discardPendingSend(request);
            return null;
          }
          if (!started) {
            if (fromHome) {
              const restoredHomeDraft = drafts.move(targetDraftKey, sourceKey, sourceDraft);
              if (restoredHomeDraft) {
                dropPendingSummary(targetId);
                setState((prev) => {
                  const buckets = new Map(prev.buckets);
                  buckets.delete(sid);
                  const fileIndex = new Map(prev.fileIndex);
                  fileIndex.delete(pendingFileKey(sid));
                  const next = { ...prev, buckets, fileIndex };
                  return next.activeKey === sid ? setActiveKey(next, null) : next;
                });
                if (activeKeyRef.current === sid) bindActive(null);
              } else {
                // 首页已被下一项新任务占用：保留失败桶和它的草稿，让侧栏仍可重新打开。
                setState((prev) => {
                  if (!prev.buckets.has(sid)) return prev;
                  let next = applyEntries(prev, sid, {
                    type: "discardOptimisticUser",
                    id: request.id,
                  });
                  next = patchBucket(next, sid, { phase: "idle", startPending: false });
                  return next;
                });
              }
            } else {
              dropPendingSummary(targetId);
              setState((prev) => {
                if (!prev.buckets.has(sid)) return prev;
                let next = applyEntries(prev, sid, {
                  type: "discardOptimisticUser",
                  id: request.id,
                });
                next = patchBucket(next, sid, { phase: bucket?.phase ?? "idle" });
                return next;
              });
            }
            return null;
          }
          targetId = started;
          sid = started;
          if (fromHome && (cwdRef.current ?? null) !== cwdAtSend) {
            setState((prev) => (prev.activeKey === sid ? setActiveKey(prev, null) : prev));
            if (activeKeyRef.current === sid) bindActive(null);
          }
          // 冷启动成功后补应用输入栏思考档位（§3.5）：spawn 参数不带 thinking，
          // 冷态改档位只写了本地 composerStore；不补发则实际跑 pi 默认档位。
          // 先于 prompt 发起即可保序，不阻塞发送；pi 可能按模型能力 clamp，回执后拉一次真值。
          void sessionService
            .setThinkingLevel(thinkingLevelAtSend, targetId)
            .then(() => refreshModelState())
            .catch(() => undefined);
        } else {
          bindActive(targetId);
        }

        if (accessModeAtSend) {
          try {
            const applied = await applyComposerAccessMode(
              sourceDraft,
              accessModeAtSend,
              sid,
              bucket?.cwd ?? cwdAtSend,
              () => pendingSends.current.isCancelled(request),
            );
            if (!applied) {
              discardPendingSend(request);
              return null;
            }
          } catch (error) {
            discardPendingSend(request);
            showToast(error instanceof Error ? error.message : t("session.access.notConfirmed"));
            return null;
          }
        }

        // 会话与用户气泡已乐观呈现；pi 启动成功后再提交提示，失败时撤回临时会话并恢复草稿。
        if (pendingSends.current.isCancelled(request)) {
          discardPendingSend(request);
          return null;
        }
        scheduleClaim(targetId);
        try {
          // No await between this check and submit's synchronous prompt callback.
          if (!pendingSends.current.submit(request)) {
            discardPendingSend(request);
            return null;
          }
          const disposition = await queuePayloads.current.submit(
            sid,
            { text: promptText, intent, images, displayImages, draft: context?.draft },
            () =>
              sessionService.prompt(
                promptText,
                sid,
                images.length > 0 ? images : undefined,
                intent,
              ),
          );
          setState((prev) => {
            if (!prev.buckets.has(sid)) return prev;
            if (disposition === "queued" && !queueing) {
              // 本地以为空闲、pi 实际在流式：撤掉乐观气泡，排队项由 queue_update 接管
              return applyEntries(prev, sid, { type: "discardOptimisticUser", id: request.id });
            }
            if (disposition === "started" && queueing) {
              // 本地以为在跑、pi 实际已结束：补插用户气泡（response 先于 agent_start）
              let next = applyEntries(prev, sid, {
                type: "userMessage",
                echoText: promptText,
                text: trimmed,
                items,
                consoleErrors: context?.consoleErrors,
                images: displayImages.length > 0 ? displayImages : undefined,
              });
              next = patchBucket(next, sid, { phase: "running" });
              const still = next.buckets.get(sid);
              if (still && !still.sessionFile) {
                next = indexFileOnly(next, sid, pendingFileKey(sid));
              }
              return next;
            }
            if (disposition === "handled" && !queueing) {
              // 扩展命令 / 输入处理器消费了输入，不产生用户消息
              return applyEntries(prev, sid, { type: "discardOptimisticUser", id: request.id });
            }
            return prev;
          });
          return disposition;
        } catch (err) {
          const message = err instanceof Error ? err.message : "发送失败";
          showToast(message);
          // 失败由提交方将快照恢复到原草稿；仍在运行的 run 不置 idle
          if (!queueing) {
            setState((prev) => {
              if (!prev.buckets.has(sid)) return prev;
              let next = applyEntries(prev, sid, {
                type: "processError",
                message,
                title: "发送失败",
              });
              next = patchBucket(next, sid, { phase: "idle" });
              return next;
            });
          }
          return null;
        }
      } finally {
        pendingSends.current.finish(request);
      }
    },
    [
      bindActive,
      discardPendingSend,
      drafts,
      dropPendingSummary,
      ensureSession,
      newSession,
      recoverySource,
      refreshModelState,
      scheduleClaim,
      setState,
      showToast,
      startBucket,
      upsertPendingSummary,
    ],
  );

  const addSnapshot = useCallback(
    (snapshot: { base64: string; url: string }): void => {
      const id = activeKeyRef.current;
      if (!id) return;
      setState((prev) =>
        applyEntries(prev, id, { type: "snapshot", image: snapshot.base64, url: snapshot.url }),
      );
    },
    [setState],
  );

  /**
   * 清空 pi 队列，将 清队返回的文本与本地完整载荷对账。
   * 队列为空或失败返回 null；失败会自行 toast，调用方不必重复提示。
   */
  const clearQueue = useCallback(
    async (targetId?: SessionId): Promise<QueuedMessagePayloads | null> => {
      const id = targetId ?? activeKeyRef.current;
      if (!id) return null;
      const bucket = bucketsStateRef.current.buckets.get(id);
      if (!bucket) return null;
      if (bucket.queue.steering.length + bucket.queue.followUp.length === 0) return null;
      /** 清空瞬间的快照：响应回来时用它判断 queue_update 是否已处理。 */
      const snapshot = bucket.queue;
      setState((prev) =>
        prev.buckets.has(id) ? patchBucket(prev, id, { queueClearing: true }) : prev,
      );
      try {
        queuePayloads.current.beginClear(id);
        const result = await sessionService.clearQueue(id);
        const recovered = queuePayloads.current.finishClear(id, result);
        setState((prev) => {
          if (!prev.buckets.has(id)) return prev;
          const current = prev.buckets.get(id);
          // queue_update 尚未处理（快照没换过）：直接置空，防止迟到的空快照
          // 在 queueClearing 复位后被当成"交付"补出用户气泡；
          // 已处理/有新排队时只复位标志，交给全量快照
          const unchanged = current?.queue === snapshot;
          return patchBucket(prev, id, {
            ...(unchanged ? { queue: { steering: [], followUp: [] } } : {}),
            queueClearing: false,
          });
        });
        return recovered;
      } catch (err) {
        const failed = queuePayloads.current.cancelClear(id);
        if (failed.recovered.length > 0) {
          restoreQueuedMessages(drafts.bind(composerDraftKey(id, null)), failed.recovered);
        }
        setState((prev) => {
          if (!prev.buckets.has(id)) return prev;
          let next = prev;
          for (const delivered of failed.delivered) {
            next = applyEntries(next, id, {
              type: "userMessage",
              text: delivered.text,
              images: delivered.displayImages,
            });
          }
          return patchBucket(next, id, { queueClearing: false });
        });
        const error = err instanceof Error ? err.message : t("session.queue.clearFailed");
        showToast(
          failed.recovered.length > 0 ? t("session.queue.recoveredAfterFailure", { error }) : error,
        );
        return null;
      }
    },
    [drafts, setState, showToast],
  );

  const stop = useCallback((): void => {
    const id = activeKeyRef.current;
    if (!id) return;
    const bucket = bucketsStateRef.current.buckets.get(id);
    // Invalidate synchronously, before abort and before any in-flight start can resume.
    const cancelled = pendingSends.current.cancelUnsubmitted(id);
    for (const request of cancelled) discardPendingSend(request);
    const draft = drafts.bind(composerDraftKey(id, null));
    const hasQueued = Boolean(
      bucket && bucket.queue.steering.length + bucket.queue.followUp.length > 0,
    );
    setState((prev) => applyEntries(prev, id, { type: "userStop" }));
    if (!hasQueued && !queueActionInFlightRef.current) {
      sessionService.stop(id);
      return;
    }
    // pi 的 abort 不清队列：先取回完整排队消息，再中止，避免停止后继续跑。
    // 队列动作在途时等它落定：重排会把队列重新排入，先 abort 会让重排的消息在停止后开新一轮。
    queueStopsRef.current += 1;
    void (async () => {
      try {
        if (queueActionInFlightRef.current) await queueActionInFlightRef.current;
        const still = bucketsStateRef.current.buckets.get(id);
        if (still && still.queue.steering.length + still.queue.followUp.length > 0) {
          const cleared = await clearQueue(id);
          if (cleared) {
            restoreQueuedMessages(draft, [...cleared.steering, ...cleared.followUp]);
          } else {
            const again = bucketsStateRef.current.buckets.get(id);
            if (again && again.queue.steering.length + again.queue.followUp.length > 0) {
              showToast(t("session.queue.stopClearFailed"));
            }
          }
        }
        sessionService.stop(id);
      } finally {
        queueStopsRef.current = Math.max(0, queueStopsRef.current - 1);
      }
    })();
  }, [discardPendingSend, drafts, clearQueue, setState, showToast]);

  /**
   * 单条队列动作的共同路径（docs/design/93）：pi 只有全量 clear_queue，
   * 单条动作 = 清空全部 → 客户端重排 → 按 steering → followUp 顺序逐条重新
   * `prompt(streamingBehavior)`（与托盘展示顺序一致）。
   * 重新排队期间保持 queueClearing：清空的迟到空快照不会被当成交付；
   * 入队事件先于 prompt 响应写出（pi 单线程 stdout），循环结束时快照已全部就位。
   * `onSuccess` 收到的 removed 是目标条完整载荷（排序动作为 null）。
   */
  const applyQueueRewrite = useCallback(
    async (
      rewrite: QueueRewrite,
      onSuccess: (removed: QueuedMessage | null, draft: ComposerDraftHandle) => void,
    ): Promise<boolean> => {
      const id = activeKeyRef.current;
      if (!id) return false;
      const draft = drafts.bind(composerDraftKey(id, null));
      const cleared = await clearQueue(id);
      if (!cleared) return false;
      const next = rewrite(cleared);
      if (!next) {
        // 清空往返期间该条已交付、下标指到了别人：整队消息回填输入框，一条都不能丢
        restoreQueuedMessages(draft, [...cleared.steering, ...cleared.followUp]);
        showToast(t("session.queue.stale"));
        return false;
      }
      const toQueue = [
        ...next.steering.map((message) => withQueueIntent(message, "steer")),
        ...next.followUp.map((message) => withQueueIntent(message, "followUp")),
      ];

      setState((prev) =>
        prev.buckets.has(id) ? patchBucket(prev, id, { queueClearing: true }) : prev,
      );
      try {
        let failedAt = -1;
        for (let i = 0; i < toQueue.length; i += 1) {
          const item = toQueue[i];
          try {
            await queuePayloads.current.submit(id, item, () =>
              sessionService.prompt(item.text, id, item.images, item.intent),
            );
          } catch {
            failedAt = i;
            break;
          }
        }
        if (failedAt >= 0) {
          // 部分失败：尚未排回的消息及撤回目标保留在草稿，已排回的留在 pi 队列
          const rest = toQueue.slice(failedAt);
          if (next.removed && ![...next.steering, ...next.followUp].includes(next.removed)) {
            rest.push(next.removed);
          }
          restoreQueuedMessages(draft, rest);
          showToast(t("session.queue.editFailed"));
          return false;
        }
        onSuccess(next.removed, draft);
        return true;
      } finally {
        setState((prev) =>
          prev.buckets.has(id) ? patchBucket(prev, id, { queueClearing: false }) : prev,
        );
      }
    },
    [drafts, clearQueue, setState, showToast],
  );

  /** 队列动作串行化：同一会话内同一时刻只允许一个单条动作。 */
  const runQueueAction = useCallback(
    (
      rewrite: QueueRewrite,
      onSuccess: (removed: QueuedMessage | null, draft: ComposerDraftHandle) => void,
    ): Promise<boolean> => {
      if (queueActionInFlightRef.current || queueStopsRef.current > 0) {
        return Promise.resolve(false);
      }
      const task = applyQueueRewrite(rewrite, onSuccess);
      queueActionInFlightRef.current = task;
      void task.finally(() => {
        queueActionInFlightRef.current = null;
      });
      return task;
    },
    [applyQueueRewrite],
  );

  /** 编辑：取回该条完整草稿到主输入栏，其余按原序重新排队。 */
  const takeBackQueuedItem = useCallback(
    (kind: QueueIntent, index: number, source: string): Promise<boolean> =>
      runQueueAction(
        (cleared) => removeQueueItem(cleared, kind, index, source),
        (removed, draft) => {
          if (removed) restoreQueuedMessages(draft, [removed]);
          showToast(t("session.queue.editingReturned"));
        },
      ),
    [runQueueAction, showToast],
  );

  /** 删除：移除该条，文字不回填。 */
  const discardQueuedItem = useCallback(
    (kind: QueueIntent, index: number, source: string): Promise<boolean> =>
      runQueueAction(
        (cleared) => removeQueueItem(cleared, kind, index, source),
        () => showToast(t("session.queue.deleted")),
      ),
    [runQueueAction, showToast],
  );

  /** 插话 ⇄ 稍后：移到另一队列末尾。 */
  const convertQueuedItem = useCallback(
    (kind: QueueIntent, index: number, source: string): Promise<boolean> =>
      runQueueAction(
        (cleared) => convertQueueItem(cleared, kind, index, source),
        () =>
          showToast(
            kind === "steer" ? t("session.queue.toFollowUpDone") : t("session.queue.toSteerDone"),
          ),
      ),
    [runQueueAction, showToast],
  );

  /** 同种类内换位（拖动 / 键盘）。 */
  const moveQueuedItem = useCallback(
    (kind: QueueIntent, from: number, to: number, source: string): Promise<boolean> =>
      runQueueAction(
        (cleared) => {
          const next = moveQueueItem(cleared, kind, from, to, source);
          return next ? { ...next, removed: null } : null;
        },
        () => undefined,
      ),
    [runQueueAction],
  );

  const entries: SessionEntry[] = activeBucket?.entries ?? [];

  const firstUserText = useMemo(() => {
    for (const entry of entries) {
      if (entry.kind === "user" && entry.text.trim()) {
        return entry.text.replace(/\s+/g, " ").trim();
      }
    }
    return null;
  }, [entries]);

  /** 任意会话桶的最新用户消息：toast 可能来自后台会话，不能只读 active。 */
  const readLastUserText = useCallback((sessionId: SessionId | null): string | null => {
    if (!sessionId) return null;
    const bucket = bucketsStateRef.current.buckets.get(sessionId);
    return bucket ? lastUserTextOf(bucket.entries) : null;
  }, []);

  const lastUserPayload = useMemo(() => lastUserRetryPayload(entries), [entries]);

  const canRetryLastUser =
    lastUserPayload !== null && phase !== "running" && !activeBucket?.compacting;

  // 最新用户消息走 ref：entries 每帧变化会让闭包里的对象换身份，
  // 若作为 useCallback 依赖，meta context 就会跟着流式 delta 每帧重算。
  const lastUserPayloadRef = useRef(lastUserPayload);
  lastUserPayloadRef.current = lastUserPayload;

  const retryLastUserMessage = useCallback(async (): Promise<void> => {
    const payload = lastUserPayloadRef.current;
    if (!payload || phase === "running") return;
    await send(payload.text, payload);
  }, [phase, send]);

  /** 历史召回读数：只读 ref，零依赖，因此 meta context 的身份不随流式 delta 变化。 */
  const readUserHistory = useCallback((): string[] => {
    const id = activeKeyRef.current;
    const bucket = id ? bucketsStateRef.current.buckets.get(id) : null;
    return bucket ? buildUserHistory(bucket.entries) : [];
  }, []);

  /**
   * 打开 / 切换历史会话（docs/会话进程懒加载方案 Phase 1）：
   * - 目标已有存活进程 → 瞬时 setActive，兜底 transcript 加载
   * - 目标无进程 → 只读盘展示（零 spawn）；发送、/ 命令预热才拉起进程
   * - skeleton 只覆盖毫秒级磁盘读，switchingToFile 随读盘完成清除
   */
  /**
   * 正在打开的目标 file → { bucketId, switchId }（openSessionFile 竞态用）。
   * 值必须带 switchId：同 file 连续两次打开复用同一 openId（fileIndex 命中），
   * 只按 bucketId 比对无法区分两次打开——上一次的收尾块会删掉下一次的注册，
   * 下一次的读盘结果被守卫丢弃，switching 永久卡住（无 get_messages 兜底可回退）。
   */
  const openBucketByFileRef = useRef(new Map<string, { bucketId: SessionId; switchId: number }>());

  const checkColdHistory = useCallback((sessionId: SessionId, file: string, cwd: string | null) => {
    const revision = activeIntentRef.current;
    void sessionService
      .checkRecovery(file)
      .then((source) => {
        if (revision !== activeIntentRef.current || activeKeyRef.current !== sessionId) return;
        if (source) setRecoverySource(source);
        // 无目标的 hint 仍会撤销上个项目的预热，不能让失效目录回退到家目录启动。
        return prefetchService.notifyActive(
          source ? { intent: "open" } : { sessionId, sessionFile: file, cwd, intent: "open" },
        );
      })
      .catch(() => {});
  }, []);

  const openSessionFile = useCallback(
    async (file: string, cwd?: string, recoveredId?: SessionId): Promise<void> => {
      // 用户转向历史会话：待用新会话 id 作废（预热实例由主进程随 hint 变化清理，A3）
      pendingNewChatRef.current = null;
      // 乐观 pending 条目：只切 active，不 start/读盘（进程可能已在跑）
      const pendingId = sessionIdFromPendingFile(file);
      if (pendingId) {
        const bucket = bucketsStateRef.current.buckets.get(pendingId);
        if (bucket) {
          setState((prev) => {
            let next = setActiveKey(prev, pendingId);
            if (cwd) next = patchBucket(next, pendingId, { cwd });
            return next;
          });
          bindActive(pendingId);
          setSwitchingToFile(null);
          navigate("session");
          rematerializeSidebar();
          return;
        }
      }

      const st = bucketsStateRef.current;
      // 优先 fileIndex，其次 start 成功时缓存的 file→sessionId（reload 后 fileIndex 可能为空）
      const existingId =
        recoveredId ?? st.fileIndex.get(file) ?? sessionIdByFileRef.current.get(file) ?? undefined;
      const existing = existingId ? st.buckets.get(existingId) : undefined;
      const hasLive =
        Boolean(recoveredId) ||
        Boolean(existing?.processAlive) ||
        isFileProcessAlive(st, file) ||
        Boolean(existingId && st.buckets.get(existingId)?.processAlive);

      if (existingId && hasLive) {
        setState((prev) => {
          let next = setActiveKey(prev, existingId);
          next = patchBucket(next, existingId, {
            ...(recoveredId ? { processAlive: true, phase: "idle" as const } : {}),
            sessionFile: file,
            cwd: cwd ?? next.buckets.get(existingId)?.cwd ?? null,
          });
          next = clearAttention(next, file);
          return next;
        });
        bindActive(existingId);
        notifySessionRuntimeContext(existingId, {
          cwd: cwd ?? existing?.cwd ?? null,
          sessionFile: file,
          processAlive: true,
        });
        void prefetchService
          .notifyActive({
            sessionId: existingId,
            sessionFile: file,
            cwd: cwd ?? existing?.cwd ?? null,
            intent: "open",
          })
          .catch(() => {});
        setSwitchingToFile(null);
        navigate("session");
        void refreshModelState();
        if (!existing?.transcriptReady || existing.entries.length === 0) {
          // 热分支切换中 switchingToFile 已为 null，发送不被锁挡：
          // 兜底装载同样走合并守卫，避免清掉加载窗口期的乐观用户消息（§3.3）
          const startedAt = allSessionsRef.current.find((s) => s.file === file)?.startedAt;
          try {
            const { messages, fileChanges } = await sessionService.readTranscript(file);
            setState((prev) =>
              loadMessagesIntoBucket(prev, existingId, messages, startedAt, fileChanges),
            );
            setState((prev) =>
              patchBucket(prev, existingId, { transcriptReady: true, phase: "idle" }),
            );
          } catch {
            const messages = await sessionService.messages(existingId);
            setState((prev) => loadMessagesIntoBucket(prev, existingId, messages, startedAt));
            setState((prev) => patchBucket(prev, existingId, { transcriptReady: true }));
          }
        }
        void refreshSessions();
        return;
      }

      // 已有 file→sessionId 时直接用权威 id，避免每次冷启动都生成新的 sess_ui_*
      // 导致与扩展 View 的 sessionId 永远对不上
      const openId = existingId ?? newLocalSessionId();

      // 连续两次点击同一冷会话：桶里已有装载好的历史 → 复用同桶，不重读盘（§3.1）。
      // 能找到同桶依赖初始 setState 的 sessionFile patch 写入的 fileIndex，
      // 丢了那行这里会 newLocalSessionId 分裂出第二个桶。
      if (existing?.transcriptReady && existing.entries.length > 0) {
        setState((prev) => {
          let next = patchBucket(prev, openId, {
            sessionFile: file,
            cwd: cwd ?? prev.buckets.get(openId)?.cwd ?? null,
            switching: false,
            phase: "idle",
          });
          next = setActiveKey(next, openId);
          next = clearAttention(next, file);
          return next;
        });
        bindActive(openId);
        // 冷打开：零 spawn，但登记 Catalog context（能力入口可见）
        notifySessionRuntimeContext(openId, {
          cwd: cwd ?? existing?.cwd ?? null,
          sessionFile: file,
          processAlive: false,
        });
        checkColdHistory(openId, file, cwd ?? existing?.cwd ?? null);
        setSwitchingToFile(null);
        navigate("session");
        void refreshModelState();
        void refreshSessions();
        return;
      }

      const switchId = (existing?.switchId ?? 0) + 1;
      openBucketByFileRef.current.set(file, { bucketId: openId, switchId });
      setSwitchingToFile(file);
      notifySessionRuntimeContext(openId, { cwd: cwd ?? null, sessionFile: file });
      setState((prev) => {
        let next = ensureBucket(prev, openId);
        // sessionFile patch 顺带写 fileIndex：懒加载后这是冷会话同桶复用的唯一依赖
        next = patchBucket(next, openId, {
          sessionFile: file,
          cwd: cwd ?? prev.buckets.get(openId)?.cwd ?? null,
          switching: true,
          switchId,
          transcriptReady: false,
          phase: "idle",
        });
        next = applyEntries(next, openId, { type: "clear" });
        next = setActiveKey(next, openId);
        next = clearAttention(next, file);
        return next;
      });
      bindActive(openId);
      navigate("session");
      // 冷打开不再 spawn：modelLabel 刷新显式补上（现状挂在 startPromise 里，§3.1），
      // 冷目标走 getModelState 的 A5 回退展示 pi 配置默认模型
      void refreshModelState();
      checkColdHistory(openId, file, cwd ?? null);

      const startedAt = allSessionsRef.current.find((s) => s.file === file)?.startedAt;

      /** 注册仍是本次打开（未被更新的打开覆盖）时才允许落桶 / 收尾。 */
      const isCurrentOpen = (): boolean => {
        const reg = openBucketByFileRef.current.get(file);
        return Boolean(reg && reg.bucketId === openId && reg.switchId === switchId);
      };

      /** switchId 挂在本桶上；桶不存在则视为过期。 */
      const isStale = (): boolean => {
        const cur = bucketsStateRef.current.buckets.get(openId);
        return cur == null || cur.switchId !== switchId;
      };

      await sessionService
        .readTranscript(file)
        .then(({ messages, fileChanges }) => {
          if (!isCurrentOpen()) return;
          if (isStale()) return;
          // 竞态守卫（§3.3）：用户抢在落桶前发送时合并落桶，
          // 不走整体替换清掉乐观插入的用户消息
          setState((prev) =>
            loadMessagesIntoBucket(prev, openId, messages, startedAt, fileChanges),
          );
          setState((prev) =>
            patchBucket(prev, openId, { transcriptReady: true, switching: false, phase: "idle" }),
          );
        })
        .catch(() => {});

      if (isCurrentOpen()) {
        openBucketByFileRef.current.delete(file);
        const cur = bucketsStateRef.current.buckets.get(openId);
        if (!cur || cur.switchId === switchId || cur.switchId === 0) {
          setSwitchingToFile(null);
          setState((prev) => patchBucket(prev, openId, { switching: false }));
        }
        void refreshSessions();
      }
    },
    [
      bindActive,
      checkColdHistory,
      navigate,
      refreshModelState,
      refreshSessions,
      rematerializeSidebar,
      setState,
    ],
  );

  const recoverToProject = useCallback(
    async (projectId: string, projectDir: string) => {
      const revision = activeIntentRef.current;
      const originProject = readSelectedProjectId();
      if (!recoverySource || recoverySource.file !== activeSessionFile) return;
      const branch = await sessionService.recover({
        source: recoverySource,
        projectId,
        projectDir,
      });
      sessionIdByFileRef.current.set(branch.file, branch.runtimeId);
      void loadSessions();
      // 已确认的分支可在后台完成，但迟到的结果不得覆盖另一场导航。
      if (
        revision !== activeIntentRef.current ||
        originProject !== readSelectedProjectId() ||
        pageRef.current !== "session"
      )
        return;
      selectProject(branch.projectId);
      revealProjectFolders([branch.projectId]);
      await openSessionFile(branch.file, branch.cwd, branch.runtimeId);
    },
    [
      activeSessionFile,
      loadSessions,
      openSessionFile,
      readSelectedProjectId,
      recoverySource,
      revealProjectFolders,
      selectProject,
    ],
  );

  // 读 ref 而非 bucketsState：buckets 每帧都是新 Map，作为依赖会让 meta context
  // 跟着流式 delta 每帧重算（消费方只在调用时取最新值，不需要渲染期快照）。
  const getSessionFileById = useCallback(
    (sessionId: string): string | null =>
      bucketsStateRef.current.buckets.get(sessionId)?.sessionFile ?? null,
    [],
  );

  /** JSONL 路径 → 运行时 SessionId（后台进程归属查询用）；无存活实例为 null。 */
  const getSessionIdForFile = useCallback((file: string): SessionId | null => {
    const st = bucketsStateRef.current;
    return st.fileIndex.get(file) ?? sessionIdByFileRef.current.get(file) ?? null;
  }, []);

  const bindVoiceDraft = useCallback(
    (sessionId: string) => {
      const bucket = bucketsStateRef.current.buckets.get(sessionId);
      const target = composerDraftKey(sessionId, null);
      if (bucket?.phase === "empty") {
        if (activeKeyRef.current === sessionId)
          drafts.move(composerDraftKey(sessionId, bucket.cwd, "empty"), target);
        setState((prev) => patchBucket(prev, sessionId, { phase: "idle" }));
      }
      return drafts.bind(target);
    },
    [drafts, setState],
  );

  const metaValue = useMemo<SessionMetaValue>(
    () => ({
      phase,
      activeSessionId: bucketsState.activeKey,
      allSessions,
      activeSessionFile,
      navigationRevision,
      readNavigationRevision,
      attentionFiles: bucketsState.attentionFiles,
      runningFiles,
      pinnedFiles,
      globalPinnedFiles,
      archivedFiles,
      sessionOrder,
      processAlive,
      liveSessionCount,
      switchingTo: switchingToFile,
      transcriptReady,
      startPending,
      modelLabel,
      modelProvider,
      modelId,
      modelInput,
      compacting: activeBucket?.compacting === true,
      sessionWorkingDir,
      firstUserText,
      readLastUserText,
      ensureSession,
      bindVoiceDraft,
      getSlashCommands,
      newSession,
      setSessionOrder,
      togglePin,
      toggleGlobalPin,
      markSessionUnread,
      archiveSession,
      unarchiveSession,
      renameSession,
      removeSession,
      endSessionProcess,
      isFileProcessAlive: isFileProcessAliveCb,
      isFileRunning: isFileRunningCb,
      send,
      stop,
      canRetryLastUser,
      retryLastUserMessage,
      readUserHistory,
      addSnapshot,
      openSessionFile,
      recoverySource: processAlive ? null : recoverySource,
      recoverToProject,
      refreshSidebarSessions: refreshSessions,
      getSessionFileById,
      getSessionIdForFile,
      refreshModelState,
      refreshContextUsage,
    }),
    [
      phase,
      bucketsState.activeKey,
      allSessions,
      activeSessionFile,
      navigationRevision,
      readNavigationRevision,
      bucketsState.attentionFiles,
      runningFiles,
      pinnedFiles,
      globalPinnedFiles,
      archivedFiles,
      sessionOrder,
      processAlive,
      liveSessionCount,
      switchingToFile,
      transcriptReady,
      startPending,
      modelLabel,
      modelProvider,
      modelId,
      modelInput,
      activeBucket?.compacting,
      sessionWorkingDir,
      firstUserText,
      readLastUserText,
      ensureSession,
      bindVoiceDraft,
      getSlashCommands,
      newSession,
      setSessionOrder,
      togglePin,
      toggleGlobalPin,
      markSessionUnread,
      archiveSession,
      unarchiveSession,
      renameSession,
      removeSession,
      endSessionProcess,
      isFileProcessAliveCb,
      isFileRunningCb,
      send,
      stop,
      canRetryLastUser,
      retryLastUserMessage,
      readUserHistory,
      addSnapshot,
      openSessionFile,
      recoverySource,
      recoverToProject,
      getSessionFileById,
      getSessionIdForFile,
      refreshModelState,
      refreshContextUsage,
      refreshSessions,
    ],
  );

  const transcriptValue = useMemo<SessionTranscriptValue>(() => ({ entries }), [entries]);
  const usageValue = useMemo<SessionContextUsageValue>(
    () => ({
      entries: activeBucket?.contextUsageEntries ?? EMPTY_USAGE_ENTRIES,
      sessionStats: activeBucket?.sessionStats ?? null,
      contextWindow:
        activeBucket?.contextWindow ??
        activeBucket?.sessionStats?.contextUsage?.contextWindow ??
        null,
      autoCompactionEnabled: activeBucket?.autoCompactionEnabled === true,
    }),
    [
      activeBucket?.contextUsageEntries,
      activeBucket?.sessionStats,
      activeBucket?.contextWindow,
      activeBucket?.autoCompactionEnabled,
    ],
  );
  const queueValue = useMemo<SessionQueueValue>(
    () => ({
      queue: activeBucket?.queue ?? EMPTY_QUEUE,
      queueClearing: activeBucket?.queueClearing ?? false,
      takeBackQueuedItem,
      discardQueuedItem,
      convertQueuedItem,
      moveQueuedItem,
    }),
    [
      activeBucket?.queue,
      activeBucket?.queueClearing,
      takeBackQueuedItem,
      discardQueuedItem,
      convertQueuedItem,
      moveQueuedItem,
    ],
  );

  return (
    <SessionMetaContext.Provider value={metaValue}>
      <SessionTranscriptContext.Provider value={transcriptValue}>
        <SessionContextUsageContext.Provider value={usageValue}>
          <SessionQueueContext.Provider value={queueValue}>{children}</SessionQueueContext.Provider>
        </SessionContextUsageContext.Provider>
      </SessionTranscriptContext.Provider>
    </SessionMetaContext.Provider>
  );
}

/** 低频会话元数据：流式 delta 时引用稳定，不触发重渲染。 */
export function useSessionMeta(): SessionMetaValue {
  const ctx = useContext(SessionMetaContext);
  if (!ctx) throw new Error("useSessionMeta 必须在 SessionProvider 内使用");
  return ctx;
}

/** 高频会话文档流：仅需要 entries 的组件订阅。 */
export function useSessionEntries(): SessionEntry[] {
  const ctx = useContext(SessionTranscriptContext);
  if (!ctx) throw new Error("useSessionEntries 必须在 SessionProvider 内使用");
  return ctx.entries;
}

/** 用量只订阅统计边界；完整指标在浮窗挂载后按需派生。 */
export function useSessionContextUsage(): SessionContextUsageValue {
  const ctx = useContext(SessionContextUsageContext);
  if (!ctx) throw new Error("useSessionContextUsage 必须在 SessionProvider 内使用");
  return ctx;
}

/** 队列快照与单条动作：只在快照变化时换引用（流式 delta 不触发）。 */
export function useSessionQueue(): SessionQueueValue {
  const ctx = useContext(SessionQueueContext);
  if (!ctx) throw new Error("useSessionQueue 必须在 SessionProvider 内使用");
  return ctx;
}
