import { normalizeCwdKey } from "../services/slashCommandCache";

export interface ReviewCommitDraft {
  readonly text: string;
}

const EMPTY_DRAFT: ReviewCommitDraft = { text: "" };

/** 仓库草稿只存于应用内存；对象身份用于保护提交期间的新输入。 */
export class ReviewCommitDrafts {
  private readonly drafts = new Map<string, ReviewCommitDraft>();
  private readonly listeners = new Set<() => void>();

  private key(repoRoot: string | null): string | null {
    const normalized = normalizeCwdKey(repoRoot);
    return normalized ? normalized.replace(/\/+$/, "") || "/" : null;
  }

  /** 同仓库不同路径写法读取同一份稳定快照。 */
  get(repoRoot: string | null): ReviewCommitDraft {
    const key = this.key(repoRoot);
    return (key && this.drafts.get(key)) || EMPTY_DRAFT;
  }

  /** 每次实际编辑都换快照，改回原文也不会被旧提交清空。 */
  set(repoRoot: string | null, text: string): void {
    const key = this.key(repoRoot);
    if (!key || this.get(repoRoot).text === text) return;
    if (text) this.drafts.set(key, { text });
    else this.drafts.delete(key);
    this.emit();
  }

  /** 仅在成功提交的草稿仍是当前版本时清空对应仓库。 */
  clearSubmitted(repoRoot: string | null, submitted: ReviewCommitDraft): void {
    const key = this.key(repoRoot);
    if (!key || this.drafts.get(key) !== submitted) return;
    this.drafts.delete(key);
    this.emit();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

/** 跨审查宿主及页签共享，组件卸载不会移除草稿。 */
export const reviewCommitDrafts = new ReviewCommitDrafts();
