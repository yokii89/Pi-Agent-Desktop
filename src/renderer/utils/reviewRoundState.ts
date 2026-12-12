import type { GitChange, GitSnapshotResult } from "../../shared/ipc";

/** 一次确认绑定的不可变范围；刷新与筛选不能改变它。 */
export interface ReviewRollbackPlan {
  readonly version: number;
  readonly cwd: string;
  readonly sessionId: string | null;
  readonly before: string;
  readonly after: string;
  readonly expectedHeadOid: string | null;
  readonly targets: readonly GitChange[];
  readonly paths: readonly string[];
  readonly wholeRound: boolean;
}

function pathKey(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}

function pathsOf(change: GitChange): string[] {
  return change.oldPath ? [change.path, change.oldPath] : [change.path];
}

/** 当前筛选是详情的唯一来源，隐藏的条目不能继续充当选中详情。 */
export function selectedVisibleChange(changes: GitChange[], key: string | null): GitChange | null {
  return changes.find((change) => `${change.layer}|${change.path}` === key) ?? null;
}

/**
 * 易失的本轮撤销域：轮前/轮末都成功后才开放确认，轮后只读固定两端。
 * 版本同时保护异步快照、确认与操作完成回调，不依赖 React 的提交时机。
 */
export class ReviewRoundState {
  version = 0;
  cwd: string | null = null;
  sessionId: string | null = null;
  private active = false;
  private settled = false;
  private before: GitSnapshotResult | null = null;
  private after: GitSnapshotResult | null = null;
  private excludedPaths = new Set<string>();
  private changes: GitChange[] = [];

  /** 换域或失效会作废全部在途回调。 */
  reset(cwd = this.cwd, sessionId = this.sessionId): void {
    this.version += 1;
    this.cwd = cwd;
    this.sessionId = sessionId;
    this.active = false;
    this.settled = false;
    this.before = null;
    this.after = null;
    this.changes = [];
    this.excludedPaths.clear();
  }

  /** 开始新轮；调用方用返回的版本登记快照回调。 */
  start(): number {
    this.reset();
    this.active = true;
    return this.version;
  }

  /** 重复收口不重新拍摄轮末，避免将轮后编辑带入。 */
  settle(): boolean {
    if (!this.active || this.settled) return false;
    this.settled = true;
    return true;
  }

  /** 接收快照；两端可任意顺序完成，过期结果一律忽略。 */
  capture(version: number, side: "before" | "after", snapshot: GitSnapshotResult): boolean {
    if (version !== this.version || !this.active) return false;
    if (side === "before") this.before = snapshot;
    else this.after = snapshot;
    return true;
  }

  get headChanged(): boolean {
    return (
      this.before !== null && this.after !== null && this.before.headOid !== this.after.headOid
    );
  }

  get baseline(): { before: string; after: string; expectedHeadOid: string | null } | null {
    if (!this.active || !this.settled || this.headChanged) return null;
    if (!this.before?.treeOid || !this.after?.treeOid) return null;
    return {
      before: this.before.treeOid,
      after: this.after.treeOid,
      expectedHeadOid: this.before.headOid,
    };
  }

  /** 固定两端的结果仍按路径过滤已撤销项；layer 随当前 index 变化不影响排除。 */
  applyChanges(version: number, changes: GitChange[]): GitChange[] | null {
    const baseline = this.baseline;
    if (version !== this.version || !baseline) return null;
    this.changes = changes.filter(
      (change) =>
        change.snapshot?.before === baseline.before &&
        change.snapshot.after === baseline.after &&
        !pathsOf(change).some((path) => this.excludedPaths.has(pathKey(path))),
    );
    return this.changes;
  }

  /** 恢复既有采样结果时继续排除已撤销路径，不重新开放已消费的范围。 */
  exclude(paths: readonly string[]): void {
    for (const path of paths) this.excludedPaths.add(pathKey(path));
    this.changes = this.changes.filter(
      (change) => !pathsOf(change).some((path) => this.excludedPaths.has(pathKey(path))),
    );
  }

  /** 创建整轮或逐文件确认范围；禁止旧快照、伪造路径或已撤销条目。 */
  plan(targets?: GitChange[]): ReviewRollbackPlan | null {
    const baseline = this.baseline;
    if (!baseline || !this.cwd || this.changes.length === 0) return null;
    const requested = targets ?? this.changes;
    if (requested.length === 0) return null;
    const canonical: GitChange[] = [];
    for (const target of requested) {
      if (target.snapshot?.before !== baseline.before || target.snapshot.after !== baseline.after) {
        return null;
      }
      const match = this.changes.find(
        (change) =>
          pathKey(change.path) === pathKey(target.path) &&
          pathKey(change.oldPath ?? "") === pathKey(target.oldPath ?? ""),
      );
      if (!match) return null;
      if (!canonical.includes(match)) canonical.push(match);
    }
    const paths = new Map<string, string>();
    for (const change of canonical) {
      for (const path of pathsOf(change)) paths.set(pathKey(path), path);
    }
    return {
      version: this.version,
      cwd: this.cwd,
      sessionId: this.sessionId,
      ...baseline,
      targets: canonical.map((change) => ({
        ...change,
        snapshot: { before: baseline.before, after: baseline.after },
      })),
      paths: [...paths.values()],
      wholeRound: targets === undefined,
    };
  }

  /** 确认与完成回调都必须仍属于当前域、轮次、快照及未撤销范围。 */
  accepts(plan: ReviewRollbackPlan): boolean {
    const baseline = this.baseline;
    return (
      plan.version === this.version &&
      plan.cwd === this.cwd &&
      plan.sessionId === this.sessionId &&
      baseline?.before === plan.before &&
      baseline.after === plan.after &&
      baseline.expectedHeadOid === plan.expectedHeadOid &&
      !plan.paths.some((path) => this.excludedPaths.has(pathKey(path)))
    );
  }

  /** 成功只消耗已确认的范围；旧域完成不影响当前域。 */
  complete(plan: ReviewRollbackPlan): GitChange[] | null {
    if (!this.accepts(plan)) return null;
    if (plan.wholeRound) {
      this.reset();
      return [];
    }
    for (const path of plan.paths) this.excludedPaths.add(pathKey(path));
    this.changes = this.changes.filter(
      (change) => !pathsOf(change).some((path) => this.excludedPaths.has(pathKey(path))),
    );
    return this.changes;
  }
}
