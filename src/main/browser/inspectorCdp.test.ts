import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cdp = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("./cdp", () => ({ sendCommand: cdp.send }));

import { ensureDocumentRequested, resetDocumentCache } from "./inspectorCdp";

function page(): WebContents {
  return Object.assign(new EventEmitter(), {
    debugger: new EventEmitter(),
  }) as unknown as WebContents;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

beforeEach(() => {
  resetDocumentCache();
  cdp.send.mockReset();
});

describe("document request ownership", () => {
  it("shares an in-flight request and its completed root for the same page", async () => {
    const wc = page();
    const document = deferred<{ root: { nodeId: number } }>();
    cdp.send.mockReturnValue(document.promise);
    const first = ensureDocumentRequested(wc);
    const second = ensureDocumentRequested(wc);
    expect(cdp.send).toHaveBeenCalledTimes(1);
    document.resolve({ root: { nodeId: 3 } });
    expect(await Promise.all([first, second])).toEqual([3, 3]);
    expect(await ensureDocumentRequested(wc)).toBe(3);
    expect(cdp.send).toHaveBeenCalledTimes(1);
  });

  it("keeps concurrent requests from different WebContents separate", async () => {
    const a = page();
    const b = page();
    cdp.send.mockImplementation(async (wc: WebContents) => ({
      root: { nodeId: wc === a ? 3 : 5 },
    }));
    expect(await Promise.all([ensureDocumentRequested(a), ensureDocumentRequested(b)])).toEqual([
      3, 5,
    ]);
    expect(await ensureDocumentRequested(a)).toBe(3);
    expect(cdp.send).toHaveBeenCalledTimes(2);
  });

  it("rejects a late root after reset without deleting the new request", async () => {
    const wc = page();
    const old = deferred<{ root: { nodeId: number } }>();
    cdp.send.mockReturnValueOnce(old.promise).mockResolvedValue({ root: { nodeId: 9 } });
    const rejected = expect(ensureDocumentRequested(wc)).rejects.toThrow("文档已变更");
    resetDocumentCache();
    expect(await ensureDocumentRequested(wc)).toBe(9);
    old.resolve({ root: { nodeId: 3 } });
    await rejected;
    expect(await ensureDocumentRequested(wc)).toBe(9);
    expect(cdp.send).toHaveBeenCalledTimes(2);
  });

  it("invalidates even an unbound page when its document changes", async () => {
    const wc = page();
    const old = deferred<{ root: { nodeId: number } }>();
    cdp.send.mockReturnValueOnce(old.promise).mockResolvedValue({ root: { nodeId: 9 } });
    const rejected = expect(ensureDocumentRequested(wc)).rejects.toThrow("文档已变更");
    wc.emit("did-navigate", {}, "https://same.test/");
    old.resolve({ root: { nodeId: 3 } });
    await rejected;
    expect(await ensureDocumentRequested(wc)).toBe(9);
  });

  it("allows retry after a failed getDocument", async () => {
    const wc = page();
    cdp.send
      .mockRejectedValueOnce(new Error("transport failed"))
      .mockResolvedValue({ root: { nodeId: 8 } });
    await expect(ensureDocumentRequested(wc)).rejects.toThrow("transport failed");
    expect(await ensureDocumentRequested(wc)).toBe(8);
  });
});
