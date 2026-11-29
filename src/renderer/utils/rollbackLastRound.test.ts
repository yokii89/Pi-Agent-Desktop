import { describe, expect, it, vi } from "vitest";
import type { GitCompareSnapshotResult } from "../../shared/ipc";
import type { ReviewRollbackPlan } from "./reviewRoundState";
import {
  emptyRollbackInspect,
  inspectRollbackPlan,
  rollbackInspectionChanged,
} from "./rollbackLastRound";

const plan: ReviewRollbackPlan = {
  version: 1,
  cwd: "D:/repo",
  sessionId: "a",
  before: "before",
  after: "after",
  expectedHeadOid: "head",
  paths: ["existing.ts", "new.ts"],
  targets: [],
  wholeRound: false,
};
const before: GitCompareSnapshotResult = {
  items: [
    {
      path: "existing.ts",
      inSnapshot: true,
      inWorktree: true,
      worktreeOid: "existing-content",
      differs: true,
    },
    {
      path: "new.ts",
      inSnapshot: false,
      inWorktree: true,
      worktreeOid: "new-content",
      differs: true,
    },
  ],
};
const after: GitCompareSnapshotResult = {
  items: before.items.map((item) => ({ ...item, inSnapshot: true })),
};

describe("rollbackInspectionChanged", () => {
  it("requires another confirmation for new conflicts or changed restore/delete classification", () => {
    const initial = { ...emptyRollbackInspect(2), restoreCount: 1, deleteCount: 1 };
    expect(rollbackInspectionChanged(initial, { ...initial, conflictDelete: ["new.ts"] })).toBe(
      true,
    );
    expect(
      rollbackInspectionChanged(initial, { ...initial, restoreCount: 2, deleteCount: 0 }),
    ).toBe(true);
    expect(rollbackInspectionChanged(initial, initial)).toBe(false);
  });

  it("同一路径仍有冲突但内容再次变化时也必须重新确认", () => {
    const initial = {
      ...emptyRollbackInspect(1),
      conflictOverwrite: ["existing.ts"],
      expectedWorktree: [{ path: "existing.ts", oid: "old" }],
    };
    expect(
      rollbackInspectionChanged(initial, {
        ...initial,
        expectedWorktree: [{ path: "existing.ts", oid: "new" }],
      }),
    ).toBe(true);
    expect(
      rollbackInspectionChanged(initial, {
        ...initial,
        expectedWorktree: [{ path: "EXISTING.ts", oid: "old" }],
      }),
    ).toBe(false);
    expect(
      rollbackInspectionChanged(initial, {
        ...initial,
        expectedWorktree: [{ path: "existing.ts", oid: null }],
      }),
    ).toBe(true);
  });

  it("compares path sets independently of response ordering and Windows spelling", () => {
    const initial = {
      ...emptyRollbackInspect(2),
      conflictOverwrite: ["src/A.ts", "b.ts"],
    };
    expect(
      rollbackInspectionChanged(initial, {
        ...initial,
        conflictOverwrite: ["B.ts", "SRC\\a.ts"],
      }),
    ).toBe(false);
    expect(
      rollbackInspectionChanged(initial, { ...initial, conflictOverwrite: ["c.ts", "b.ts"] }),
    ).toBe(true);
  });
});

describe("inspectRollbackPlan", () => {
  it("checks exactly the captured partial scope against both endpoints", async () => {
    const compare = vi.fn().mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    const result = await inspectRollbackPlan(plan, compare);
    expect(compare.mock.calls.map(([request]) => request)).toEqual([
      { cwd: plan.cwd, treeOid: "before", paths: ["existing.ts", "new.ts"] },
      { cwd: plan.cwd, treeOid: "after", paths: ["existing.ts", "new.ts"] },
    ]);
    expect(result).toMatchObject({
      loading: false,
      total: 2,
      restoreCount: 1,
      deleteCount: 1,
      conflictOverwrite: ["existing.ts"],
      conflictDelete: ["new.ts"],
      expectedWorktree: [
        { path: "existing.ts", oid: "existing-content" },
        { path: "new.ts", oid: "new-content" },
      ],
    });
    expect(result.error).toBeUndefined();
  });

  it.each([1, 2])("fails closed when snapshot comparison %s fails", async (failure) => {
    const compare = vi.fn();
    if (failure === 2) compare.mockResolvedValueOnce(before);
    compare.mockRejectedValueOnce(new Error("snapshot unavailable"));
    const result = await inspectRollbackPlan(plan, compare);
    expect(result.error).toBe("snapshot unavailable");
    expect(result.loading).toBe(false);
    expect(result.restoreCount).toBeNull();
    expect(result.deleteCount).toBeNull();
  });

  it("empty Error messages still block confirmation with a fallback error", async () => {
    const compare = vi.fn().mockRejectedValue(new Error(""));
    const result = await inspectRollbackPlan(plan, compare);
    expect(result.error).toBeTruthy();
    expect(result.loading).toBe(false);
  });

  it("incomplete comparison cannot be reported as a safe empty conflict list", async () => {
    const compare = vi.fn().mockResolvedValueOnce(before).mockResolvedValueOnce({ items: [] });
    expect((await inspectRollbackPlan(plan, compare)).error).toBeTruthy();
  });
});
