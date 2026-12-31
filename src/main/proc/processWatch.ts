import type { ProcessOrigin, SessionId } from "../../shared/ipc";

/**
 * 进程枚举快照的单行（Win32_Process 子集）。
 * 纯数据结构，便于 processWatch 的 diff / BFS 做单测。
 */
export interface ProcessSnapshotRow {
  pid: number;
  ppid: number;
  name: string;
  commandLine: string;
  /** CreationDate → Unix ms；未知为 0。 */
  startedAt: number;
  /** 工作集（字节）；详情页签的内存合计用，watcher 不看。 */
  workingSet?: number;
  /** UserModeTime + KernelModeTime（100ns ticks）；详情页签的 CPU 差值采样用，watcher 不看。 */
  cpuTicks?: number;
}

export type ProcessSnapshot = ReadonlyMap<number, ProcessSnapshotRow>;

const PROCESS_START_TOLERANCE_MS = 2000;

function startsAfter(left: ProcessSnapshotRow, right: ProcessSnapshotRow): boolean {
  return (
    left.startedAt > 0 &&
    right.startedAt > 0 &&
    left.startedAt - right.startedAt > PROCESS_START_TOLERANCE_MS
  );
}

function hasDifferentIdentity(left: ProcessSnapshotRow, right: ProcessSnapshotRow): boolean {
  return startsAfter(left, right) || startsAfter(right, left);
}

/** 中间层 shell / 宿主：只作树边，不单独登记。 */
const SHELL_WRAPPERS = new Set(
  [
    "conhost.exe",
    "openconsole.exe",
    "cmd.exe",
    "bash.exe",
    "sh.exe",
    "zsh.exe",
    "powershell.exe",
    "pwsh.exe",
    "wsl.exe",
    "wslhost.exe",
    "windowsterminal.exe",
    "winpty-agent.exe",
    "winpty.exe",
  ].map((s) => s.toLowerCase()),
);

/**
 * 默认服务模式（命令行 / Name 不区分大小写子串；`node .*--watch` 为正则）。
 * 误报可接受、漏报可再收紧——用户可在浮窗「忽略」。
 */
const SERVICE_SUBSTRINGS = [
  "vite",
  "next dev",
  "nuxt",
  "webpack",
  "react-scripts",
  "ng serve",
  "npm run dev",
  "pnpm dev",
  "yarn dev",
  "uvicorn",
  "gunicorn",
  "fastapi",
  "django",
  "runserver",
  "flask",
  "hypercorn",
  "php -s",
  "dotnet watch",
  "cargo watch",
  "compiledaemon",
];

const SERVICE_REGEXES = [/node\s+[^\n]*--watch/i, /ruby\s+[^\n]*server/i, /\bair\b/i];

/** 是否为 shell / 宿主包装层（不单独登记）。 */
export function isShellWrapper(name: string): boolean {
  return SHELL_WRAPPERS.has(name.trim().toLowerCase());
}

/** 命令行或镜像名是否命中服务启发式。 */
export function matchesServicePattern(name: string, commandLine: string): boolean {
  const hay = `${name}\n${commandLine}`.toLowerCase();
  if (SERVICE_SUBSTRINGS.some((s) => hay.includes(s))) return true;
  return SERVICE_REGEXES.some((re) => re.test(commandLine) || re.test(name));
}

/** 展示用命令摘要：优先命令行，过长截断。 */
export function summarizeCommand(commandLine: string, name: string): string {
  const raw = (commandLine || name).trim().replace(/\s+/g, " ");
  if (raw.length <= 48) return raw;
  return `${raw.slice(0, 47)}…`;
}

/**
 * 以 rootPid 为根做 BFS 子树（含 root 自身）。
 * 仅遍历 snapshot 中仍存在的节点；死掉的中间父由 mergeAncestors 补历史边。
 */
