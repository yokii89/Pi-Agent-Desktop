import { describe, expect, it } from "vitest";
import type { GitChange, GitSnapshotResult } from "../../shared/ipc";
import { ReviewRoundState, selectedVisibleChange } from "./reviewRoundState";

const before: GitSnapshotResult = { treeOid: "before", headOid: "head" };
const after: GitSnapshotResult = { treeOid: "after", headOid: "head" };
function change(path: string, oldPath: string | null = null): GitChange {
  return {
    path,
    oldPath,
    layer: "unstaged",
    status: oldPath ? "renamed" : "modified",
    additions: 1,
    deletions: 1,
    snapshot: { before: "before", after: "after" },
  };
}
function ready(changes = [change("a.ts"), change("b.ts")]) {
  const round = new ReviewRoundState();
  round.reset("D:/repo", "session-a");
  const version = round.start();
  round.capture(version, "before", before);
  round.settle();
  round.capture(version, "after", after);
  round.applyChanges(version, changes);
  return round;
}

describe("ReviewRoundState", () => {
  it.each([true, false])(
    "only exposes fixed endpoints after both snapshots, beforeFirst=%s",
    (first) => {
      const round = new ReviewRoundState();
      round.reset("D:/repo", "a");
      const version = round.start();
      if (first) round.capture(version, "before", before);
      expect(round.baseline).toBeNull();
      expect(round.plan()).toBeNull();
      expect(round.settle()).toBe(true);
      round.capture(version, "after", after);
      if (!first) {
        expect(round.baseline).toBeNull();
        round.capture(version, "before", before);
      }
      expect(round.baseline).toEqual({ before: "before", after: "after", expectedHeadOid: "head" });
      expect(round.settle()).toBe(false);
    },
  );

  it("never includes post-round changes supplied with a different after tree", () => {
    const round = ready([change("agent.ts")]);
    const manual = { ...change("manual.ts"), snapshot: { before: "before", after: "later" } };
    expect(
      round.applyChanges(round.version, [change("agent.ts"), manual])?.map((c) => c.path),
    ).toEqual(["agent.ts"]);
    expect(round.plan()?.paths).toEqual(["agent.ts"]);
    expect(round.plan([manual])).toBeNull();
  });

  it("invalidates late snapshot and rollback completions when switching domain", () => {
    const round = ready();
    const old = round.plan();
    expect(old).not.toBeNull();
    round.reset("D:/other", "session-b");
    const version = round.start();
    round.capture(version, "before", before);
    round.settle();
    round.capture(version, "after", after);
    round.applyChanges(version, [change("b-only.ts")]);
    if (!old) throw new Error("missing plan");
    expect(round.capture(old.version, "after", { ...after, treeOid: "late" })).toBe(false);
    expect(round.complete(old)).toBeNull();
    expect(round.plan()?.paths).toEqual(["b-only.ts"]);
  });

  it("invalidates the prior turn even when cwd and session are unchanged", () => {
    const round = ready();
    const old = round.plan();
    if (!old) throw new Error("missing plan");
    round.start();
    expect(round.capture(old.version, "before", before)).toBe(false);
    expect(round.applyChanges(old.version, [change("late.ts")])).toBeNull();
    expect(round.accepts(old)).toBe(false);
  });

  it("HEAD changes between snapshots disable rollback regardless of completion order", () => {
    const round = new ReviewRoundState();
    round.reset("D:/repo", "a");
    const version = round.start();
    round.settle();
    round.capture(version, "after", { ...after, headOid: "new-head" });
    round.capture(version, "before", before);
    expect(round.headChanged).toBe(true);
    expect(round.baseline).toBeNull();
    expect(round.plan()).toBeNull();
  });

  it("missing trees never produce rollback capability, including unborn HEAD", () => {
    const round = new ReviewRoundState();
    round.reset("D:/repo", "a");
    const version = round.start();
    round.settle();
    round.capture(version, "before", { treeOid: null, headOid: null });
    round.capture(version, "after", { treeOid: "after", headOid: null });
    expect(round.baseline).toBeNull();
  });

  it("copies a fixed target set and preserves null expected HEAD", () => {
    const round = new ReviewRoundState();
    round.reset("D:/repo", "a");
    const version = round.start();
    round.capture(version, "before", { ...before, headOid: null });
    round.settle();
    round.capture(version, "after", { ...after, headOid: null });
    const target = change("a.ts");
    round.applyChanges(version, [target, change("b.ts")]);
    const plan = round.plan([target]);
    target.path = "mutated.ts";
    expect(plan?.targets[0].path).toBe("a.ts");
    expect(plan?.paths).toEqual(["a.ts"]);
    expect(plan?.expectedHeadOid).toBeNull();
    expect(plan?.wholeRound).toBe(false);
  });

  it("partial rollback consumes paths across layer changes and repeated refreshes", () => {
    const round = ready();
    const plan = round.plan([change("a.ts")]);
    if (!plan) throw new Error("missing plan");
    expect(round.complete(plan)?.map((c) => c.path)).toEqual(["b.ts"]);
    expect(round.accepts(plan)).toBe(false);
    const staged = { ...change("a.ts"), layer: "staged" as const };
    expect(round.applyChanges(round.version, [staged, change("b.ts")])?.map((c) => c.path)).toEqual(
      ["b.ts"],
    );
    expect(round.plan()?.paths).toEqual(["b.ts"]);
    expect(round.plan([staged])).toBeNull();
  });

  it("rename rollback includes both paths and excludes aliases sharing a consumed path", () => {
    const rename = change("new.ts", "old.ts");
    const round = ready([rename, change("old.ts"), change("keep.ts")]);
    const plan = round.plan([rename]);
    if (!plan) throw new Error("missing plan");
    expect(plan.paths).toEqual(["new.ts", "old.ts"]);
    expect(round.complete(plan)?.map((c) => c.path)).toEqual(["keep.ts"]);
  });

  it("reimported capture preserves consumed paths after switching sessions", () => {
    const round = ready();
    const plan = round.plan([change("a.ts")]);
    if (!plan) throw new Error("missing plan");
    round.complete(plan);
    round.reset("D:/other", "B");
    round.reset("D:/repo", "session-a");
    const version = round.start();
    round.capture(version, "before", before);
    round.settle();
    round.capture(version, "after", after);
    round.exclude(plan.paths);
    expect(
      round.applyChanges(version, [change("a.ts"), change("b.ts")])?.map((item) => item.path),
    ).toEqual(["b.ts"]);
    expect(round.plan([change("a.ts")])).toBeNull();
  });

  it("whole-round success permanently invalidates the turn", () => {
    const round = ready();
    const plan = round.plan();
    if (!plan) throw new Error("missing plan");
    expect(round.complete(plan)).toEqual([]);
    expect(round.plan()).toBeNull();
    expect(round.applyChanges(plan.version, [change("a.ts")])).toBeNull();
  });

  it("rejects forged paths and old snapshots", () => {
    const round = ready();
    expect(round.plan([change("unknown.ts")])).toBeNull();
    expect(
      round.plan([{ ...change("a.ts"), snapshot: { before: "old", after: "after" } }]),
    ).toBeNull();
    expect(round.plan([{ ...change("a.ts"), snapshot: undefined }])).toBeNull();
    expect(round.plan([])).toBeNull();
  });
});

describe("selectedVisibleChange", () => {
  it("does not keep details outside the current filter", () => {
    const unstaged = change("a.ts");
    const staged = { ...change("b.ts"), layer: "staged" as const };
    expect(selectedVisibleChange([staged], "unstaged|a.ts")).toBeNull();
    expect(selectedVisibleChange([], "unstaged|a.ts")).toBeNull();
    expect(selectedVisibleChange([unstaged], "unstaged|a.ts")).toBe(unstaged);
  });
});
