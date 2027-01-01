import { describe, expect, it, vi } from "vitest";
import type { SessionSummary } from "../../shared/ipc";
import { createSessionListRefresh } from "./sessionListRefresh";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function summary(id: string): SessionSummary {
  return {
    id,
    file: `/sessions/${id}.jsonl`,
    startedAt: 1,
    updatedAt: 1,
    firstUserMessage: id,
    sessionName: null,
    cwd: null,
  };
}

describe("session list refresh", () => {
  it("returns and publishes the freshly read history", async () => {
    const sessions = [summary("saved")];
    const apply = vi.fn();
    const refresh = createSessionListRefresh(async () => sessions, apply);
    expect(await refresh()).toBe(sessions);
    expect(apply).toHaveBeenCalledExactlyOnceWith(sessions);
  });

  it("rereads after a new session arrives during a scan without publishing the old list", async () => {
    const old = deferred<SessionSummary[]>();
    const latest = deferred<SessionSummary[]>();
    const read = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    const apply = vi.fn();
    const refresh = createSessionListRefresh(read, apply);

    const first = refresh();
    const afterSend = refresh();
    const afterSettle = refresh();
    expect(read).toHaveBeenCalledTimes(1);
    old.resolve([]);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(apply).not.toHaveBeenCalled();

    const saved = [summary("new-session")];
    latest.resolve(saved);
    expect(await Promise.all([first, afterSend, afterSettle])).toEqual([saved, saved, saved]);
    expect(apply).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("also rereads when another submission arrives during the follow-up scan", async () => {
    const first = deferred<SessionSummary[]>();
    const second = deferred<SessionSummary[]>();
    const saved = [summary("a"), summary("b")];
    const read = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockResolvedValueOnce(saved);
    const apply = vi.fn();
    const refresh = createSessionListRefresh(read, apply);

    const task = refresh();
    void refresh();
    first.resolve([]);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    const other = refresh();
    second.resolve([summary("a")]);
    expect(await Promise.all([task, other])).toEqual([saved, saved]);
    expect(apply).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("accepts a new refresh in the microtask immediately after publication", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([summary("new")]);
    let next: Promise<SessionSummary[]> | undefined;
    const apply = vi.fn().mockImplementationOnce(() => {
      queueMicrotask(() => {
        next = refresh();
      });
    });
    const refresh = createSessionListRefresh(read, apply);
    await refresh();
    expect(await next).toEqual([summary("new")]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenLastCalledWith([summary("new")]);
  });

  it("can refresh again after a failed read and keeps the previous list on failure", async () => {
    const saved = [summary("saved")];
    const read = vi.fn().mockRejectedValueOnce(new Error("read failed")).mockResolvedValue(saved);
    const apply = vi.fn();
    const refresh = createSessionListRefresh(read, apply);

    await expect(refresh()).rejects.toThrow("read failed");
    expect(apply).not.toHaveBeenCalled();
    expect(await refresh()).toBe(saved);
    expect(apply).toHaveBeenCalledExactlyOnceWith(saved);
  });
});
