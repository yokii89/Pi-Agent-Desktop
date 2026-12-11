import { describe, expect, it } from "vitest";
import { HistoryFileCache } from "./historySearchCache";

const version = { dev: 1, ino: 2, size: 10, mtimeMs: 20, ctimeMs: 30 };

describe("bounded history file caches", () => {
  it("evicts the least recently used entry at the entry limit", () => {
    const cache = new HistoryFileCache<string>(2, 100);
    cache.set("one", version, "one", 10);
    cache.set("two", version, "two", 10);
    expect(cache.get("one", version)).toBe("one");
    cache.set("three", version, "three", 10);
    expect(cache.get("two", version)).toBeUndefined();
    expect([...cache.entries()].map(([key]) => key)).toEqual(["one", "three"]);
  });

  it("bounds aggregate bytes, accounts for replacements and rejects oversized values", () => {
    const cache = new HistoryFileCache<string>(100, 30);
    cache.set("one", version, "one", 20);
    cache.set("two", version, "two", 20);
    expect(cache.get("one", version)).toBeUndefined();
    cache.set("two", version, "smaller", 5);
    cache.set("three", version, "three", 20);
    expect(cache.get("two", version)).toBe("smaller");
    cache.set("three", version, "oversized", 31);
    expect(cache.get("three", version)).toBeUndefined();
    expect([...cache.entries()]).toEqual([["two", "smaller"]]);
  });

  it("invalidates every file identity field, including ctime with a restored mtime", () => {
    const cache = new HistoryFileCache<string>(10, 100);
    for (const field of Object.keys(version) as Array<keyof typeof version>) {
      cache.set("file", version, "body", 10);
      expect(cache.get("file", { ...version, [field]: version[field] + 1 })).toBeUndefined();
      expect([...cache.entries()]).toEqual([]);
    }
  });
});
