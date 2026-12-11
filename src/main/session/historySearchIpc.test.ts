import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_IPC } from "../../shared/ipc";

const f = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>(),
  getMainWindow: vi.fn(),
  search: vi.fn(),
  locate: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (key: string, handler: (event: unknown, raw: unknown) => Promise<unknown>) =>
      f.handlers.set(key, handler),
  },
}));
vi.mock("../window/createMainWindow", () => ({ getMainWindow: f.getMainWindow }));
vi.mock("./historySearch", async (original) => {
  const module = await original<typeof import("./historySearch")>();
  return { ...module, searchHistory: f.search, locateHistoryMessage: f.locate };
});
vi.mock("./sessionHistory", () => ({ getSessionMeta: vi.fn(), invalidateSessionMeta: vi.fn() }));
vi.mock("../settings/settings", () => ({ getSettings: vi.fn() }));

import { registerHistorySearchIpc } from "./historySearchIpc";

function setup() {
  const contents = Object.assign(new EventEmitter(), { mainFrame: {} });
  f.getMainWindow.mockReturnValue({ webContents: contents, isDestroyed: () => false });
  registerHistorySearchIpc();
  return { contents, event: { sender: contents, senderFrame: contents.mainFrame } };
}
beforeEach(() => {
  vi.clearAllMocks();
  f.handlers.clear();
});

describe("saved history IPC boundary", () => {
  it("rejects foreign windows and child frames with an error envelope", async () => {
    const { event } = setup();
    for (const handler of f.handlers.values()) {
      expect(await handler({ ...event, sender: {} }, {})).toEqual({
        ok: false,
        error: "UNTRUSTED_SENDER",
      });
      expect(await handler({ ...event, senderFrame: {} }, {})).toEqual({
        ok: false,
        error: "UNTRUSTED_SENDER",
      });
    }
    expect(f.search).not.toHaveBeenCalled();
    expect(f.locate).not.toHaveBeenCalled();
  });

  it("validates requests and returns lookup null without masking read errors", async () => {
    const { event } = setup();
    const search = f.handlers.get(SESSION_IPC.searchHistory);
    const locate = f.handlers.get(SESSION_IPC.locateHistoryMessage);
    expect(await search?.(event, {})).toMatchObject({ ok: false });
    expect(await locate?.(event, { sessionId: "../secret", entryId: "m" })).toMatchObject({
      ok: false,
    });
    f.locate.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("disk unavailable"));
    const target = { sessionId: "header", entryId: "entry", textOffset: 19488 };
    expect(await locate?.(event, target)).toEqual({ ok: true, data: null });
    expect(f.locate).toHaveBeenLastCalledWith(target, expect.any(AbortSignal));
    expect(await locate?.(event, { ...target, textOffset: -1 })).toMatchObject({ ok: false });
    expect(await locate?.(event, { ...target, textOffset: 64 * 1024 * 1024 + 1 })).toMatchObject({
      ok: false,
    });
    expect(await locate?.(event, target)).toEqual({ ok: false, error: "disk unavailable" });
  });

  it("cancels historical lookups explicitly and releases the sender listener", async () => {
    const { event, contents } = setup();
    const locate = f.handlers.get(SESSION_IPC.locateHistoryMessage);
    const cancel = f.handlers.get(SESSION_IPC.cancelHistoryLocate);
    let complete: (() => void) | undefined;
    let signal: AbortSignal | undefined;
    f.locate.mockImplementationOnce((_target, requestSignal: AbortSignal) => {
      signal = requestSignal;
      return new Promise<void>((resolve) => {
        complete = resolve;
      });
    });
    const pending = locate?.(event, { sessionId: "header", entryId: "entry" });
    await cancel?.(event, undefined);
    expect(signal?.aborted).toBe(true);
    complete?.();
    await pending;
    expect(contents.listenerCount("destroyed")).toBe(0);
  });

  it("aborts both active operations when their renderer is destroyed", async () => {
    const { event, contents } = setup();
    const search = f.handlers.get(SESSION_IPC.searchHistory);
    const locate = f.handlers.get(SESSION_IPC.locateHistoryMessage);
    let finishSearch: (() => void) | undefined;
    let finishLocate: (() => void) | undefined;
    let searchSignal: AbortSignal | undefined;
    let locateSignal: AbortSignal | undefined;
    f.search.mockImplementationOnce((_request, signal: AbortSignal) => {
      searchSignal = signal;
      return new Promise<void>((resolve) => {
        finishSearch = resolve;
      });
    });
    f.locate.mockImplementationOnce((_target, signal: AbortSignal) => {
      locateSignal = signal;
      return new Promise<void>((resolve) => {
        finishLocate = resolve;
      });
    });
    const pendingSearch = search?.(event, { cwd: "C:/repo", query: "needle" });
    const pendingLocate = locate?.(event, { sessionId: "header", entryId: "entry" });
    contents.emit("destroyed");
    expect(searchSignal?.aborted).toBe(true);
    expect(locateSignal?.aborted).toBe(true);
    finishSearch?.();
    finishLocate?.();
    await Promise.all([pendingSearch, pendingLocate]);
    expect(contents.listenerCount("destroyed")).toBe(0);
  });

  it("aborts only a superseded request from the same sender and removes lifecycle listeners", async () => {
    const { event, contents } = setup();
    const search = f.handlers.get(SESSION_IPC.searchHistory);
    let complete: (() => void) | undefined;
    let firstSignal: AbortSignal | undefined;
    f.search
      .mockImplementationOnce((_req, signal: AbortSignal) => {
        firstSignal = signal;
        return new Promise<void>((resolve) => {
          complete = resolve;
        });
      })
      .mockResolvedValueOnce({ hits: [], total: 0, nextOffset: null, skippedFiles: 0 });
    const pending = search?.(event, { cwd: "C:/repo", query: "first" });
    await search?.(event, { cwd: "C:/repo", query: "second" });
    expect(firstSignal?.aborted).toBe(true);
    complete?.();
    await pending;
    expect(contents.listenerCount("destroyed")).toBe(0);
  });
});