export function collectSubtree(snapshot: ProcessSnapshot, rootPid: number): ProcessSnapshotRow[] {
  const out: ProcessSnapshotRow[] = [];
  const seen = new Set<number>();
  const queue: number[] = [rootPid];
  while (queue.length > 0) {
    const pid = queue.shift() as number;
    if (seen.has(pid)) continue;
    seen.add(pid);
    const row = snapshot.get(pid);
    if (!row) continue;
    out.push(row);
    for (const [childPid, child] of snapshot) {
      if (child.ppid === pid && !seen.has(childPid)) queue.push(childPid);
    }
  }
  return out;
}

/**
 * 合并多份快照（S0 基线 + S1 当前）做祖先回溯：
 * bash 等中间层退出后，子孙的 PPID 仍指向死 PID，需要历史边才能爬回 pi 根。
 */
export function mergeSnapshots(...maps: ProcessSnapshot[]): ProcessSnapshot {
  const merged = new Map<number, ProcessSnapshotRow>();
  for (const map of maps) {
    for (const [pid, row] of map) {
      // 只有同一代进程才能沿用历史父节点，PID 复用后必须采用新进程的关系。
      const existing = merged.get(pid);
      if (!existing || hasDifferentIdentity(existing, row)) {
        merged.set(pid, row);
      } else {
        merged.set(pid, {
          ...row,
          ppid: existing.ppid !== 0 ? existing.ppid : row.ppid,
          startedAt: existing.startedAt || row.startedAt,
        });
      }
    }
  }
  return merged;
}

/**
 * 从 pid 沿 PPID 爬到 rootPid（允许经过已死节点，只要 merged 里有历史行）。
 * 到达返回 true；成环或断链返回 false。历史快照可找回父 PID 复用前的旧进程。
 */
export function isDescendantOf(
  merged: ProcessSnapshot,
  pid: number,
  rootPid: number,
  maxHops = 64,
  historical?: ProcessSnapshot,
): boolean {
  let row = merged.get(pid);
  const originalRoot = historical?.get(rootPid);
  for (let hop = 0; hop < maxHops && row; hop += 1) {
    if (row.pid === rootPid) return !originalRoot || !hasDifferentIdentity(originalRoot, row);
    if (row.ppid === 0 || row.ppid === row.pid) return false;
    let parent = merged.get(row.ppid);
    // 子进程早于当前父 PID 的创建时间，属于该 PID 被复用前的旧一代。
    if (parent && startsAfter(parent, row)) parent = historical?.get(row.ppid);
    if (!parent || startsAfter(parent, row)) return false;
    row = parent;
  }
  return false;
}

/**
 * 相对 baseline 新出现、且经历史边仍挂在 rootPid 子树上的进程。
 *
 * `sinceMs` 是 bash 工具开始时刻：baseline 枚举本身要 ~1.8s，快速命令启动的服务
 * 会落在 baseline 里，只靠「不在 S0」会漏掉主场景（`npm run dev &`）。创建时间
 * 晚于工具起点、且祖先链成立的进程同样算新。
 */
export function diffNewInSubtree(
  baseline: ProcessSnapshot,
  current: ProcessSnapshot,
  rootPid: number,
  sinceMs?: number,
): ProcessSnapshotRow[] {
  const merged = mergeSnapshots(baseline, current);
  const out: ProcessSnapshotRow[] = [];
  for (const [pid, row] of current) {
    if (pid === rootPid) continue;
    const startedThisCall = sinceMs !== undefined && row.startedAt > 0 && row.startedAt >= sinceMs;
    const previous = baseline.get(pid);
    if (previous && !hasDifferentIdentity(previous, row) && !startedThisCall) continue;
    if (!isDescendantOf(merged, pid, rootPid, undefined, baseline)) continue;
    out.push(row);
  }
  return out;
}

/**
 * 登记门槛：像服务 + 不在排除集 + 取「最深的干活进程」。
 * 同链上父子都命中时只留最深（如 npm → node/vite 只登记 vite）。
 */
