import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { type OfficeLayout, officeBlockWindow, officeScrollAnchor } from "../utils/officeLayout";
import { liveScrollOffset } from "../utils/previewScroll";

interface ScrollPosition {
  layout: OfficeLayout;
  viewport: number;
  top: number;
  current: number;
  jumped: boolean;
}

/** 首块量好前不猜测文档长度。滚动只更新可见窗口，不重启窗口内已有的渲染任务。 */
export function useOfficeScroll(
  scroller: HTMLElement | null,
  layout: OfficeLayout | null,
  stickyHeader?: RefObject<HTMLElement | null>,
) {
  const [range, setRange] = useState({ first: 0, last: 0, current: 0 });
  const position = useRef<ScrollPosition | null>(null);

  const sync = useCallback(
    (target?: number, jumped = false) => {
      const state = position.current;
      if (!state || !scroller?.clientHeight) return;
      const top = scroller.scrollTop;
      const next = officeBlockWindow(state.layout, top, state.viewport, target);
      position.current = { ...state, top, current: next.current, jumped };
      setRange((old) =>
        old.first === next.first && old.last === next.last && old.current === next.current
          ? old
          : next,
      );
    },
    [scroller],
  );

  useLayoutEffect(() => {
    if (!scroller || !layout) return;
    const header = stickyHeader?.current;
    const reflow = () => {
      // 行块从表头下方算起，不能把固定表头占用的高度当作可读区。
      const viewport = scroller.clientHeight - (header?.getBoundingClientRect().height ?? 0);
      const previous = position.current;
      if (viewport <= 0 || (previous?.layout === layout && previous.viewport === viewport)) return;
      let current = previous?.current ?? 0;
      let jumped = previous?.jumped ?? false;
      if (previous) {
        const top = liveScrollOffset(
          previous.top,
          scroller.scrollTop,
          scroller.scrollHeight - scroller.clientHeight,
        );
        if (top !== previous.top) {
          current = officeBlockWindow(previous.layout, top, previous.viewport).current;
          jumped = false;
        }
        const next = officeScrollAnchor(
          previous.layout,
          layout,
          current,
          top,
          previous.viewport,
          jumped,
        );
        if (Math.abs(next - scroller.scrollTop) > 0.5) scroller.scrollTop = next;
      }
      position.current = { layout, viewport, top: scroller.scrollTop, current, jumped };
      sync(current, jumped);
    };
    const observer = new ResizeObserver(reflow);
    observer.observe(scroller);
    if (header) observer.observe(header);
    reflow();
    return () => observer.disconnect();
  }, [layout, scroller, stickyHeader, sync]);

  useLayoutEffect(() => {
    if (!scroller) return;
    const onScroll = () => {
      // 横向查列以及 scrollTop 写入后到达的事件不应覆盖显式跳转的短页。
      if (scroller.scrollTop !== position.current?.top) sync();
    };
    scroller.addEventListener("scroll", onScroll);
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [scroller, sync]);

  const goToBlock = useCallback(
    (index: number) => {
      const block = position.current?.layout.blocks[index];
      if (!block || !scroller) return;
      scroller.scrollTop = block.top;
      sync(index, true);
    },
    [scroller, sync],
  );
  return { range, goToBlock };
}
