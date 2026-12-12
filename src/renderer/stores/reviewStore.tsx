import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  GitChange,
  GitCommitResult,
  GitDiscardResult,
  GitPushPlan,
  GitPushResult,
} from "../../shared/ipc";
import { gitService } from "../services/gitService";
import { sessionService } from "../services/sessionService";
import { turnFileChangesService } from "../services/turnFileChangesService";
import type { ChangeFocusHit } from "../utils/reviewFocus";
import { createReviewRefreshScheduler } from "../utils/reviewRefreshScheduler";
import {
  type ReviewRollbackPlan,
  ReviewRoundState,
  selectedVisibleChange,
} from "../utils/reviewRoundState";
import {
  emptyRollbackInspect,
  inspectRollbackPlan,
  type RollbackBlockReason,
  type RollbackInspect,
  rollbackBlockReasonText,
  rollbackInspectionChanged,
} from "../utils/rollbackLastRound";
import type { TurnCapture } from "../utils/turnFileChangesCoordinator";
import { useSessionMeta } from "./sessionStore";

/** 审查面板状态机（docs/design/04 §17）。 */
export type ReviewPhase =
  | "noWorkspace" // 没有项目 / 会话工作目录
  | "loading" // 首次读取
  | "ready" // 仓库已读取（changes 可能为空 = 工作区干净）
  | "notRepo" // 目录不是 git 仓库
  | "error"; // git 命令失败

/**
 * 变更筛选模式（参照 docs/审查页面ui 的顶部下拉）。
 * - unstaged：未暂存 + 未跟踪（工作区相对暂存区）
 * - staged：已暂存（暂存区相对 HEAD）
 * - all：全部工作区变更
 * - lastRound：最近一轮 Agent 任务产生的变更（与任务开始前快照对比）
 */
export type ReviewFilterMode = "unstaged" | "staged" | "all" | "lastRound";

/** 审查面板二级视图：变更列表 / 提交图谱。 */
export type ReviewView = "changes" | "graph";

/** Agent 收口后补刷，覆盖最后一次文件写入与状态刷新之间的竞态。 */
const AGENT_REFRESH_DELAY_MS = 250;
/** Review tab 重新可见时的数据保鲜期，过期才后台重读（避免切 Tab 反复执行 git）。 */
const STALE_MS = 15000;

/** 变更条目的稳定标识：同一路径可在 staged/unstaged 两层各出现一次。 */
export function changeKey(change: Pick<GitChange, "layer" | "path">): string {
  return `${change.layer}|${change.path}`;
}

/** 从变更条目提取去重路径；includeOld 时一并纳入 rename/copy 的原路径（暂存删除 / 撤销重命名需要）。 */
function changesToPaths(changes: GitChange[], includeOld: boolean): string[] {
  const set = new Set<string>();
  for (const change of changes) {
    if (change.path) set.add(change.path);
    if (includeOld && change.oldPath) set.add(change.oldPath);
  }
  return [...set];
}

interface ReviewSummary {
  /** 去重后的变更文件数。 */
  files: number;
  additions: number;
  deletions: number;
}

