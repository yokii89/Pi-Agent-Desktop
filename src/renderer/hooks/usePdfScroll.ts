import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  layoutPdfPages,
  type PdfDimensions,
  type PdfLayout,
  pdfPageWindow,
  pdfReadingLeft,
  pdfScrollAnchor,
} from "../utils/pdfLayout";
import { liveScrollOffset } from "../utils/previewScroll";
import { useDevicePixelRatio } from "./useDevicePixelRatio";

interface ScrollPosition {
  layout: PdfLayout;
  top: number;
  left: number;
  current: number;
  jumped: boolean;
}

/** 文档内统一使用从 0 开始的页索引，只有 PDF.js 和界面文案使用页码。 */
export function usePdfScroll(pageCount: number, firstPage: PdfDimensions) {
  const scroller = useRef<HTMLElement>(null);
  const position = useRef<ScrollPosition | null>(null);
  const [viewport, setViewport] = useState<(PdfDimensions & { gap: number }) | null>(null);
  const [dimensions, setDimensions] = useState(() =>
    Array<PdfDimensions>(pageCount).fill(firstPage),
  );
  const [range, setRange] = useState({ first: 0, last: 0, current: 0 });
  const [zoom, setZoom] = useState<number | null>(null);
  const pixelRatio = useDevicePixelRatio();
  const layout = useMemo(
    () => (viewport ? layoutPdfPages(dimensions, viewport, zoom, pixelRatio) : null),
    [dimensions, viewport, zoom, pixelRatio],
  );

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height, y } = entry.contentRect;
      // 文件面板隐藏时保留阅读位置。页间距由相邻两页各自的内边距组成。
      if (width > 0 && height > 0) setViewport({ width, height, gap: 2 * y });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const measurePage = useCallback((index: number, { width, height }: PdfDimensions) => {
    setDimensions((sizes) => {
      if (sizes[index].width === width && sizes[index].height === height) return sizes;
      const next = sizes.slice();
      next[index] = { width, height };
      return next;
    });
  }, []);

  const syncScroll = useCallback(
    (target?: number, jumped = false) => {
      const element = scroller.current;
      if (!layout || !element?.clientHeight) return;
      const { scrollTop: top, scrollLeft: left } = element;
      const previous = position.current;
      // 跳页可能被文档末尾夹住；后到的 scroll 事件不能覆盖用户明确选中的短页。
      if (target === undefined && previous?.layout === layout && previous.top === top) {
        previous.left = left;
        return;
      }
      const next = pdfPageWindow(layout, top, target);
      if (previous && previous.current !== next.current) {
        const visibleLeft = pdfReadingLeft(layout, next.current, left);
        if (visibleLeft !== left) element.scrollLeft = visibleLeft;
      }
      position.current = { layout, top, left: element.scrollLeft, current: next.current, jumped };
      setRange((old) =>
        old.first === next.first && old.last === next.last && old.current === next.current
          ? old
          : next,
      );
    },
    [layout],
  );

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!layout || !element?.clientHeight) return;
    const previous = position.current;
    if (!previous) {
      syncScroll();
      return;
    }
    const top = liveScrollOffset(
      previous.top,
      element.scrollTop,
      element.scrollHeight - element.clientHeight,
    );
    const left = liveScrollOffset(
      previous.left,
      element.scrollLeft,
      element.scrollWidth - element.clientWidth,
    );
    const moved = top !== previous.top;
    const current = moved ? pdfPageWindow(previous.layout, top).current : previous.current;
    const jumped = !moved && previous.jumped;
    element.scrollTo(pdfScrollAnchor(previous.layout, layout, { top, left, current, jumped }));
    syncScroll(current, jumped);
  }, [layout, syncScroll]);

  function goToPage(index: number): void {
    const element = scroller.current;
    const page = layout?.pages[index];
    if (!layout || !page || !element) return;
    element.scrollTo(
      (layout.width - Math.max(page.size.width, layout.viewport.width)) / 2,
      page.top,
    );
    syncScroll(index, true);
  }

  return {
    scroller,
    layout,
    range,
    zoom,
    setZoom,
    measurePage,
    goToPage,
    onScroll: () => syncScroll(),
  };
}
