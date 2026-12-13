import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  dropTargetIndex,
  insertionIndexAt,
  type ListDropTarget,
  listDragScrollDelta,
  type RowBand,
} from "../../utils/listReorder";

/** 长按判定时长：按住列表行不动到这个时长才进入拖动（短于此的按压仍是普通点击）。 */
const LONG_PRESS_MS = 320;
/** 长按判定前的位移容差：超过它就当成普通点击/划选，不再进入拖动。 */
const MOVE_SLOP_PX = 5;
/** 拖动松手后的这一次 click 要吞掉，避免把长按拖动读成「点击打开/展开」（click 紧跟 pointerup，窗口给足即可）。 */
const CLICK_SUPPRESS_MS = 200;
/** 贴边自动滚动：感应带宽度与每帧最大步长。 */
const AUTO_SCROLL_EDGE_PX = 28;
const AUTO_SCROLL_STEP_PX = 12;

/** 拖拽层渲染所需的状态（每帧只在视觉值变化时才更新，避免拖动期间白白重渲染）。 */
export interface ListDragView {
  id: string;
  label: string;
  /** 指针相对按下点的纵向位移：跟手浮层按它平移。 */
  dy: number;
  /** 按下时行的视口矩形（浮层的位置与宽度起点）。 */
  rect: { left: number; top: number; width: number; height: number };
  /** 落点线相对列表顶部的 Y；null = 落回原位，不画线。 */
  lineY: number | null;
  target?: ListDropTarget | null;
}

interface PressSession {
  pointerId: number;
  startX: number;
  startY: number;
  id: string;
  label: string;
  /** 按下时在可拖行列表里的下标。 */
  index: number;
  item: HTMLElement;
  timer: number;
}

interface DragSession extends Omit<PressSession, "timer"> {
  clientX: number;
  clientY: number;
  scroller: HTMLElement;
  /** 视口内的插入位（0..N），拖出列表时没有落点。 */
  insert: number | null;
  rect: ListDragView["rect"];
  dy: number;
  lineY: number | null;
  target: ListDropTarget | null;
}

export interface ListReorderHandlers {
  onPointerDown: (event: ReactPointerEvent<HTMLUListElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLUListElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLUListElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLUListElement>) => void;
  onLostPointerCapture: () => void;
  onPointerLeave: () => void;
}

/**
 * 列表的长按拖拽排序（侧栏项目 docs/design/108；项目内会话 docs/design/109）：
 * - 按住行 320ms 进入拖动（浮层跟手、其它行不动），落点用一条强调色横线表示；
 * - 进入拖动后松手不再算点击：浮层已经「拎起来」，顺带打开/展开会与拖动态自相矛盾；
 * - 未到 320ms 就松手、或长按前就移出容差的，仍然是普通点击；
 * - 指针贴侧栏上下缘时按帧自动滚动，落点跟着重算。
 *
 * 事件挂在列表 `<ul>` 上做委托：`handleSelector` 之外的目标（行内 ⋯ / 新建等按钮）
 * 天然不触发长按；只在进入拖动后才对列表设指针捕获——普通点击的焦点与 click 目标都不受影响。
 *
 * 契约：可拖行由 `itemSelector` 选出（不匹配的行既不参与长按也不参与落点，比如置顶会话），
 * 行上必须带 `data-reorder-id` / `data-reorder-label`；行的分组边界取最近的 `<li>`
 * （项目行 = 行 + 展开的子列表，落点线画在组边界上；会话行 = 行自身）。
 */
