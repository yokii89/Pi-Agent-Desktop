import type { Terminal } from "@xterm/xterm";
import type { TextSelectionSource } from "./textSelection";

/** 将 xterm 的缓冲区选区接入共享工具条，复制时保留终端的换行与缩进。 */
export function createTerminalSelectionSource(
  term: Terminal,
  container: HTMLElement,
): TextSelectionSource {
  const screen = term.element?.querySelector<HTMLElement>(".xterm-screen");
  return {
    read() {
      // 两处终端可同时显示；只有当前操作的视图拥有选区浮层。
      if (!container.contains(document.activeElement)) return null;
      const selection = term.getSelectionPosition();
      if (!selection || !screen) return null;
      const box = container.getBoundingClientRect();
      const grid = screen.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0 || grid.width <= 0 || grid.height <= 0) return null;
      const cellWidth = grid.width / term.cols;
      const cellHeight = grid.height / term.rows;
      const viewportY = term.buffer.active.viewportY;
      const singleLine = selection.start.y === selection.end.y;
      // 终点在下一行第 0 列时，下一行本身没有选中文字。
      const endRow = selection.end.y + (selection.end.x === 0 && !singleLine ? 0 : 1);
      const top = Math.max(
        grid.top,
        box.top,
        grid.top + (selection.start.y - viewportY) * cellHeight,
      );
      const bottom = Math.min(
        grid.bottom,
        box.bottom,
        grid.top + (endRow - viewportY) * cellHeight,
      );
      const left = Math.max(
        box.left,
        grid.left + (singleLine ? Math.min(selection.start.x, selection.end.x) * cellWidth : 0),
      );
      const right = Math.min(
        box.right,
        singleLine
          ? grid.left + Math.max(selection.start.x, selection.end.x) * cellWidth
          : grid.right,
      );
      if (bottom <= top || right <= left) return null;
      return {
        rect: { left, top, bottom, width: right - left },
        getText: () => term.getSelection(),
      };
    },
    clear: () => term.clearSelection(),
    subscribe(listener) {
      const subscriptions = [
        term.onSelectionChange(listener),
        term.onScroll(listener),
        term.onResize(listener),
      ];
      container.addEventListener("focusin", listener);
      container.addEventListener("focusout", listener);
      // xterm 重选同一范围时可能省略选区事件，松手仍需同步；拖出终端后松手也算数。
      document.addEventListener("mouseup", listener);
      const observer = new ResizeObserver(listener);
      observer.observe(container);
      if (screen) observer.observe(screen);
      return () => {
        for (const subscription of subscriptions) subscription.dispose();
        container.removeEventListener("focusin", listener);
        container.removeEventListener("focusout", listener);
        document.removeEventListener("mouseup", listener);
        observer.disconnect();
      };
    },
  };
}
