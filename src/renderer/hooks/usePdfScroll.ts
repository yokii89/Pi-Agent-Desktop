import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  layoutPdfPages,
  type PdfDimensions,
  type PdfLayout,
  pdfPageWindow,
  pdfScrollAnchor,
} from "../utils/pdfLayout";
import { useDevicePixelRatio } from "./useDevicePixelRatio";

interface ScrollPosition {
  layout: PdfLayout;
  top: number;
  left: number;
  current: number;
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
    (target?: number) => {
      const element = scroller.current;
      if (!layout || !element?.clientHeight) return;
      const { scrollTop: top, scrollLeft: left } = element;
      const previous = position.current;
      // 跳页可能被文档末尾夹住；后到的 scroll 事件不能覆盖用户明确选中的短页。
      if (target === undefined && previous?.layout === layout && previous.top === top) {
        previous.left = left;
        return;
      }
      const next = pdfPageWindow(layout, top);
      if (target !== undefined) {
        const page = layout.pages[target];
        if (page.top < top + layout.viewport.height && page.top + page.size.height > top) {
          next.current = target;
        }
      }
      position.current = { layout, top, left, current: next.current };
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
    if (previous) element.scrollTo(pdfScrollAnchor(previous.layout, layout, previous));
    syncScroll(previous?.current);
  }, [layout, syncScroll]);

  function goToPage(index: number): void {
    const element = scroller.current;
    const page = layout?.pages[index];
    if (!layout || !page || !element) return;
    element.scrollTo(
      (layout.width - Math.max(page.size.width, layout.viewport.width)) / 2,
      page.top,
    );
    syncScroll(index);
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