export function pickServiceCandidates(rows: ProcessSnapshotRow[]): ProcessSnapshotRow[] {
  const eligible = rows.filter(
    (r) => !isShellWrapper(r.name) && matchesServicePattern(r.name, r.commandLine),
  );
  const parentIds = new Set(eligible.map((r) => r.pid));
  // 任一 eligible 是其父 → 当前不是最深，抑制父节点
  const suppressed = new Set<number>();
  for (const row of eligible) {
    if (parentIds.has(row.ppid)) suppressed.add(row.ppid);
  }
  return eligible.filter((r) => !suppressed.has(r.pid));
}

/**
 * 第二档候选：同一 bash 边界里「不像服务，但确实没退」的进程（docs/design/133 §2）。
 * pi-bash-jobs 把长下载 / 转码 / clone 转成后台作业时，工具调用已经返回，而这类命令行里
 * 没有 vite、`pnpm dev` 之类的字样，命中不了服务启发式——只能靠「活满复核窗」兜住。
 * 三条抑制条件防止一个 dev server 裂成好几行：
 *  1. 服务候选自身与它上下整条祖先链已经代表这棵子树；
 *  2. shell / 宿主包装层不单独成行；
 *  3. 命中服务启发式的行归第一档（没进候选只可能是被「最深」规则抑制的中间层）。
 */
export function pickJobCandidates(
  rows: ProcessSnapshotRow[],
  services: readonly ProcessSnapshotRow[],
): ProcessSnapshotRow[] {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const servicePids = new Set(services.map((r) => r.pid));
  const covered = new Set<number>();
  for (const svc of services) {
    let cur = svc.ppid;
    for (let hop = 0; hop < 64; hop += 1) {
      const parent = byPid.get(cur);
      if (!parent || covered.has(cur)) break;
      covered.add(cur);
      cur = parent.ppid;
    }
  }
  return rows.filter((row) => {
    if (servicePids.has(row.pid) || covered.has(row.pid)) return false;
    if (isShellWrapper(row.name) || matchesServicePattern(row.name, row.commandLine)) return false;
    // 祖先里已有服务行 → 那是服务进程自己派生的助手，并进那一行读更干净
    let cur = row.ppid;
    for (let hop = 0; hop < 64; hop += 1) {
      if (servicePids.has(cur)) return false;
      const parent = byPid.get(cur);
      if (!parent) break;
      cur = parent.ppid;
    }
    return true;
  });
}

/** 存活复核三档（相对边界收口的累计时刻）。 */
const RECHECK_MS = [1000, 5000, 15000] as const;

/** bash 边界快照窗口参数（docs/design/37 §3.1）。 */
export const WATCH_TIMING = {
  /** tool_execution_end 后延迟再快照 S1，等 spawn 稳定。 */
  settleMs: 800,
  /** 存活复核三次，丢掉短命 helper。 */
  recheckMs: RECHECK_MS,
  /** 第二档（后台作业）的门槛：活满整个复核窗才登记，只有一个真值即 recheckMs 末档。 */
  jobSurviveMs: RECHECK_MS[RECHECK_MS.length - 1],
  /** 第 0 档复核遇到枚举失败时的重试间隔（失败 ≠ 进程消失）。 */
  recheckRetryMs: 1000,
  /** 登记/状态变化合批推送。 */
  pushBatchMs: 200,
} as const;

export interface BashBoundaryState {
  sessionId: SessionId;
  rootPid: number;
  toolCallId: string;
  /** tool_execution_start 时的基线 S0；枚举完成前为 null。 */
  baseline: ProcessSnapshot | null;
  /** tool_execution_start 时刻（diff 的创建时间判据）。 */
  startedAt: number;
}

/** 枚举函数注入，便于单测替换。 */
export type EnumerateProcesses = () => Promise<ProcessSnapshot | null>;

export interface ProcessWatcherDeps {
  enumerate: EnumerateProcesses;
  /** 候选通过复核后登记；返回 null 表示忽略/去重拒绝。 */
  register: (input: {
    sessionId: SessionId;
    pid: number;
    ppid: number;
    commandLine: string;
    name: string;
    startedAt: number;
    sourceToolCallId?: string;
    origin: ProcessOrigin;
  }) => void;
  /** PID 消失时标记 exited。 */
  markExited: (pid: number, sessionId: SessionId) => void;
}

