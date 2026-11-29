import type { GitChange, GitFileDiff } from "../../shared/ipc";

export type CacheEntry = { ok: true; diff: GitFileDiff } | { ok: false; error: string };

/** 使用结构化键，避免路径中的分隔符与快照字段发生碰撞。 */
export function reviewDiffKey(repoRoot: string, change: GitChange): string {
  return JSON.stringify([
    repoRoot.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, ""),
    change.snapshot?.before ?? null,
    change.snapshot?.after ?? null,
    change.layer,
    change.oldPath,
    change.path,
  ]);
}

/** 保留旧 diff 供后台对账；同键只有最后一个仍有效的请求能回写。 */
export class ReviewDiffCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly requests = new Map<string, symbol>();

  constructor(private readonly limit = 100) {}

  /** 读取也更新 LRU 次序，轮询无需丢掉已展示的 diff。 */
  get(key: string): CacheEntry | undefined {
    const entry = this.entries.get(key);
    if (entry) {
      this.entries.delete(key);
      this.entries.set(key, entry);
    }
    return entry;
  }

  /** 调用方在切文件或卸载时取消，成功和失败响应遵守相同的版本检查。 */
  begin(key: string): { settle: (entry: CacheEntry) => boolean; cancel: () => void } {
    const token = Symbol(key);
    this.requests.set(key, token);
    return {
      settle: (entry) => {
        if (this.requests.get(key) !== token) return false;
        this.requests.delete(key);
        this.entries.delete(key);
        this.entries.set(key, entry);
        while (this.entries.size > Math.max(1, this.limit)) {
          const oldest = this.entries.keys().next().value;
          if (oldest !== undefined) this.entries.delete(oldest);
        }
        return true;
      },
      cancel: () => {
        if (this.requests.get(key) === token) this.requests.delete(key);
      },
    };
  }
}
