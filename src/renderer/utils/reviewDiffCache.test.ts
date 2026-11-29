import { describe, expect, it } from "vitest";
import type { GitChange, GitFileDiff } from "../../shared/ipc";
import { ReviewDiffCache, reviewDiffKey } from "./reviewDiffCache";

const change: GitChange = {
  path: "file.ts",
  oldPath: null,
  layer: "unstaged",
  status: "modified",
  additions: null,
  deletions: null,
};

function diff(path: string): GitFileDiff {
  return { path, oldPath: null, binary: false, conflicted: false, truncated: false, hunks: [] };
}

describe("review diff cache", () => {
  it("keeps an old diff visible while reconciling, then accepts the fresh response", () => {
    const cache = new ReviewDiffCache();
    const key = reviewDiffKey("D:/Repo", change);
    const previous = { ok: true, diff: diff("previous") } as const;
    cache.begin(key).settle(previous);
    const refresh = cache.begin(key);
    expect(cache.get(key)).toBe(previous);
    const next = { ok: true, diff: diff("fresh") } as const;
    expect(refresh.settle(next)).toBe(true);
    expect(cache.get(key)).toBe(next);
  });

  it.each([true, false])("rejects late same-key responses, including errors (ok=%s)", (ok) => {
    const cache = new ReviewDiffCache();
    const key = reviewDiffKey("D:/Repo", change);
    const old = cache.begin(key);
    const fresh = cache.begin(key);
    const latest = { ok: true, diff: diff("fresh") } as const;
    expect(fresh.settle(latest)).toBe(true);
    expect(
      old.settle(ok ? { ok: true, diff: diff("stale") } : { ok: false, error: "stale failure" }),
    ).toBe(false);
    expect(cache.get(key)).toBe(latest);
  });

  it("cancels both success and failure writes when a component unmounts or changes file", () => {
    const cache = new ReviewDiffCache();
    const old = cache.begin("old file");
    old.cancel();
    expect(old.settle({ ok: true, diff: diff("old file") })).toBe(false);
    const next = cache.begin("next file");
    next.cancel();
    expect(next.settle({ ok: false, error: "failure after unmount" })).toBe(false);
    expect(cache.get("old file")).toBeUndefined();
    expect(cache.get("next file")).toBeUndefined();
  });

  it("an old component cleanup cannot cancel a newer request for the same file", () => {
    const cache = new ReviewDiffCache();
    const old = cache.begin("file");
    const current = cache.begin("file");
    old.cancel();
    expect(current.settle({ ok: true, diff: diff("current") })).toBe(true);
  });

  it("bounds retained diffs by LRU and rejects stale writes even after eviction", () => {
    const cache = new ReviewDiffCache(2);
    cache.begin("a").settle({ ok: true, diff: diff("a") });
    cache.begin("b").settle({ ok: true, diff: diff("b") });
    cache.get("a");
    const stale = cache.begin("b");
    cache.begin("b").settle({ ok: false, error: "latest failure" });
    cache.get("a");
    cache.begin("c").settle({ ok: true, diff: diff("c") });
    expect(cache.get("b")).toBeUndefined();
    expect(stale.settle({ ok: true, diff: diff("stale b") })).toBe(false);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")?.ok).toBe(true);
    expect(cache.get("c")?.ok).toBe(true);
  });

  it("isolates repositories, snapshots, layers, and paths without delimiter collisions", () => {
    const key = reviewDiffKey("D:\\Repo\\", change);
    expect(key).toBe(reviewDiffKey("d:/repo", change));
    expect(key).not.toBe(reviewDiffKey("D:/Other", change));
    expect(key).not.toBe(reviewDiffKey("D:/Repo", { ...change, layer: "staged" }));
    expect(key).not.toBe(
      reviewDiffKey("D:/Repo", { ...change, snapshot: { before: "a", after: "b" } }),
    );
    expect(reviewDiffKey("D:/Repo", { ...change, path: "b|c", oldPath: "a" })).not.toBe(
      reviewDiffKey("D:/Repo", { ...change, path: "c", oldPath: "a|b" }),
    );
  });
});