interface ReviewStoreValue {
  /** 会话工作目录（审查绑定的锚点）。 */
  cwd: string | null;
  phase: ReviewPhase;
  /** 已有数据时的后台刷新（区别于首次 loading）。 */
  refreshing: boolean;
  error: string | null;
  repoRoot: string | null;
  changes: GitChange[];
  staged: GitChange[];
  unstaged: GitChange[];
  untracked: GitChange[];
  /** 最近一轮 Agent 任务前后的变更差集。 */
  lastRound: GitChange[];
  /** 撤销/审阅只绑定这一轮的卡片。 */
  lastRoundAnchor: string | null;
  summary: ReviewSummary;
  lastUpdated: number | null;
  /** 每次成功刷新递增：diff 缓存失效依据。 */
  changesVersion: number;
  /** 当前筛选模式。 */
  filterMode: ReviewFilterMode;
  setFilterMode: (mode: ReviewFilterMode) => void;
  /** 当前审查视图（变更 / 图谱）。 */
  reviewView: ReviewView;
  setReviewView: (view: ReviewView) => void;
  /** 提交图谱的手动刷新计数（刷新按钮递增；停靠/浮窗两种宿主共用）。 */
  graphRefreshSeq: number;
  bumpGraphRefresh: () => void;
  /** 按当前筛选模式得到的文件列表（已排序）。 */
  visibleChanges: GitChange[];
  selectedKey: string | null;
  selectedChange: GitChange | null;
  selectChange: (change: GitChange) => void;
  clearSelection: () => void;
  /**
   * 聚焦一个已匹配到的变更条目（会话区编辑汇总卡点开文件）：
   * 筛选口径切到命中所在的那个范围，视图回到「变更」，选中这一行。
   */
  focusChange: (hit: ChangeFocusHit) => void;
  refresh: () => Promise<void>;
  /** Review 面板可见时调用：数据过期才刷新，保证切 Tab 不重复执行 git。 */
  refreshIfStale: () => void;
  /** 是否具备可回滚的上一轮快照且列表非空。 */
  canRollback: boolean;
  /** 不可撤销时的原因（ready = 可撤销）。供禁用 tooltip / 空态文案。 */
  rollbackBlockReason: RollbackBlockReason;
  /** 回滚进行中。 */
  rollingBack: boolean;
  /**
   * 回滚确认弹窗（状态提升：全局快捷键与两处按钮触发同一确认流）。
   * requestRollbackPrompt 打开弹窗并异步核对；confirm 执行回滚并收起。
   */
  rollbackPromptOpen: boolean;
  rollbackPromptInspect: RollbackInspect | null;
  requestRollbackPrompt: (targets?: GitChange[]) => void;
  dismissRollbackPrompt: () => void;
  confirmRollbackPrompt: () => Promise<{ restored: number; deleted: number } | null>;
  /** 写操作进行中（暂存/取消暂存/丢弃/提交/推送）。 */
  writing: boolean;
  /** 暂存指定变更（含 rename 原路径）。 */
  stageChanges: (targets: GitChange[]) => Promise<void>;
  /** 取消暂存指定变更。 */
  unstageChanges: (targets: GitChange[]) => Promise<void>;
  /** 丢弃普通工作区变更；快照条目必须走统一撤销确认。 */
  discardChanges: (targets: GitChange[]) => Promise<GitDiscardResult>;
  /** 提交已暂存改动（手写提交信息）。 */
  commit: (message: string) => Promise<GitCommitResult>;
  /** 读取推送计划（供二次确认复述）；不改动仓库。 */
  fetchPushPlan: () => Promise<GitPushPlan>;
  /** 按给定计划推送（调用方已完成二次确认）。 */
  push: (plan: GitPushPlan) => Promise<GitPushResult>;
}

const ReviewStoreContext = createContext<ReviewStoreValue | null>(null);