interface PendingBoundary {
  state: BashBoundaryState;
  timer: ReturnType<typeof setTimeout> | null;
  /** baseline 就绪前先到的 end；等 baseline 返回后补收口。 */
  endedAt: number | null;
}

/**
 * bash 边界编排：start 记基线，end 延迟快照 diff，再按复核窗丢短命进程。
 * 每个 session + toolCallId 独立收口，并发调用不能覆盖彼此的基线或结束事件。
 *
 * pending 必须同步建立：baseline 枚举要 ~1.8s，快速命令（`npm run dev &`）
 * 的 end 会先到；等 await 完再登记 pending 会把这类边界整个丢掉。
 */
export class ProcessWatcher {
  private readonly deps: ProcessWatcherDeps;
  private readonly pending = new Map<SessionId, Map<string, PendingBoundary>>();
  // 展示启发式会丢掉 shell、短命或枚举失败的条目；自动回收必须另保留完整边界证据。
  private readonly reclaimBoundaries = new Map<SessionId, Set<BashBoundaryState>>();
  private readonly reclaimRows = new Map<BashBoundaryState, ProcessSnapshotRow[]>();
  private readonly recheckTimers = new Set<ReturnType<typeof setTimeout>>();
  private disposed = false;

  constructor(deps: ProcessWatcherDeps) {
    this.deps = deps;
  }

  /** tool_execution_start（bash）：记 t0 + 基线 S0（异步补齐）。 */
  async noteBashStart(sessionId: SessionId, rootPid: number, toolCallId: string): Promise<void> {
    if (this.disposed || rootPid <= 0) return;
    let calls = this.pending.get(sessionId);
    if (calls?.has(toolCallId)) return;
    if (!calls) {
      calls = new Map();
      this.pending.set(sessionId, calls);
    }
    const entry: PendingBoundary = {
      state: { sessionId, rootPid, toolCallId, baseline: null, startedAt: Date.now() },
      timer: null,
      endedAt: null,
    };
    calls.set(toolCallId, entry);
    let boundaries = this.reclaimBoundaries.get(sessionId);
    if (!boundaries) {
      boundaries = new Set();
      this.reclaimBoundaries.set(sessionId, boundaries);
    }
    boundaries.add(entry.state);
    const observed = await this.deps.enumerate().catch(() => null);
    // 缺失基线意味着无法证明没有遗漏后台进程，保守保留此边界直到会话显式结束。
    const baseline = observed ?? new Map();
    // 会话取消或退出后，迟到的基线不能影响同 ID 的新调用。
    if (this.disposed || this.pending.get(sessionId)?.get(toolCallId) !== entry) return;
    entry.state.baseline = baseline;
    if (!observed) this.reclaimRows.set(entry.state, []);
    if (entry.endedAt !== null) {
      this.armBoundary(entry, WATCH_TIMING.settleMs - (Date.now() - entry.endedAt));
    }
  }

  /**
   * tool_execution_end（bash）：+settleMs 再快照 S1 并 diff 登记。
   * 缺少 toolCallId 时只能确认唯一在途调用，不能猜测并发调用的归属。
   */
  noteBashEnd(sessionId: SessionId, toolCallId?: string, skipped = false): void {
    if (this.disposed) return;
    const calls = this.pending.get(sessionId);
    const entry =
      toolCallId === undefined
        ? calls?.size === 1
          ? calls.values().next().value
          : undefined
        : calls?.get(toolCallId);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    if (skipped) {
      // 未执行的边界没有任何子进程。同步撤销，迟到的 S0 由 noteBashStart 的实例检查拦下。
      calls?.delete(entry.state.toolCallId);
      if (!calls?.size) this.pending.delete(sessionId);
      const boundaries = this.reclaimBoundaries.get(sessionId);
      boundaries?.delete(entry.state);
      if (!boundaries?.size) this.reclaimBoundaries.delete(sessionId);
      this.reclaimRows.delete(entry.state);
      return;
    }
    if (entry.state.baseline === null) {
      // baseline 还在枚举：先记下 end，baseline 返回后再按剩余 settle 收口
      entry.endedAt = Date.now();
      return;
    }
    this.armBoundary(entry, WATCH_TIMING.settleMs);
  }