export function useLongPressReorder({
  containerRef,
  enabled,
  itemSelector,
  handleSelector,
  onReorder,
  measureDropTarget,
  onDrop,
}: {
  containerRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  itemSelector: string;
  handleSelector: string;
  onReorder?: (id: string, toIndex: number) => void;
  /** 跨列表移动时自行量取落点；仍由本 hook 负责长按、捕获、滚动与取消。 */
  measureDropTarget?: (context: {
    id: string;
    container: HTMLElement;
    clientX: number;
    clientY: number;
  }) => ListDropTarget | null;
  onDrop?: (id: string, target: ListDropTarget) => void;
}): {
  drag: ListDragView | null;
  handlers: ListReorderHandlers;
  /** 拖完松手时调用：吞掉紧随其后的 click 并返回 true。 */
  consumeDragClick: () => boolean;
} {
  const [drag, setDrag] = useState<ListDragView | null>(null);
  const pressRef = useRef<PressSession | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const suppressUntilRef = useRef(0);
  const cancelledPointerRef = useRef<number | null>(null);
  const rafRef = useRef(0);

  /** 可拖行（按 DOM 顺序）：既不参与长按的行不会出现在这里，插入位也只数它们。 */
  function draggableItems(): HTMLElement[] {
    const container = containerRef.current;
    return container ? [...container.querySelectorAll<HTMLElement>(itemSelector)] : [];
  }

  function scrollDelta(session: DragSession): number | null {
    return listDragScrollDelta(
      session.scroller.getBoundingClientRect(),
      session.clientX,
      session.clientY,
      AUTO_SCROLL_EDGE_PX,
      AUTO_SCROLL_STEP_PX,
    );
  }

  /** 按当前指针位置重算插入位与落点线；线的落点画在组边界上。 */
  function measure(session: DragSession, inside = scrollDelta(session) !== null): void {
    const container = containerRef.current;
    if (!container) return;
    let insert: number | null = null;
    let lineY: number | null = null;
    let target: ListDropTarget | null = null;
    if (inside && measureDropTarget) {
      target = measureDropTarget({
        id: session.id,
        container,
        clientX: session.clientX,
        clientY: session.clientY,
      });
      lineY = target?.lineY ?? null;
    } else if (inside) {
      const items = draggableItems();
      const bands: RowBand[] = items.map((item) => {
        const { top, height } = item.getBoundingClientRect();
        return { top, height };
      });
      insert = insertionIndexAt(bands, session.clientY);
      if (dropTargetIndex(insert, session.index) !== session.index) {
        const containerRect = container.getBoundingClientRect();
        const groups = items.map((item) => item.closest<HTMLElement>("li") ?? item);
        const boundary =
          insert >= groups.length
            ? (groups[groups.length - 1]?.getBoundingClientRect().bottom ?? containerRect.top)
            : (groups[insert]?.getBoundingClientRect().top ?? containerRect.top);
        // -1 让 2px 的线落在组间 2px 空隙的正中；贴顶时不下探出列表。
        lineY = Math.max(0, boundary - containerRect.top - 1);
      }
    }
    const dy = session.clientY - session.startY;
    const changed =
      session.dy !== dy ||
      session.lineY !== lineY ||
      session.target?.scope !== target?.scope ||
      session.target?.index !== target?.index ||
      session.target?.highlightId !== target?.highlightId;
    session.insert = insert;
    session.target = target;
    session.dy = dy;
    session.lineY = lineY;
    if (!changed) return;
    setDrag({ id: session.id, label: session.label, dy, rect: session.rect, lineY, target });
  }

  /** 贴边自动滚动：拖动期间按帧推进，滚动后落点跟着重算（指针不动、列表在动）。 */
  function autoScroll(): void {
    const session = dragRef.current;
    if (!session) return;
    if (!session.item.isConnected || !containerRef.current?.isConnected) {
      finishDrag();
      return;
    }
    rafRef.current = window.requestAnimationFrame(autoScroll);
    const delta = scrollDelta(session);
    if (delta === null) {
      if (session.insert !== null || session.target !== null) measure(session, false);
      return;
    }
    const { scroller } = session;
    const before = scroller.scrollTop;
    if (delta) scroller.scrollTop += delta;
    if (session.insert === null || scroller.scrollTop !== before) measure(session, true);
  }

  function finishDrag(): void {
    const session = dragRef.current;
    dragRef.current = null;
    if (session && containerRef.current?.hasPointerCapture(session.pointerId)) {
      containerRef.current.releasePointerCapture(session.pointerId);
    }
    setDrag(null);
    if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
  }

  function cancelPress(): void {
    const session = pressRef.current;
    if (!session) return;
    window.clearTimeout(session.timer);
    pressRef.current = null;
  }

  /** 长按成立：量行矩形、接管指针、亮出跟手浮层。 */
  function arm(session: PressSession): void {
    pressRef.current = null;
    const container = containerRef.current;
    const scroller = container?.closest<HTMLElement>("[data-side-nav-scroll]");
    if (!container || !scroller || !session.item.isConnected) return;
    const rect = session.item.getBoundingClientRect();
    const dragSession: DragSession = {
      pointerId: session.pointerId,
      startX: session.startX,
      startY: session.startY,
      clientX: session.startX,
      clientY: session.startY,
      id: session.id,
      label: session.label,
      index: session.index,
      item: session.item,
      scroller,
      insert: session.index,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      dy: 0,
      lineY: null,
      target: null,
    };
    try {
      container.setPointerCapture(session.pointerId);
    } catch {
      // 指针已经抬起（少数输入设备不发 pointerup）：按放弃处理，不留拖动态
      return;
    }
    dragRef.current = dragSession;
    setDrag({
      id: dragSession.id,
      label: dragSession.label,
      dy: 0,
      rect: dragSession.rect,
      lineY: null,
    });
    rafRef.current = window.requestAnimationFrame(autoScroll);
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLUListElement>): void => {
    if (!enabled || pressRef.current || dragRef.current) return;
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    // 失焦后可能收不到上次抬起；新的按下已是下一次手势。
    if (cancelledPointerRef.current !== null) {
      cancelledPointerRef.current = null;
      suppressUntilRef.current = 0;
    }
    const target = event.target;
    const handle = target instanceof Element ? target.closest(handleSelector) : null;
    const item = handle?.closest<HTMLElement>(itemSelector);
    const container = containerRef.current;
    if (!item || !container) return;
    const index = draggableItems().indexOf(item);
    const id = item.dataset.reorderId;
    const label = item.dataset.reorderLabel;
    if (index < 0 || !id || !label) return;
    const session: PressSession = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      id,
      label,
      index,
      item,
      timer: 0,
    };
    session.timer = window.setTimeout(() => arm(session), LONG_PRESS_MS);
    pressRef.current = session;
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLUListElement>): void => {
    const session = dragRef.current;
    if (session) {
      if (event.pointerId !== session.pointerId) return;
      session.clientX = event.clientX;
      session.clientY = event.clientY;
      measure(session);
      return;
    }
    const press = pressRef.current;
    if (!press || event.pointerId !== press.pointerId) return;
    if (
      Math.abs(event.clientX - press.startX) > MOVE_SLOP_PX ||
      Math.abs(event.clientY - press.startY) > MOVE_SLOP_PX
    ) {
      cancelPress();
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLUListElement>): void => {
    const press = pressRef.current;
    if (press && event.pointerId === press.pointerId) {
      // 没到长按时长就松手：这是普通点击，交给 click 处理
      cancelPress();
      return;
    }
    const session = dragRef.current;
    if (!session || event.pointerId !== session.pointerId) return;
    session.clientX = event.clientX;
    session.clientY = event.clientY;
    measure(session);
    const target =
      session.insert === null ? session.index : dropTargetIndex(session.insert, session.index);
    const placement = session.target;
    finishDrag();
    // 进入过拖动态就算一次拖动：松手后紧跟的 click 不能当成点击
    suppressUntilRef.current = performance.now() + CLICK_SUPPRESS_MS;
    if (measureDropTarget) {
      if (placement) onDrop?.(session.id, placement);
    } else if (target !== session.index) onReorder?.(session.id, target);
  };

  const onPointerCancel = (event: ReactPointerEvent<HTMLUListElement>): void => {
    if (pressRef.current?.pointerId === event.pointerId) {
      cancelPress();
      return;
    }
    if (dragRef.current?.pointerId === event.pointerId) finishDrag();
  };

  const onLostPointerCapture = (): void => {
    // 正常松手的顺序是 pointerup → finishDrag → 这里已成空；捕获被意外剥夺时按放弃处理
    if (dragRef.current) finishDrag();
  };

  const onPointerLeave = (): void => {
    if (!dragRef.current) cancelPress();
  };

  const consumeDragClick = useCallback((): boolean => {
    if (performance.now() >= suppressUntilRef.current) return false;
    suppressUntilRef.current = 0;
    return true;
  }, []);

  useEffect(() => {
    const cancel = (): void => {
      cancelPress();
      if (dragRef.current) {
        cancelledPointerRef.current = dragRef.current.pointerId;
        // Escape 可在松手很久之前发生，必须等该手势真正抬起后再启动点击抑制窗口。
        suppressUntilRef.current = Number.POSITIVE_INFINITY;
        finishDrag();
      }
    };
    const releaseCancelled = (event: PointerEvent): void => {
      if (cancelledPointerRef.current !== event.pointerId) return;
      cancelledPointerRef.current = null;
      suppressUntilRef.current = performance.now() + CLICK_SUPPRESS_MS;
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.isComposing) return;
      if (dragRef.current) event.preventDefault();
      cancel();
    };
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerup", releaseCancelled);
    window.addEventListener("pointercancel", releaseCancelled);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerup", releaseCancelled);
      window.removeEventListener("pointercancel", releaseCancelled);
    };
  });

  // 列表卸载（侧栏折叠 / 切项目）时不能留下定时器与滚动帧
  useEffect(
    () => () => {
      if (pressRef.current) window.clearTimeout(pressRef.current.timer);
      pressRef.current = null;
      dragRef.current = null;
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    },
    [],
  );

  return {
    drag,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onLostPointerCapture,
      onPointerLeave,
    },
    consumeDragClick,
  };
}
