import type { GitChange, GitSnapshotResult, GitStatusResult, PiAgentEvent } from "../../shared/ipc";
import type { TurnFileChanges } from "../../shared/turnFileChanges";
import { TURN_FILE_CHANGES_LIMITS } from "../../shared/turnFileChanges";

export interface TurnCapture {
  version: number;
  sessionId: string;
  cwd: string;
  anchor: string | null;
  before: GitSnapshotResult | null;
  after: GitSnapshotResult | null;
  settled: boolean;
  summary: TurnFileChanges | null;
}

interface Capture extends TurnCapture {
  started: boolean;
  endAnchor: string | null;
  root: string | null;
  reason?: TurnFileChanges["reason"];
  start: number;
  end: number | null;
  beforeDone: boolean;
  beforeTask: Promise<void>;
  done: Promise<void>;
  changes: GitChange[];
}

interface Dependencies {
  snapshot(cwd: string): Promise<GitSnapshotResult>;
  status(cwd: string, before: string, after: string): Promise<GitStatusResult>;
}

function pathKey(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/**
 * 所有会话共用的轮次协调器。显式 prompt 在发送前等轮前快照；重试沿用同一轮。
 * 没有执行屏障的自动唤醒与同工作树并发写入，宁可给出缺失原因也不冒充准确归属。
 */
export class TurnFileChangesCoordinator {
  private readonly rounds = new Map<string, Capture>();
  private readonly captures = new Set<Capture>();
  private readonly listeners = new Set<(capture: TurnCapture) => void>();
  private readonly prepareEpochs = new Map<string, number>();
  private sequence = 0;

  constructor(private readonly deps: Dependencies) {}

  /** 在真正提交 prompt 前调用；上一轮轮末快照也必须先落定。 */
  async prepare(sessionId: string, cwd: string): Promise<void> {
    const epoch = this.prepareEpochs.get(sessionId) ?? 0;
    let round = this.rounds.get(sessionId);
    if (round?.settled) {
      await round.done;
      if ((this.prepareEpochs.get(sessionId) ?? 0) !== epoch) return;
      round = this.rounds.get(sessionId);
      if (round?.settled) round = undefined;
    }
    if (!round) round = this.begin(sessionId, cwd);
    await round.beforeTask;
  }

  /** 扩展处理/取消的 prompt 没有启动 agent 时，不遗留一个永远开放的采样窗口。 */
  cancelPrepared(sessionId: string): void {
    this.prepareEpochs.set(sessionId, (this.prepareEpochs.get(sessionId) ?? 0) + 1);
    const round = this.rounds.get(sessionId);
    if (!round || round.started || round.settled) return;
    round.end = ++this.sequence;
    this.captures.delete(round);
    this.rounds.delete(sessionId);
  }

  get(sessionId: string): TurnCapture | null {
    return this.rounds.get(sessionId) ?? null;
  }

  subscribe(listener: (capture: TurnCapture) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 不依赖 active 会话；后台执行、重试及进程退出共享同一收口路径。 */
  handle(sessionId: string, cwd: string, event: PiAgentEvent): void {
    let round = this.rounds.get(sessionId);
    if (event.type === "agent_start") {
      if (!round || round.settled) round = this.begin(sessionId, cwd);
      round.started = true;
      this.emit(round);
    } else if (event.type === "tool_execution_start") {
      if (!round || round.settled) round = this.begin(sessionId, cwd);
      round.started = true;
      if (!event.parentToolCallId) {
        round.anchor ??= event.toolCallId;
        round.endAnchor = event.toolCallId;
      }
      if (!round.beforeDone) this.invalidate(round, "lateBaseline");
    } else if (event.type === "agent_settled") {
      this.settle(sessionId);
    }
  }

  /** 错误/退出同样保留已经落地的改动；重复 settled 不再重拍。 */
  settle(sessionId: string): Promise<void> {
    const round = this.rounds.get(sessionId);
    if (!round?.started) return Promise.resolve();
    if (round.settled) return round.done;
    round.settled = true;
    round.done = this.finish(round);
    this.emit(round);
    return round.done;
  }

  private begin(sessionId: string, cwd: string): Capture {
    const round: Capture = {
      version: ++this.sequence,
      sessionId,
      cwd,
      anchor: null,
      before: null,
      after: null,
      settled: false,
      summary: null,
      started: false,
      endAnchor: null,
      root: null,
      start: this.sequence,
      end: null,
      beforeDone: false,
      beforeTask: Promise.resolve(),
      done: Promise.resolve(),
      changes: [],
    };
    this.rounds.set(sessionId, round);
    this.captures.add(round);
    round.beforeTask = this.deps
      .snapshot(cwd)
      .then((snapshot) => {
        round.before = snapshot;
        round.root = snapshot.repoRoot ?? null;
        round.beforeDone = true;
        if (!this.captures.has(round)) return;
        if (!snapshot.treeOid || !round.root)
          this.invalidate(round, snapshot.treeOid ? "snapshot" : "notRepo");
        this.detectOverlap(round);
        this.emit(round);
      })
      .catch(() => {
        round.beforeDone = true;
        this.invalidate(round, "snapshot");
      });
    this.emit(round);
    return round;
  }

  private detectOverlap(round: Capture): void {
    if (!round.root) return;
    for (const other of this.captures) {
      if (round === other || !other.root || pathKey(round.root) !== pathKey(other.root)) continue;
      if (round.start > (other.end ?? Infinity) || other.start > (round.end ?? Infinity)) continue;
      this.invalidate(round, "overlap");
      this.invalidate(other, "overlap");
    }
  }

  private invalidate(round: Capture, reason: TurnFileChanges["reason"]): void {
    if (round.reason === "overlap" || round.reason === reason) return;
    round.reason = reason;
    if (round.summary) round.summary = this.summary(round);
    this.emit(round);
  }

  private summary(round: Capture): TurnFileChanges | null {
    if (!round.anchor) return null;
    return {
      anchor: round.anchor,
      ...(round.endAnchor ? { endAnchor: round.endAnchor } : {}),
      cwd: round.cwd,
      repoRoot: round.root,
      status: round.reason === "overlap" ? "ambiguous" : round.reason ? "unavailable" : "ready",
      ...(round.reason ? { reason: round.reason } : {}),
      files: round.reason
        ? []
        : round.changes.map(({ path, status, additions, deletions }) => ({
            path,
            status,
            additions,
            deletions,
          })),
    };
  }

  private async finish(round: Capture): Promise<void> {
    await round.beforeTask;
    try {
      round.after = await this.deps.snapshot(round.cwd);
      round.end = ++this.sequence;
      this.detectOverlap(round);
      if (
        !round.after.treeOid ||
        !round.after.repoRoot ||
        !round.root ||
        pathKey(round.after.repoRoot) !== pathKey(round.root)
      )
        this.invalidate(round, "snapshot");
      if (!round.reason && round.before?.treeOid && round.after.treeOid) {
        const result = await this.deps.status(round.cwd, round.before.treeOid, round.after.treeOid);
        if (
          !result.repoRoot ||
          !round.root ||
          pathKey(result.repoRoot) !== pathKey(round.root) ||
          !result.snapshotChanges ||
          result.snapshotChanges.length > TURN_FILE_CHANGES_LIMITS.files
        ) {
          this.invalidate(round, "snapshot");
        } else {
          round.changes = result.snapshotChanges;
        }
      }
    } catch {
      this.invalidate(round, "snapshot");
    } finally {
      round.end ??= ++this.sequence;
      round.summary = this.summary(round);
      this.emit(round);
      // 已结束窗口只需保留到所有更早开始、尚未解析根目录的快照完成。
      for (const capture of this.captures) {
        if (
          capture.end !== null &&
          ![...this.captures].some((item) => !item.beforeDone && item.start <= (capture.end ?? 0))
        )
          this.captures.delete(capture);
      }
    }
  }

  private emit(round: Capture): void {
    const view: TurnCapture = { ...round };
    for (const listener of this.listeners) listener(view);
  }
}
