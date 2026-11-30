/** 一个查询对象也是其异步响应的身份；相同文字重新打开仍属于不同请求。 */
export interface ComposerSuggestionQuery {
  kind: "file" | "slash";
  query: string;
}

interface ComposerSuggestionSnapshot<T> {
  query: ComposerSuggestionQuery | null;
  request: ComposerSuggestionQuery | null;
  items: T[];
  loading: boolean;
  index: number;
}

/** 补全面板的查询、结果和键盘选择共用一个生命周期，关闭时立即废止响应。 */
export class ComposerSuggestions<T> {
  private snapshot: ComposerSuggestionSnapshot<T> = {
    query: null,
    request: null,
    items: [],
    loading: false,
    index: 0,
  };
  private readonly listeners = new Set<() => void>();

  getSnapshot = (): ComposerSuggestionSnapshot<T> => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(snapshot: ComposerSuggestionSnapshot<T>): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }

  open(query: ComposerSuggestionQuery): void {
    const current = this.snapshot.request;
    // 选区移动会反复上报同一个 token，不能因此重置键盘或鼠标的选择。
    if (current?.kind === query.kind && current.query === query.query) return;
    const request = { ...query };
    this.update({ query: request, request, items: [], loading: true, index: 0 });
  }

  /** 只接受当前请求的结果；局部命令可先发布，再等远端命令表补齐。 */
  resolve(request: ComposerSuggestionQuery, items: T[], loading = false): boolean {
    if (this.snapshot.request !== request) return false;
    this.update({
      ...this.snapshot,
      items,
      loading,
      index: Math.max(0, Math.min(this.snapshot.index, items.length - 1)),
    });
    return true;
  }

  select(index: number): void {
    if (!this.snapshot.request) return;
    const next = Math.max(0, Math.min(index, this.snapshot.items.length - 1));
    if (next !== this.snapshot.index) this.update({ ...this.snapshot, index: next });
  }

  move(delta: -1 | 1): boolean {
    if (!this.snapshot.request) return false;
    const count = this.snapshot.items.length;
    if (count > 0) this.select((this.snapshot.index + delta + count) % count);
    return true;
  }

  /** 查询未退出时 Enter 始终归补全处理，loading/空列表不能落到发送。 */
  enter(): { handled: false } | { handled: true; item: T | undefined } {
    if (!this.snapshot.request) return { handled: false };
    return { handled: true, item: this.snapshot.items[this.snapshot.index] };
  }

  contains(item: T): boolean {
    return this.snapshot.request !== null && this.snapshot.items.includes(item);
  }

  /** 保留淡出动画所需的显示内容，交互与响应身份立即失效。 */
  close(): void {
    if (!this.snapshot.request) return;
    this.update({ ...this.snapshot, request: null, loading: false });
  }

  clear = (): void => {
    if (!this.snapshot.query) return;
    this.update({ query: null, request: null, items: [], loading: false, index: 0 });
  };
}
