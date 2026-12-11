import { describe, expect, it, vi } from "vitest";
import { createStyleEditOperations } from "./styleEditOperations";

function deferred() {
  let resolve: (value: boolean) => void = () => undefined;
  const promise = new Promise<boolean>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("style edit operation ordering", () => {
  it("waits for an issued preview before clearing and cancels its remaining nodes", async () => {
    const operations = createStyleEditOperations();
    const firstWrite = deferred();
    const events: string[] = [];
    const applying = operations.apply(async (operation) => {
      events.push("write first");
      await firstWrite.promise;
      if (!operation.isCurrent()) return false;
      events.push("write second");
      return true;
    });
    await Promise.resolve();
    const clearing = operations.clear(async () => {
      events.push("clear");
      return true;
    });
    await Promise.resolve();
    expect(events).toEqual(["write first"]);
    firstWrite.resolve(true);
    expect(await applying).toBe(false);
    expect(await clearing).toBe(true);
    expect(events).toEqual(["write first", "clear"]);
  });

  it("blocks preview writes and coalesces repeated clears while cleanup is pending", async () => {
    const operations = createStyleEditOperations();
    const response = deferred();
    const clear = vi.fn(() => response.promise);
    const first = operations.clear(clear);
    const second = operations.clear(clear);
    const apply = vi.fn(async () => true);
    expect(first).toBe(second);
    expect(await operations.apply(apply)).toBe(false);
    expect(apply).not.toHaveBeenCalled();
    expect(clear).toHaveBeenCalledTimes(1);
    response.resolve(true);
    expect(await first).toBe(true);
    expect(operations.isBusy()).toBe(false);
    expect(await operations.apply(apply)).toBe(true);
  });

  it("does not clear a newly selected page while an old write is settling", async () => {
    const operations = createStyleEditOperations();
    const oldWrite = deferred();
    const applying = operations.apply(() => oldWrite.promise);
    await Promise.resolve();
    const clear = vi.fn(async () => true);
    const clearing = operations.clear(clear);
    operations.invalidate();
    expect(await operations.apply(async () => true)).toBe(true);
    oldWrite.resolve(true);
    expect(await applying).toBe(false);
    expect(await clearing).toBe(false);
    expect(clear).not.toHaveBeenCalled();
  });

  it("discards a late clear response after navigation instead of clearing new drafts", async () => {
    const operations = createStyleEditOperations();
    const response = deferred();
    const discardDrafts = vi.fn();
    const clearing = operations.clear(async (operation) => {
      await response.promise;
      if (!operation.isCurrent()) return false;
      discardDrafts();
      return true;
    });
    await Promise.resolve();
    operations.invalidate();
    response.resolve(true);
    expect(await clearing).toBe(false);
    expect(discardDrafts).not.toHaveBeenCalled();
  });

  it("shares an in-flight apply and releases the queue after a failure", async () => {
    const operations = createStyleEditOperations();
    const response = deferred();
    const apply = vi.fn(() => response.promise);
    const first = operations.apply(apply);
    const second = operations.apply(apply);
    expect(first).toBe(second);
    response.resolve(false);
    expect(await first).toBe(false);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(operations.isBusy()).toBe(false);
    expect(await operations.clear(async () => true)).toBe(true);
  });

  it("allows retry after cleanup rejects", async () => {
    const operations = createStyleEditOperations();
    expect(
      await operations.clear(async () => {
        throw new Error("IPC unavailable");
      }),
    ).toBe(false);
    expect(operations.isBusy()).toBe(false);
    expect(await operations.clear(async () => true)).toBe(true);
  });
});
