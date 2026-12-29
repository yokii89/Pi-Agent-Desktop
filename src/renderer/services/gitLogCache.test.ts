import { describe, expect, it, vi } from "vitest";
import type { GitLogRequest, GitLogResponse } from "../../shared/ipc";
import { createGitLogCache } from "./gitLogCache";

const query = { cwd: "worktree" };
const full = (revision: number): GitLogResponse => ({
  kind: "full",
  revision,
  data: { repoRoot: query.cwd, commits: [], truncated: false, currentBranch: null },
});

describe("审阅图谱渲染层基线", () => {
  it("重挂载共用在途请求，期间连续手动刷新只补一次对账", async () => {
    const read = vi
      .fn<(request: GitLogRequest) => Promise<GitLogResponse>>()
      .mockResolvedValueOnce(full(1))
      .mockResolvedValueOnce({ kind: "unchanged", revision: 1 });
    const graph = createGitLogCache(read);
    const first = graph.load(query);
    expect(graph.load(query)).toBe(first);
    expect(graph.load(query, 1)).toBe(first);
    expect(graph.load(query, 2)).toBe(first);
    expect(read).toHaveBeenCalledTimes(1);
    const result = await first;
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith({ ...query, baseRevision: 1 });
    expect(graph.peek(query)).toBe(result);
    expect(graph.peek({ cwd: "other" })).toBeNull();
    expect(graph.peek({ ...query, maxCount: 10 })).toBeNull();
  });

  it("失败不丢最后可见版本；越界行号或基线不匹配时只重试一次全量", async () => {
    const read = vi
      .fn<(request: GitLogRequest) => Promise<GitLogResponse>>()
      .mockResolvedValueOnce(full(1))
      .mockRejectedValueOnce(new Error("read failed"))
      .mockResolvedValueOnce({
        kind: "delta",
        baseRevision: 1,
        revision: 2,
        rows: [0],
        truncated: false,
        currentBranch: null,
      })
      .mockResolvedValueOnce(full(3))
      .mockResolvedValueOnce({ kind: "unchanged", revision: 99 })
      .mockResolvedValueOnce(full(4));
    const graph = createGitLogCache(read);
    const initial = await graph.load(query);
    await expect(graph.load(query)).rejects.toThrow("read failed");
    expect(graph.peek(query)).toBe(initial);
    const recovered = await graph.load(query);
    expect(recovered).not.toBe(initial);
    expect(await graph.load(query)).not.toBe(recovered);
    expect(read.mock.calls.map(([req]) => req.baseRevision)).toEqual([
      undefined,
      1,
      1,
      undefined,
      3,
      undefined,
    ]);
  });

  it("前一次读取失败也不会吞掉用户在途发起的刷新", async () => {
    const read = vi
      .fn<(request: GitLogRequest) => Promise<GitLogResponse>>()
      .mockRejectedValueOnce(new Error("temporary"))
      .mockResolvedValueOnce(full(1));
    const graph = createGitLogCache(read);
    const pending = graph.load(query);
    expect(graph.load(query, 1)).toBe(pending);
    const data = await pending;
    expect(graph.peek(query)).toBe(data);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
