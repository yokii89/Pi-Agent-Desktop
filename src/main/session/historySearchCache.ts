import type { Stats } from "node:fs";

export type HistoryFileIdentity = Pick<Stats, "dev" | "ino" | "size" | "mtimeMs" | "ctimeMs">;

/** File versions include creation/change time so restored mtimes cannot revive rewritten data. */
export function sameHistoryFile(a: HistoryFileIdentity, b: HistoryFileIdentity): boolean {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeMs === b.mtimeMs &&
    a.ctimeMs === b.ctimeMs
  );
}

/** Memory-only LRU with entry and estimated-byte budgets; oversized values remain uncached. */
export class HistoryFileCache<T> {
  private readonly records = new Map<
    string,
    { stat: HistoryFileIdentity; value: T; bytes: number }
  >();
  private bytes = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly maxBytes: number,
  ) {}

  get(key: string, stat: HistoryFileIdentity): T | undefined {
    const record = this.records.get(key);
    if (!record) return undefined;
    if (!sameHistoryFile(record.stat, stat)) {
      this.delete(key);
      return undefined;
    }
    this.records.delete(key);
    this.records.set(key, record);
    return record.value;
  }

  set(key: string, stat: HistoryFileIdentity, value: T, bytes: number): void {
    this.delete(key);
    if (bytes > this.maxBytes) return;
    this.records.set(key, {
      stat: {
        dev: stat.dev,
        ino: stat.ino,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        ctimeMs: stat.ctimeMs,
      },
      value,
      bytes,
    });
    this.bytes += bytes;
    while (this.records.size > this.maxEntries || this.bytes > this.maxBytes) {
      const oldest = this.records.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
  }

  delete(key: string): void {
    const record = this.records.get(key);
    if (!record) return;
    this.bytes -= record.bytes;
    this.records.delete(key);
  }

  /** A bounded path hint for opaque message IDs; callers still verify realpath and file version. */
  *entries(): IterableIterator<[string, T]> {
    for (const [key, record] of this.records) yield [key, record.value];
  }
}
