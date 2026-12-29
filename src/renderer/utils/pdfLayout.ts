import { getPdfViewportSize } from "./pdfViewport";

export interface PdfDimensions {
  width: number;
  height: number;
}

export interface PdfPageFrame {
  top: number;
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
    return { top, size };
  });
  return { pages, width, height, viewport };
}

function pageAt(pages: readonly PdfPageFrame[], offset: number): number {
  let start = 0;
  let end = pages.length;
  while (start + 1 < end) {
    const middle = Math.floor((start + end) / 2);
    if (pages[middle].top <= offset) start = middle;
    else end = middle;
  }
  return start;
}

/** 只绘制视口和上下各半屏；首尾不足一屏时仍能定位、复制最后一页。 */
export function pdfPageWindow(layout: PdfLayout, scrollTop: number) {
  const { pages, viewport, height } = layout;
  const margin = viewport.height / 2;
  const first = pageAt(pages, scrollTop - margin);
  const last = pageAt(pages, scrollTop + viewport.height + margin);
  let current = pageAt(pages, scrollTop);
  const { top, size } = pages[current];
  if (scrollTop > 0 && scrollTop + viewport.height >= height - 1) {
    current = pages.length - 1;
  } else if (scrollTop > top + size.height - Math.min(margin, size.height / 2)) {
    current = Math.min(current + 1, last);
  }
  return { first, last, current };
}

/** 以当前页而不是整份文档的百分比为锚点，修正缩放、调宽和上方异形页补测引起的偏移。 */
export function pdfScrollAnchor(
  previous: PdfLayout,
  next: PdfLayout,
  position: { current: number; left: number; top: number },
) {
  const before = previous.pages[position.current];
  const after = next.pages[position.current];
  const x = (position.left + (previous.viewport.width - previous.width) / 2) / before.size.width;
  const offset = position.top - before.top;
  // 一屏能放多页时，视口中心可能已经落在别页，不能拿它推算当前页的缩放锚点。
  const beforeSpan = Math.min(previous.viewport.height, before.size.height);
  const afterSpan = Math.min(next.viewport.height, after.size.height);
  const y =
    offset <= 1
      ? offset * Math.min(1, next.viewport.height / previous.viewport.height)
      : ((offset + beforeSpan / 2) / before.size.height) * after.size.height - afterSpan / 2;
  return {
    left: (next.width - next.viewport.width) / 2 + x * after.size.width,
    top: after.top + y,
  };
}