/** 审查状态模型：Git Changes → Review Model → UI（docs/design/04 §23）。 */
export function ReviewProvider({ children }: { children: ReactNode }) {
  const { sessionWorkingDir, activeSessionId } = useSessionMeta();
  const [phase, setPhase] = useState<ReviewPhase>("noWorkspace");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [repoRoot, setRepoRoot] = useState<string | null>(null);
  const [changes, setChanges] = useState<GitChange[]>([]);
  const [lastRound, setLastRound] = useState<GitChange[]>([]);
  const [lastRoundAnchor, setLastRoundAnchor] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [changesVersion, setChangesVersion] = useState(0);
  const [filterMode, setFilterMode] = useState<ReviewFilterMode>("unstaged");
  const [reviewView, setReviewView] = useState<ReviewView>("changes");
  const [graphRefreshSeq, setGraphRefreshSeq] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [roundReady, setRoundReady] = useState(false);
  const roundRef = useRef(new ReviewRoundState());
  const consumedRoundsRef = useRef(
    new Map<string, { version: number; all: boolean; paths: string[] }>(),
  );
  const importedCaptureRef = useRef<{ sessionId: string; version: number } | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [rollbackPromptOpen, setRollbackPromptOpen] = useState(false);
  const [rollbackPromptInspect, setRollbackPromptInspect] = useState<RollbackInspect | null>(null);
  const rollbackPromptRef = useRef<ReviewRollbackPlan | null>(null);
  const rollbackPromptInspectRef = useRef<RollbackInspect | null>(null);
  const promptSeqRef = useRef(0);
  const mutationBusyRef = useRef(false);
  /** Git 写操作进行中（暂存/取消暂存/丢弃/提交/推送）。 */
  const [writing, setWriting] = useState(false);
  /** clearRollbackState 记录的原因；canRollback 时覆盖为 ready。 */
  const [storedBlockReason, setStoredBlockReason] = useState<RollbackBlockReason>("noSession");

  const cwdRef = useRef<string | null>(sessionWorkingDir);
  cwdRef.current = sessionWorkingDir;
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const lastUpdatedRef = useRef<number | null>(null);
  const seqRef = useRef(0);
  const refreshSchedulerRef = useRef<ReturnType<typeof createReviewRefreshScheduler> | null>(null);

  /** 作废「上一轮」回滚能力：丢掉快照、HEAD 锚点与本轮差异。 */
  const clearRollbackState = useCallback((reason: RollbackBlockReason = "empty"): void => {
    roundRef.current.reset(cwdRef.current, activeSessionIdRef.current);
    promptSeqRef.current += 1;
    rollbackPromptRef.current = null;
    rollbackPromptInspectRef.current = null;
    setRollbackPromptOpen(false);
    setRollbackPromptInspect(null);
    setRoundReady(false);
    setLastRound([]);
    setLastRoundAnchor(null);
    setStoredBlockReason(reason);
  }, []);

  const applyResult = useCallback(
    (result: Awaited<ReturnType<typeof gitService.status>>) => {
      const updatedAt = Date.now();
      setLastUpdated(updatedAt);
      lastUpdatedRef.current = updatedAt;
      setRefreshing(false);
      setError(null);
      if (result.repoRoot === null) {
        setPhase("notRepo");
        setRepoRoot(null);
        setChanges([]);
        setSelectedKey(null);
        clearRollbackState("notRepo");
        return;
      }
      setPhase("ready");
      setRepoRoot(result.repoRoot);
      setChanges(result.changes);
      setChangesVersion((v) => v + 1);

      // 用户（或 agent）已提交：HEAD 相对本轮锚点变了 → 回滚语义失效，立刻清理
      const round = roundRef.current;
      const baseline = round.baseline;
      if (baseline && result.headOid !== baseline.expectedHeadOid) {
        clearRollbackState("committed");
      } else if (baseline) {
        const roundChanges = round.applyChanges(round.version, result.snapshotChanges ?? []);
        if (roundChanges) setLastRound(roundChanges);
        setRoundReady(true);
      }

      // 本轮可能把文件改回 HEAD；这类条目仅存在于快照差异中，仍须保留选中详情。
      setSelectedKey((prev) =>
        prev &&
        [...result.changes, ...(result.snapshotChanges ?? [])].some((c) => changeKey(c) === prev)
          ? prev
          : null,
      );
    },
    [clearRollbackState],
  );

  const performRefresh = useCallback(async (): Promise<void> => {
    const cwd = cwdRef.current;
    if (!cwd) return;
    const seq = ++seqRef.current;
    const roundSeq = roundRef.current.version;
    const baseline = roundRef.current.baseline;
    const sessionId = activeSessionIdRef.current;
    setRefreshing(true);
    setPhase((prev) =>
      prev === "ready" || prev === "notRepo" || prev === "error" ? prev : "loading",
    );
    try {
      const result = await gitService.status(cwd, baseline?.before, baseline?.after);
      if (
        seqRef.current !== seq ||
        roundRef.current.version !== roundSeq ||
        cwdRef.current !== cwd ||
        activeSessionIdRef.current !== sessionId
      )
        return;
      if (roundRef.current.baseline?.after !== baseline?.after) {
        setRefreshing(false);
        return;
      }
      applyResult(result);
    } catch (err) {
      if (
        seqRef.current !== seq ||
        roundRef.current.version !== roundSeq ||
        cwdRef.current !== cwd ||
        activeSessionIdRef.current !== sessionId
      )
        return;
      setPhase("error");
      setRefreshing(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [applyResult]);

  if (refreshSchedulerRef.current === null) {
    refreshSchedulerRef.current = createReviewRefreshScheduler(performRefresh);
  }

  const refresh = useCallback(
    (): Promise<void> => refreshSchedulerRef.current?.refresh() ?? Promise.resolve(),
    [],
  );

  const scheduleRefresh = useCallback((delayMs: number): void => {
    refreshSchedulerRef.current?.schedule(delayMs);
  }, []);

  // 目录或会话变化都切换回滚域；同一仓库的其他会话不能继承本轮快照。
  useEffect(() => {
    seqRef.current += 1;
    clearRollbackState(activeSessionId ? "noSnapshot" : "noSession");
    refreshSchedulerRef.current?.reset();
    lastUpdatedRef.current = null;
    setLastUpdated(null);
    setRepoRoot(null);
    setChanges([]);
    setSelectedKey(null);
    setError(null);
    setRefreshing(false);
    setRollbackPromptOpen(false);
    setRollbackPromptInspect(null);
    if (!sessionWorkingDir) {
      setPhase("noWorkspace");
      clearRollbackState("noSession");
      return;
    }
    setPhase("loading");
    void refresh();
  }, [sessionWorkingDir, activeSessionId, refresh, clearRollbackState]);

  // 总结采样覆盖所有会话；审阅只导入当前会话已完成且归属明确的一轮。
  useEffect(() => {
    let importedVersion: number | null = null;
    const coordinator = turnFileChangesService.coordinator;
    const sync = (capture: TurnCapture): void => {
      if (
        capture.sessionId !== activeSessionIdRef.current ||
        capture.cwd !== sessionWorkingDir ||
        coordinator.get(capture.sessionId)?.version !== capture.version
      )
        return;
      if (importedVersion !== capture.version) {
        importedVersion = capture.version;
        importedCaptureRef.current = { sessionId: capture.sessionId, version: capture.version };
        const consumed = consumedRoundsRef.current.get(capture.sessionId);
        if (consumed && consumed.version !== capture.version)
          consumedRoundsRef.current.delete(capture.sessionId);
        clearRollbackState("noSnapshot");
        seqRef.current += 1;
        refreshSchedulerRef.current?.reset();
        setRefreshing(false);
      }
      if (!capture.summary) return;
      const consumed = consumedRoundsRef.current.get(capture.sessionId);
      if (consumed?.version === capture.version && consumed.all) {
        clearRollbackState("empty");
        return;
      }
      if (capture.summary.status !== "ready" || !capture.before || !capture.after) {
        clearRollbackState("noSnapshot");
        return;
      }
      const round = roundRef.current;
      const version = round.start();
      round.capture(version, "before", capture.before);
      round.settle();
      round.capture(version, "after", capture.after);
      if (consumed?.version === capture.version) round.exclude(consumed.paths);
      if (round.headChanged) {
        clearRollbackState("committed");
        return;
      }
      setLastRoundAnchor(capture.anchor);
      seqRef.current += 1;
      scheduleRefresh(0);
    };
    const unsubscribe = coordinator.subscribe(sync);
    if (activeSessionId) {
      const capture = coordinator.get(activeSessionId);
      if (capture) sync(capture);
    }
    const unsubscribeEvents = sessionService.subscribe((message) => {
      if (message.sessionId !== activeSessionIdRef.current) return;
      const events =
        message.type === "event"
          ? [message.payload]
          : message.type === "eventBatch"
            ? message.payload
            : [];
      for (const event of events) {
        if (event.type === "tool_execution_end") scheduleRefresh(150);
        else if (event.type === "agent_settled") scheduleRefresh(AGENT_REFRESH_DELAY_MS);
      }
    });
    return () => {
      unsubscribe();
      unsubscribeEvents();
    };
  }, [activeSessionId, sessionWorkingDir, scheduleRefresh, clearRollbackState]);

  useEffect(
    () => () => {
      seqRef.current += 1;
      roundRef.current.reset();
      promptSeqRef.current += 1;
      refreshSchedulerRef.current?.reset();
    },
    [],
  );

  const refreshIfStale = useCallback((): void => {
    if (!cwdRef.current) return;
    const last = lastUpdatedRef.current;
    if (last === null || Date.now() - last > STALE_MS) scheduleRefresh(0);
  }, [scheduleRefresh]);

  const selectChange = useCallback((change: GitChange): void => {
    setSelectedKey(changeKey(change));
  }, []);

  const clearSelection = useCallback((): void => {
    setSelectedKey(null);
  }, []);

  const focusChange = useCallback((hit: ChangeFocusHit): void => {
    // 入口展示的是哪个范围，面板就切到哪个范围（与「审阅」按钮 / 监控卡改动行同一套做法）
    setFilterMode(hit.source === "lastRound" ? "lastRound" : "all");
    // 定点点开某个文件：停在图谱视图会让点击看起来没反应
    setReviewView("changes");
    setSelectedKey(changeKey(hit.change));
  }, []);

  const bumpGraphRefresh = useCallback((): void => {
    setGraphRefreshSeq((n) => n + 1);
  }, []);

  const beginMutation = useCallback((): void => {
    if (mutationBusyRef.current) throw new Error(rollbackBlockReasonText("rolling"));
    mutationBusyRef.current = true;
    setWriting(true);
  }, []);

  const endMutation = useCallback((): void => {
    mutationBusyRef.current = false;
    setWriting(false);
  }, []);

  // --- Git 写操作（docs/design 30 §2.1）：成功后统一 refresh，失败向调用方抛出供 toast ---
  const stageChanges = useCallback(
    async (targets: GitChange[]): Promise<void> => {
      const cwd = cwdRef.current;
      if (!cwd) throw new Error("没有可用的工作目录");
      const paths = changesToPaths(targets, true);
      if (paths.length === 0) return;
      beginMutation();
      try {
        await gitService.stage({ cwd, paths });
        await refresh();
      } finally {
        endMutation();
      }
    },
    [refresh, beginMutation, endMutation],
  );

  const unstageChanges = useCallback(
    async (targets: GitChange[]): Promise<void> => {
      const cwd = cwdRef.current;
      if (!cwd) throw new Error("没有可用的工作目录");
      const paths = changesToPaths(targets, true);
      if (paths.length === 0) return;
      beginMutation();
      try {
        await gitService.unstage({ cwd, paths });
        await refresh();
      } finally {
        endMutation();
      }
    },
    [refresh, beginMutation, endMutation],
  );

  const discardChanges = useCallback(
    async (targets: GitChange[]): Promise<GitDiscardResult> => {
      const cwd = cwdRef.current;
      if (!cwd) throw new Error("没有可用的工作目录");
      const paths = changesToPaths(targets, true);
      if (paths.length === 0) throw new Error("没有需要丢弃的路径");
      if (targets.some((change) => change.snapshot)) {
        throw new Error(rollbackBlockReasonText("noSnapshot"));
      }
      const version = roundRef.current.version;
      beginMutation();
      try {
        const result = await gitService.discard({ cwd, paths });
        if (cwdRef.current === cwd && roundRef.current.version === version) setSelectedKey(null);
        await refresh();
        return result;
      } finally {
        endMutation();
      }
    },
    [refresh, beginMutation, endMutation],
  );

  const commit = useCallback(
    async (message: string): Promise<GitCommitResult> => {
      const cwd = cwdRef.current;
      if (!cwd) throw new Error("没有可用的工作目录");
      const version = roundRef.current.version;
      beginMutation();
      try {
        const result = await gitService.commit({ cwd, message });
        // 提交后 HEAD 变了，“上一轮”回滚语义失效（applyResult 会自动清理），清选中并重读
        if (cwdRef.current === cwd && roundRef.current.version === version) setSelectedKey(null);
        await refresh();
        return result;
      } finally {
        endMutation();
      }
    },
    [refresh, beginMutation, endMutation],
  );

  const fetchPushPlan = useCallback(async (): Promise<GitPushPlan> => {
    const cwd = cwdRef.current;
    if (!cwd) throw new Error("没有可用的工作目录");
    return gitService.pushPlan(cwd);
  }, []);

  const push = useCallback(
    async (plan: GitPushPlan): Promise<GitPushResult> => {
      const cwd = cwdRef.current;
      if (!cwd) throw new Error("没有可用的工作目录");
      beginMutation();
      try {
        return await gitService.push({
          cwd,
          remote: plan.remote,
          branch: plan.branch,
          setUpstream: !plan.hasUpstream,
        });
      } finally {
        endMutation();
      }
    },
    [beginMutation, endMutation],
  );

  const isCurrentPlan = useCallback((plan: ReviewRollbackPlan): boolean => {
    return (
      cwdRef.current === plan.cwd &&
      activeSessionIdRef.current === plan.sessionId &&
      roundRef.current.accepts(plan)
    );
  }, []);

  const inspectRollback = useCallback(
    (plan: ReviewRollbackPlan): Promise<RollbackInspect> =>
      inspectRollbackPlan(plan, gitService.compareSnapshot),
    [],
  );

  const executeRollback = useCallback(
    async (
      plan: ReviewRollbackPlan,
      expectedWorktree: RollbackInspect["expectedWorktree"],
    ): Promise<{
      restored: number;
      deleted: number;
    } | null> => {
      if (!isCurrentPlan(plan)) return null;
      const imported = importedCaptureRef.current;
      const captureVersion = imported?.sessionId === plan.sessionId ? imported.version : null;
      beginMutation();
      setRollingBack(true);
      // 读取中的旧差异不能在部分撤销成功后把已消耗路径重新放回。
      seqRef.current += 1;
      setRefreshing(false);
      try {
        const result = await gitService.rollback({
          cwd: plan.cwd,
          treeOid: plan.before,
          expectedHeadOid: plan.expectedHeadOid,
          expectedWorktree,
          paths: [...plan.paths],
        });
        if (captureVersion !== null && plan.sessionId) {
          const previous = consumedRoundsRef.current.get(plan.sessionId);
          const paths = previous?.version === captureVersion ? previous.paths : [];
          consumedRoundsRef.current.set(plan.sessionId, {
            version: captureVersion,
            all: plan.wholeRound || (previous?.version === captureVersion && previous.all),
            paths: [...new Set([...paths, ...plan.paths])],
          });
        }
        if (!isCurrentPlan(plan)) return null;
        const remaining = roundRef.current.complete(plan);
        seqRef.current += 1;
        setRefreshing(false);
        if (plan.wholeRound) clearRollbackState("empty");
        else if (remaining) setLastRound(remaining);
        setSelectedKey(null);
        const completedVersion = roundRef.current.version;
        await refresh();
        return cwdRef.current === plan.cwd &&
          activeSessionIdRef.current === plan.sessionId &&
          roundRef.current.version === completedVersion
          ? result
          : null;
      } catch (error) {
        if (cwdRef.current !== plan.cwd || activeSessionIdRef.current !== plan.sessionId) {
          return null;
        }
        throw error;
      } finally {
        setRollingBack(false);
        endMutation();
      }
    },
    [isCurrentPlan, beginMutation, endMutation, clearRollbackState, refresh],
  );

  /** 整轮与逐文件共用同一份固定确认范围和冲突核对。 */
  const requestRollbackPrompt = useCallback(
    (targets?: GitChange[]): void => {
      if (mutationBusyRef.current) return;
      const plan = roundRef.current.plan(targets);
      if (!plan || !isCurrentPlan(plan)) return;
      const promptSeq = ++promptSeqRef.current;
      rollbackPromptRef.current = plan;
      const loading = emptyRollbackInspect(plan.paths.length, true);
      rollbackPromptInspectRef.current = loading;
      setRollbackPromptInspect(loading);
      setRollbackPromptOpen(true);
      void inspectRollback(plan).then((result) => {
        if (promptSeqRef.current !== promptSeq || !isCurrentPlan(plan)) return;
        rollbackPromptInspectRef.current = result;
        setRollbackPromptInspect(result);
      });
    },
    [inspectRollback, isCurrentPlan],
  );

  const dismissRollbackPrompt = useCallback((): void => {
    promptSeqRef.current += 1;
    rollbackPromptRef.current = null;
    rollbackPromptInspectRef.current = null;
    setRollbackPromptOpen(false);
    setRollbackPromptInspect(null);
  }, []);

  const confirmRollbackPrompt = useCallback(async (): Promise<{
    restored: number;
    deleted: number;
  } | null> => {
    const plan = rollbackPromptRef.current;
    const inspect = rollbackPromptInspectRef.current;
    if (!plan || !inspect || inspect.loading || inspect.error || mutationBusyRef.current)
      return null;
    if (!isCurrentPlan(plan)) {
      dismissRollbackPrompt();
      return null;
    }
    const promptSeq = ++promptSeqRef.current;
    const loading = { ...inspect, loading: true };
    rollbackPromptInspectRef.current = loading;
    setRollbackPromptInspect(loading);
    const checked = await inspectRollback(plan);
    if (promptSeqRef.current !== promptSeq || !isCurrentPlan(plan)) return null;
    rollbackPromptInspectRef.current = checked;
    setRollbackPromptInspect(checked);
    if (checked.error || rollbackInspectionChanged(inspect, checked) || mutationBusyRef.current) {
      return null;
    }
    dismissRollbackPrompt();
    return executeRollback(plan, checked.expectedWorktree);
  }, [dismissRollbackPrompt, executeRollback, inspectRollback, isCurrentPlan]);

  const rollbackBlockReason = useMemo<RollbackBlockReason>(() => {
    if (rollingBack) return "rolling";
    if (roundReady) return lastRound.length > 0 ? "ready" : "empty";
    if (!sessionWorkingDir) return "noSession";
    if (phase === "notRepo") return "notRepo";
    return storedBlockReason === "ready" ? "noSnapshot" : storedBlockReason;
  }, [rollingBack, roundReady, lastRound, storedBlockReason, sessionWorkingDir, phase]);

  const value = useMemo<ReviewStoreValue>(() => {
    const staged = changes.filter((c) => c.layer === "staged");
    const unstaged = changes.filter((c) => c.layer === "unstaged");
    const untracked = changes.filter((c) => c.layer === "untracked");
    const paths = new Set(changes.map((c) => c.path));
    let additions = 0;
    let deletions = 0;
    for (const change of changes) {
      if (change.additions !== null) additions += change.additions;
      if (change.deletions !== null) deletions += change.deletions;
    }
    const visibleChanges = sortChanges(
      filterMode === "staged"
        ? staged
        : filterMode === "unstaged"
          ? [...unstaged, ...untracked]
          : filterMode === "lastRound"
            ? lastRound
            : changes,
    );
    return {
      cwd: sessionWorkingDir,
      phase,
      refreshing,
      error,
      repoRoot,
      changes,
      staged,
      unstaged,
      untracked,
      lastRound,
      lastRoundAnchor,
      summary: { files: paths.size, additions, deletions },
      lastUpdated,
      changesVersion,
      filterMode,
      setFilterMode,
      reviewView,
      setReviewView,
      graphRefreshSeq,
      bumpGraphRefresh,
      visibleChanges,
      selectedKey,
      selectedChange: selectedVisibleChange(visibleChanges, selectedKey),
      selectChange,
      clearSelection,
      focusChange,
      refresh,
      refreshIfStale,
      canRollback: roundReady && lastRound.length > 0 && !writing,
      rollbackBlockReason,
      rollingBack,
      rollbackPromptOpen,
      rollbackPromptInspect,
      requestRollbackPrompt,
      dismissRollbackPrompt,
      confirmRollbackPrompt,
      writing,
      stageChanges,
      unstageChanges,
      discardChanges,
      commit,
      fetchPushPlan,
      push,
    };
  }, [
    sessionWorkingDir,
    phase,
    refreshing,
    error,
    repoRoot,
    changes,
    lastRound,
    lastRoundAnchor,
    lastUpdated,
    changesVersion,
    filterMode,
    reviewView,
    graphRefreshSeq,
    bumpGraphRefresh,
    selectedKey,
    selectChange,
    clearSelection,
    focusChange,
    refresh,
    refreshIfStale,
    roundReady,
    rollbackBlockReason,
    rollingBack,
    rollbackPromptOpen,
    rollbackPromptInspect,
    requestRollbackPrompt,
    dismissRollbackPrompt,
    confirmRollbackPrompt,
    writing,
    stageChanges,
    unstageChanges,
    discardChanges,
    commit,
    fetchPushPlan,
    push,
  ]);

  return <ReviewStoreContext.Provider value={value}>{children}</ReviewStoreContext.Provider>;
}

export function useReviewStore(): ReviewStoreValue {
  const ctx = useContext(ReviewStoreContext);
  if (!ctx) throw new Error("useReviewStore 必须在 ReviewProvider 内使用");
  return ctx;
}

/** 供面板排序/展示使用的稳定次序（layer 内按路径排序）。 */
export function sortChanges(changes: GitChange[]): GitChange[] {
  return [...changes].sort((a, b) => a.path.localeCompare(b.path));
}