  /** 会话 dispose：取消未决边界（不 kill 后台，回收由调用方决定）。 */
  cancelSession(sessionId: SessionId): void {
    for (const entry of this.pending.get(sessionId)?.values() ?? []) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this.pending.delete(sessionId);
    for (const state of this.reclaimBoundaries.get(sessionId) ?? []) this.reclaimRows.delete(state);
    this.reclaimBoundaries.delete(sessionId);
  }

  /** 回收前用完整进程快照验证后台工作，包含 UI 不展示的 shell 与尚未登记的作业。 */
  hasPotentialBackgroundWork(sessionId: SessionId, snapshot: ProcessSnapshot): boolean {
    if (this.pending.has(sessionId)) return true;
    const boundaries = this.reclaimBoundaries.get(sessionId);
    if (!boundaries) return false;
    for (const state of boundaries) {
      const known = this.reclaimRows.get(state);
      // 空数组是枚举失败哨兵；未收口的异步边界也不能据此判空闲。
      if (!state.baseline || !known || known.length === 0) return true;
      const current = diffNewInSubtree(state.baseline, snapshot, state.rootPid, state.startedAt);
      const surviving = known.filter((row) => {
        const alive = snapshot.get(row.pid);
        return alive && !hasDifferentIdentity(row, alive);
      });
      if (current.length > 0 || surviving.length > 0) return true;
      boundaries.delete(state);
      this.reclaimRows.delete(state);
    }
    if (boundaries.size === 0) this.reclaimBoundaries.delete(sessionId);
    return false;
  }

  dispose(): void {
    this.disposed = true;
    for (const calls of this.pending.values()) {
      for (const entry of calls.values()) {
        if (entry.timer) clearTimeout(entry.timer);
      }
    }
    this.pending.clear();
    this.reclaimBoundaries.clear();
    this.reclaimRows.clear();
    for (const timer of this.recheckTimers) clearTimeout(timer);
    this.recheckTimers.clear();
  }

  private armBoundary(entry: PendingBoundary, delayMs: number): void {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(
      () => {
        entry.timer = null;
        void this.resolveBoundary(entry);
      },
      Math.max(0, delayMs),
    );
  }

  private async resolveBoundary(entry: PendingBoundary): Promise<void> {
    const { sessionId, toolCallId, baseline } = entry.state;
    const calls = this.pending.get(sessionId);
    if (this.disposed || calls?.get(toolCallId) !== entry) return;
    calls.delete(toolCallId);
    if (calls.size === 0) this.pending.delete(sessionId);
    if (!baseline) return;
    const current = await this.deps.enumerate().catch(() => null);
    const boundaries = this.reclaimBoundaries.get(sessionId);
    if (!current || this.disposed || !boundaries?.has(entry.state)) return;
    const rows = diffNewInSubtree(baseline, current, entry.state.rootPid, entry.state.startedAt);
    if (!this.reclaimRows.has(entry.state)) {
      if (rows.length > 0) this.reclaimRows.set(entry.state, rows);
      else boundaries.delete(entry.state);
    }
    const candidates = pickServiceCandidates(rows);
    for (const row of candidates) {
      // 先活过 1s 复核再登记（设计 §3.1）：短命 helper 直接丢
      this.scheduleRecheck(sessionId, row, entry.state.toolCallId, 0);
    }
    for (const row of pickJobCandidates(rows, candidates)) {
      this.scheduleJobCheck(sessionId, row, entry.state.toolCallId);
    }
  }

