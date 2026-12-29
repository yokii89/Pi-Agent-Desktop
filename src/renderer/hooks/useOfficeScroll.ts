import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { type OfficeLayout, officeBlockWindow, officeScrollAnchor } from "../utils/officeLayout";

const INITIAL = { first: 0, last: 0, current: 0 };

/** 首块量好前不猜测文档长度。滚动只更新可见窗口，不重启窗口内已有的渲染任务。 */
export function useOfficeScroll(scroller: HTMLElement | null, layout: OfficeLayout | null) {
  const [range, setRange] = useState(INITIAL);
  const position = useRef<{ layout: OfficeLayout; top: number; current: number } | null>(null);

  const sync = useCallback(
    (target?: number) => {
      const state = position.current;
      if (!state || !scroller?.clientHeight) return;
      const top = scroller.scrollTop;
      const next = officeBlockWindow(state.layout, top, scroller.clientHeight, target);
      state.top = top;
      state.current = next.current;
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
    const previous = position.current;
    let current = previous?.current ?? 0;
    if (previous && scroller.clientHeight) {
      // 邻页补测可能早于浏览器派发 scroll。除非新布局已把旧位置夹回末尾，
      // 必须以此刻的真实偏移为锚，不能把尚未收到事件的滚轮或查找滚动撤销。
      const clamped = previous.top > scroller.scrollHeight - scroller.clientHeight + 1;
      const top = clamped ? previous.top : scroller.scrollTop;
      if (top !== previous.top) {
        current = officeBlockWindow(previous.layout, top, scroller.clientHeight).current;
      }
      const next = officeScrollAnchor(previous.layout, layout, current, top, scroller.clientHeight);
      if (Math.abs(next - scroller.scrollTop) > 0.5) scroller.scrollTop = next;
    }
    position.current = { layout, top: scroller.scrollTop, current };
    sync(current);
  }, [layout, scroller, sync]);

  useLayoutEffect(() => {
    if (!scroller) return;
    const onScroll = () => {
      // 横向查列以及 scrollTop 写入后到达的事件不应覆盖显式跳转的短页。
      if (scroller.scrollTop !== position.current?.top) sync();
    };
    const observer = new ResizeObserver(() => sync(position.current?.current));
    observer.observe(scroller);
    scroller.addEventListener("scroll", onScroll);
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", onScroll);
    };
  }, [scroller, sync]);

  const goToBlock = useCallback(
    (index: number) => {
      const block = position.current?.layout.blocks[index];
      if (!block || !scroller) return;
      scroller.scrollTop = block.top;
      sync(index);
    },
    [scroller, sync],
  );
  return { range, goToBlock };
}
