export interface TerminalDimensions {
  cols: number;
  rows: number;
}

/** 一个显示位置的生命周期；移除视图不会结束终端进程。 */
export interface TerminalViewport {
  measure(cols: number, rows: number): void;
  setVisible(visible: boolean): void;
  activate(): void;
  isActive(): boolean;
  dispose(): void;
}

interface ViewportEntry {
  visible: boolean;
  dimensions: TerminalDimensions | null;
  order: number;
  apply: (cols: number, rows: number) => void;
}

/**
 * 同一 pty 的视图共用字符网格，由最近操作的可见视图决定大小。
 * 只有该视图回应终端查询，避免镜像重复向 shell 写入控制序列。
 */
export class TerminalViewports {
  private entries = new Set<ViewportEntry>();
  private active: ViewportEntry | null = null;
  private dimensions: TerminalDimensions | null = null;
  private order = 0;

  constructor(private readonly resizePty: (cols: number, rows: number) => void) {}

  /** 登记显示位置；回调将共享网格尺寸应用到该位置的 xterm。 */
  connect(apply: (cols: number, rows: number) => void): TerminalViewport {
    const entry: ViewportEntry = { visible: false, dimensions: null, order: 0, apply };
    this.entries.add(entry);
    if (this.dimensions) apply(this.dimensions.cols, this.dimensions.rows);
    return {
      measure: (cols, rows) => {
        if (!this.entries.has(entry) || !validDimensions(cols, rows)) return;
        entry.dimensions = { cols, rows };
        this.reconcile();
      },
      setVisible: (visible) => {
        if (!this.entries.has(entry) || entry.visible === visible) return;
        entry.visible = visible;
        if (visible) entry.order = ++this.order;
        this.reconcile();
      },
      activate: () => {
        if (!this.entries.has(entry) || !entry.visible) return;
        entry.order = ++this.order;
        this.reconcile();
      },
      isActive: () => this.active === entry,
      dispose: () => {
        this.entries.delete(entry);
        this.reconcile();
      },
    };
  }

  private reconcile(): void {
    let next: ViewportEntry | null = null;
    for (const entry of this.entries) {
      if (entry.visible && entry.dimensions && (!next || entry.order > next.order)) next = entry;
    }
    this.active = next;
    const size = next?.dimensions;
    if (!size || (size.cols === this.dimensions?.cols && size.rows === this.dimensions.rows)) {
      return;
    }
    this.dimensions = size;
    for (const entry of this.entries) entry.apply(size.cols, size.rows);
    this.resizePty(size.cols, size.rows);
  }
}

function validDimensions(cols: number, rows: number): boolean {
  return Number.isInteger(cols) && Number.isInteger(rows) && cols >= 2 && rows >= 2;
}