  /**
   * 第二档：活满 `jobSurviveMs` 才登记。不复用复核链——链上的 step 间隔是相对的
   * （1s → +4s → +10s），从末档起算只有 10s，与「活满整个窗」不是同一件事。
   */
  private scheduleJobCheck(
    sessionId: SessionId,
    row: ProcessSnapshotRow,
    toolCallId: string,
    retry = false,
  ): void {
    if (this.disposed) return;
    const delay = retry ? WATCH_TIMING.recheckRetryMs : WATCH_TIMING.jobSurviveMs;
    const timer = setTimeout(() => {
      this.recheckTimers.delete(timer);
      void this.runJobCheck(sessionId, row, toolCallId, retry);
    }, delay);
    this.recheckTimers.add(timer);
  }

  private async runJobCheck(
    sessionId: SessionId,
    row: ProcessSnapshotRow,
    toolCallId: string,
    retry: boolean,
  ): Promise<void> {
    if (this.disposed) return;
    const snapshot = await this.deps.enumerate();
    if (this.disposed) return;
    // 枚举失败 ≠ 进程消失；第二档重试一次后放弃（多一档误报比少一档更伤列表可信度）
    if (!snapshot) {
      if (!retry) this.scheduleJobCheck(sessionId, row, toolCallId, true);
      return;
    }
    const alive = snapshot.get(row.pid);
    if (!alive) return;
    const name = alive.name || row.name;
    const commandLine = alive.commandLine || row.commandLine;
    if (isShellWrapper(name)) return;
    // 防 PID 复用：创建时间漂移过大就不是当初那个进程（对齐 procService.revalidate）
    const startedAt = alive.startedAt || row.startedAt;
    if (hasDifferentIdentity(row, alive)) return;
    this.deps.register({
      sessionId,
      pid: row.pid,
      ppid: alive.ppid,
      commandLine,
      name,
      startedAt,
      sourceToolCallId: toolCallId,
      // 到这会儿才命中服务启发式，说明第一档收口时它还没长出来，按第一档口径记
      origin: matchesServicePattern(name, commandLine) ? "service" : "job",
    });
  }

  /** 按 recheckMs 逐级复核；第 0 档通过才登记，后续档消失标 exited。 */
  private scheduleRecheck(
    sessionId: SessionId,
    row: ProcessSnapshotRow,
    toolCallId: string,
    step: number,
    retry = false,
  ): void {
    const delays = WATCH_TIMING.recheckMs;
    const delay = retry
      ? WATCH_TIMING.recheckRetryMs
      : step === 0
        ? delays[0]
        : delays[step] - delays[step - 1];
    const timer = setTimeout(
      () => {
        this.recheckTimers.delete(timer);
        void this.runRecheck(sessionId, row, toolCallId, step, retry);
      },
      Math.max(0, delay),
    );
    this.recheckTimers.add(timer);
  }

  private async runRecheck(
    sessionId: SessionId,
    row: ProcessSnapshotRow,
    toolCallId: string,
    step: number,
    retried = false,
  ): Promise<void> {
    if (this.disposed) return;
    const snapshot = await this.deps.enumerate();
    if (this.disposed) return;
    if (!snapshot) {
      // 枚举失败 ≠ 进程消失：不标 exited。第 0 档重试一次；后续档保留下一档检查
      if (step === 0 && !retried) {
        this.scheduleRecheck(sessionId, row, toolCallId, step, true);
      } else if (step + 1 < WATCH_TIMING.recheckMs.length) {
        this.scheduleRecheck(sessionId, row, toolCallId, step + 1);
      }
      return;
    }
    const alive = snapshot.get(row.pid);
    if (!alive || hasDifferentIdentity(row, alive)) {
      if (step > 0) this.deps.markExited(row.pid, sessionId);
      return;
    }
    if (step === 0) {
      this.deps.register({
        sessionId,
        pid: row.pid,
        ppid: alive.ppid,
        commandLine: alive.commandLine || row.commandLine,
        name: alive.name || row.name,
        startedAt: alive.startedAt || row.startedAt,
        sourceToolCallId: toolCallId,
        origin: "service",
      });
    }
    if (step + 1 < WATCH_TIMING.recheckMs.length) {
      this.scheduleRecheck(sessionId, { ...row, ...alive }, toolCallId, step + 1);
    }
  }
}
