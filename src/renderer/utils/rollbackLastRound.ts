import { t } from "../../shared/i18n";
import type {
  GitChange,
  GitCompareSnapshotRequest,
  GitCompareSnapshotResult,
  GitRollbackRequest,
  GitRollbackResult,
} from "../../shared/ipc";
import type { ReviewRollbackPlan } from "./reviewRoundState";

/**
 * 本轮撤销（lastRound rollback）的资格、文案与确认框数据模型。
 * 汇总卡与审阅面板共用，避免双入口语义漂移（docs/design/11）。
 */

export type RollbackBlockReason =
  | "ready"
  | "notRepo"
  | "noSnapshot"
  | "committed"
  | "empty"
  | "rolling"
  | "noSession";

const ROLLBACK_BLOCK_REASON_KEYS: Record<RollbackBlockReason, string> = {
  ready: "ui.rollback.block.ready",
  notRepo: "ui.rollback.block.notRepo",
  noSnapshot: "ui.rollback.block.noSnapshot",
  committed: "ui.rollback.block.committed",
  empty: "ui.rollback.block.empty",
  rolling: "ui.rollback.block.rolling",
  noSession: "ui.rollback.block.noSession",
};

/** 按当前语言取撤销资格说明。 */
export function rollbackBlockReasonText(reason: RollbackBlockReason): string {
  return t(ROLLBACK_BLOCK_REASON_KEYS[reason]);
}

/** 兼容旧调用：整表按键取文案（模块级 t，随语言切换）。 */
export const ROLLBACK_BLOCK_REASON_TEXT: Record<RollbackBlockReason, string> = new Proxy(
  {} as Record<RollbackBlockReason, string>,
  {
    get(_target, prop: string) {
      return rollbackBlockReasonText(prop as RollbackBlockReason);
    },
  },
);

export const ROLLBACK_DIALOG_TITLE_KEY = "ui.rollback.title";

/** 冲突路径在确认框中的最多直接展示条数。 */
export const CONFLICT_LIST_LIMIT = 5;

export interface RollbackInspect {
  /** 即将处理的去重路径总数（rename 计新旧两条）。 */
  total: number;
  /** 快照中存在的路径数（还原/恢复）；未知时 null。 */
  restoreCount: number | null;
  /** 快照中不存在的路径数（删除新建）；未知时 null。 */
  deleteCount: number | null;
  /** 轮末之后被修改、撤销会覆盖的既有文件。 */
  conflictOverwrite: string[];
  /** 轮末之后被修改、撤销会删除的新建文件。 */
  conflictDelete: string[];
  loading: boolean;
  /** 最后一次核对的工作区内容，主进程执行前必须仍一致。 */
  expectedWorktree?: GitRollbackRequest["expectedWorktree"];
  /** 核对失败时禁止执行；不能把读取失败解释为没有冲突。 */
  error?: string;
}

export function emptyRollbackInspect(total = 0, loading = false): RollbackInspect {
  return {
    total,
    restoreCount: null,
    deleteCount: null,
    conflictOverwrite: [],
    conflictDelete: [],
    loading,
  };
}

/** lastRound → 撤销将触碰的去重路径（含 rename 的 oldPath）。 */
export function rollbackTargetPaths(lastRound: Pick<GitChange, "path" | "oldPath">[]): string[] {
  const paths = new Set<string>();
  for (const change of lastRound) {
    paths.add(change.path);
    if (change.oldPath) paths.add(change.oldPath);
  }
  return [...paths];
}

/** 分类或冲突集合变化时，必须展示新风险并等待用户再次确认。 */
export function rollbackInspectionChanged(
  before: RollbackInspect,
  after: RollbackInspect,
): boolean {
  const keys = (paths: string[]): string[] =>
    [...new Set(paths.map((path) => path.replace(/\\/g, "/").toLowerCase()))].sort();
  const samePaths = (left: string[], right: string[]): boolean => {
    const a = keys(left);
    const b = keys(right);
    return a.length === b.length && a.every((path, index) => path === b[index]);
  };
  const sameContents = (): boolean => {
    const previous = new Map(
      before.expectedWorktree?.map((item) => [keys([item.path])[0], item.oid]),
    );
    const current = new Map(
      after.expectedWorktree?.map((item) => [keys([item.path])[0], item.oid]),
    );
    return (
      previous.size === current.size &&
      [...previous].every(([path, oid]) => current.has(path) && current.get(path) === oid)
    );
  };
  return (
    !sameContents() ||
    before.total !== after.total ||
    before.restoreCount !== after.restoreCount ||
    before.deleteCount !== after.deleteCount ||
    !samePaths(before.conflictOverwrite, after.conflictOverwrite) ||
    !samePaths(before.conflictDelete, after.conflictDelete)
  );
}

/** 核对与执行消费相同 plan；任一快照读取失败都关闭确认能力。 */
export async function inspectRollbackPlan(
  plan: ReviewRollbackPlan,
  compare: (request: GitCompareSnapshotRequest) => Promise<GitCompareSnapshotResult>,
): Promise<RollbackInspect> {
  try {
    const paths = [...plan.paths];
    const before = await compare({ cwd: plan.cwd, treeOid: plan.before, paths });
    const after = await compare({ cwd: plan.cwd, treeOid: plan.after, paths });
    const key = (path: string): string => path.replace(/\\/g, "/").toLowerCase();
    const beforeByPath = new Map(before.items.map((item) => [key(item.path), item]));
    const afterByPath = new Map(after.items.map((item) => [key(item.path), item]));
    const result = emptyRollbackInspect(paths.length);
    result.restoreCount = 0;
    result.deleteCount = 0;
    result.expectedWorktree = [];
    for (const path of paths) {
      const pre = beforeByPath.get(key(path));
      const end = afterByPath.get(key(path));
      if (!pre || !end) throw new Error(t("ui.rollback.failed"));
      result.expectedWorktree.push({ path, oid: end.worktreeOid });
      if (pre.inSnapshot) result.restoreCount += 1;
      else result.deleteCount += 1;
      if (end.differs) {
        if (pre.inSnapshot) result.conflictOverwrite.push(path);
        else result.conflictDelete.push(path);
      }
    }
    return result;
  } catch (error) {
    return {
      ...emptyRollbackInspect(plan.paths.length),
      error: (error instanceof Error && error.message) || t("ui.rollback.failed"),
    };
  }
}

export function buildRollbackSuccessToast(result: GitRollbackResult): string {
  return result.deleted > 0
    ? t("ui.rollback.successRestoreDelete", {
        restored: result.restored,
        deleted: result.deleted,
      })
    : t("ui.rollback.successRestore", { restored: result.restored });
}

export function buildRollbackFailToast(err: unknown): string {
  return err instanceof Error ? err.message : t("ui.rollback.failed");
}
