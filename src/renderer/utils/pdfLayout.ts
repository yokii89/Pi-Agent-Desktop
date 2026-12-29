import { getPdfViewportSize } from "./pdfViewport";
import { type PreviewBlock, previewWindow } from "./previewScroll";

export interface PdfDimensions {
  width: number;
  height: number;
}

export interface PdfPageFrame extends PreviewBlock {
  size: ReturnType<typeof getPdfViewportSize>;
}

export interface PdfLayout {
  pages: PdfPageFrame[];
  width: number;
  height: number;
  viewport: PdfDimensions;
}

/** 未读页共用首页的尺寸估计；只有滚到附近时才向 PDF.js 请求实际页面。 */
export function layoutPdfPages(
  dimensions: readonly PdfDimensions[],
  viewport: PdfDimensions & { gap: number },
  zoom: number | null,
  pixelRatio: number,
): PdfLayout {
  const estimated = getPdfViewportSize(dimensions[0], viewport.width, zoom, pixelRatio);
  let width = viewport.width;
  let height = 0;
  const pages = dimensions.map((page, index) => {
    const size =
      page === dimensions[0]
        ? estimated
        : getPdfViewportSize(page, viewport.width, zoom, pixelRatio);
    if (index > 0) height += viewport.gap;
    const top = height;
    width = Math.max(width, size.width);
    height += size.height;
    return { top, height: size.height, size };
  });
  return { pages, width, height, viewport };
}

/** 只绘制视口和上下各半屏。 */
export function pdfPageWindow(layout: PdfLayout, scrollTop: number, target?: number) {
  const { pages, viewport } = layout;
  return previewWindow(pages, scrollTop, viewport.height, viewport.height / 2, target);
}

/** 宽页边缘滚进窄页时，只有整页都在视口外才横向纠偏，避免干扰用户查阅同列。 */
export function pdfReadingLeft(layout: PdfLayout, current: number, left: number): number {
  const width = layout.pages[current].size.width;
  const start = (layout.width - width) / 2;
  const viewport = layout.viewport.width;
  if (left + viewport > start && left < start + width) return left;
  if (width <= viewport) return (layout.width - viewport) / 2;
  return left < start ? start : start + width - viewport;
}

/** 以当前页而不是整份文档的百分比为锚点，修正缩放、调宽和上方异形页补测引起的偏移。 */
export function pdfScrollAnchor(
  previous: PdfLayout,
  next: PdfLayout,
  position: { current: number; left: number; top: number; jumped?: boolean },
) {
  const before = previous.pages[position.current];
  const after = next.pages[position.current];
  const x = (position.left + (previous.viewport.width - previous.width) / 2) / before.size.width;
  const left = (next.width - next.viewport.width) / 2 + x * after.size.width;
  if (position.jumped) return { left, top: after.top };
  if (
    position.top > 0 &&
    position.current === previous.pages.length - 1 &&
    position.top + previous.viewport.height >= previous.height - 1
  ) {
    return { left, top: Math.max(0, next.height - next.viewport.height) };
  }
  const offset = position.top - before.top;
  // 一屏能放多页时，视口中心可能已经落在别页，不能拿它推算当前页的缩放锚点。
  const beforeSpan = Math.min(previous.viewport.height, before.size.height);
  const afterSpan = Math.min(next.viewport.height, after.size.height);
  const y =
    offset <= 1
      ? offset * Math.min(1, next.viewport.height / previous.viewport.height)
      : ((offset + beforeSpan / 2) / before.size.height) * after.size.height - afterSpan / 2;
  return { left, top: after.top + y };
}
