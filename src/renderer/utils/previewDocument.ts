import type { RefObject } from "react";
import type { TextSelectionSource } from "./textSelection";

export const PREVIEW_CONTENT_EVENT = "pidesk-preview-content";
export const PREVIEW_SELECTION_EVENT = "pidesk-preview-selection";

/** Office pages have their own document so file-provided styles never reach the application. */
export function previewFrame(container: HTMLElement | null): HTMLIFrameElement | null {
  return container?.querySelector<HTMLIFrameElement>("iframe[data-office-preview]") ?? null;
}

/** The current rendered page, or the normal in-page preview for other formats. */
export function previewDocumentRoot(container: HTMLElement | null): HTMLElement | null {
  // 连续滚动中的相邻页可能仅为预渲染；查找与全选应和「复制本页」使用相同的阅读页。
  const frame = previewFrame(container);
  if (frame) {
    return (
      frame.contentDocument?.querySelector<HTMLElement>(
        '[data-office-page][aria-current="page"]',
      ) ?? null
    );
  }
  return container?.querySelector<HTMLElement>('[data-pdf-page][aria-current="page"]') ?? container;
}

/** A Range must be highlighted in its owning window, even when that document is inside a frame. */
export function previewHighlights(root: HTMLElement | null): typeof CSS.highlights | undefined {
  const view = root?.ownerDocument.defaultView as (Window & Pick<typeof globalThis, "CSS">) | null;
  return view?.CSS?.highlights;
}

/** 分页文档只滚动自己的阅读区。PDF 放大后要按命中字符而不是整行做双轴定位。 */
export function revealPageRange(range: Range): boolean {
  const node = range.startContainer;
  const doc = node.ownerDocument;
  const scroller = doc?.defaultView?.frameElement
    ? doc.getElementById("office-content")
    : node.parentElement?.closest<HTMLElement>("[data-pdf-scroll]");
  if (!scroller) return false;
  const rect = range.getBoundingClientRect();
  const bounds = scroller.getBoundingClientRect();
  const bottom = bounds.top + scroller.clientHeight;
  const right = bounds.left + scroller.clientWidth;
  if (rect.top < bounds.top || rect.height > scroller.clientHeight)
    scroller.scrollTop += rect.top - bounds.top;
  else if (rect.bottom > bottom) scroller.scrollTop += rect.bottom - bottom;
  if (rect.left < bounds.left || rect.width > scroller.clientWidth)
    scroller.scrollLeft += rect.left - bounds.left;
  else if (rect.right > right) scroller.scrollLeft += rect.right - right;
  return true;
}

/** Adapt frame coordinates and selection events to the shared copy/quote toolbar. */
export function frameSelectionSource(
  container: RefObject<HTMLElement | null>,
): TextSelectionSource {
  return {
    read() {
      const frame = previewFrame(container.current);
      const selection = frame?.contentWindow?.getSelection();
      if (!frame || !selection || selection.isCollapsed || !selection.rangeCount) return null;
      const range = selection.getRangeAt(0);
      const root = frame.contentDocument?.getElementById("office-content");
      if (!root?.contains(range.commonAncestorContainer)) return null;
      const rect = range.getBoundingClientRect();
      const offset = frame.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > offset.height) return null;
      return {
        rect: {
          left: rect.left + offset.left,
          top: rect.top + offset.top,
          bottom: rect.bottom + offset.top,
          width: rect.width,
        },
        getText: () => selection.toString(),
      };
    },
    clear: () => previewFrame(container.current)?.contentWindow?.getSelection()?.removeAllRanges(),
    subscribe(listener) {
      const element = container.current;
      element?.addEventListener(PREVIEW_SELECTION_EVENT, listener);
      return () => element?.removeEventListener(PREVIEW_SELECTION_EVENT, listener);
    },
  };
}
