import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useT } from "../../hooks/useT";
import { useUiStore } from "../../stores/uiStore";
import { type GlideCancel, glide, mix } from "../../utils/glideMotion";
import { NAV_MOTION } from "../../utils/motionTokens";
import styles from "./TerminalPanel.module.css";
import { TerminalWorkspace } from "./TerminalWorkspace";

const MIN_HEIGHT = 160;
const MAX_HEIGHT_RATIO = 0.7;

interface TerminalPanelProps {
  /** true 时收起面板：补间到 0 后 display:none，pty 进程与 xterm 缓冲保持存活。 */
  hidden: boolean;
}

interface ResizeSession {
  startY: number;
  startHeight: number;
  maxHeight: number;
  /** 是否已真正拖动过：按下未动是「点击」，收尾不得提交任何高度。 */
  moved: boolean;
}

/** 底部终端外壳仅负责高度拖拽与收展；进程、页签及终端内容由共享工作区管理。 */
export function TerminalPanel({ hidden }: TerminalPanelProps) {
  const t = useT();
  const { terminalPanelHeight, dispatch } = useUiStore();
  const rootRef = useRef<HTMLElement>(null);
  const resizeRef = useRef<ResizeSession | null>(null);
  // 拖拽中的高度走本地 state，pointerup 时一次性提交 store，避免拖拽帧反复重渲染全局
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  // 收展补间期间接管高度；null 时交回「拖拽 → store」的常规链路。
  // 首挂即展开（宿主首次显示时才挂载本面板），从 0 起跳。
  const [animHeight, setAnimHeight] = useState<number | null>(hidden ? null : 0);
  // 收起补间落定后才 display:none；补间期间必须保持渲染，否则无从播放
  const [displayNone, setDisplayNone] = useState(hidden);
  const cancelRef = useRef<GlideCancel | null>(null);
  const firstRun = useRef(true);
  const lastHidden = useRef(hidden);
  /**
   * 取消进行中的收展补间，并摘掉补间留下的内联 overflow。
   * 所有取消路径都必须走这里：收展切换（下面的 layoutEffect）与拖高度把手
   * （onResizeMove）都能打断补间，只 cancel 不摘内联的话 `overflow: hidden`
   * 会永久留在 DOM 上——补间的中间产物落定后要清干净（docs/design/53）。
   */
  const cancelCollapseTween = useCallback((): void => {
    cancelRef.current?.();
    cancelRef.current = null;
    rootRef.current?.style.removeProperty("overflow");
  }, []);

  // 收起/展开补间（docs/design/53）：走浮层同一条定帧时间轴，曲线用下拉曲线
  //（glide() 默认缓动 = GLIDE_MOTION.easeOut），时长沿用面板折叠档（NAV_MOTION）。
  // 补间期间 inline overflow:hidden 裁掉被压出面板的工具条，落定后摘除不留残留。
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const playTween = (direction: "enter" | "exit"): void => {
      const from = root.offsetHeight;
      const to = direction === "enter" ? terminalPanelHeight : 0;
      if (direction === "enter") setDisplayNone(false);
      setAnimHeight(from);
      if (from === to) {
        // 当前值已达目标（如刚挂载即收起）：直接落终态，不空转时间轴
        setAnimHeight(null);
        if (direction === "exit") setDisplayNone(true);
        return;
      }
      root.style.overflow = "hidden";
      cancelRef.current = glide({
        duration: direction === "enter" ? NAV_MOTION.collapseEnter : NAV_MOTION.collapseExit,
        onUpdate: (progress) => {
          setAnimHeight(Math.round(mix(from, to, progress)));
        },
        onComplete: () => {
          cancelRef.current = null;
          setAnimHeight(null);
          root.style.removeProperty("overflow");
          if (direction === "exit") setDisplayNone(true);
        },
      });
    };

    if (firstRun.current) {
      firstRun.current = false;
      lastHidden.current = hidden;
      // 宿主在首次显示时才挂载本面板：首挂即展开，从 0 演到目标高
      if (!hidden) playTween("enter");
      return;
    }
    if (lastHidden.current === hidden) return;
    lastHidden.current = hidden;
    cancelCollapseTween();
    playTween(hidden ? "exit" : "enter");
  }, [hidden, terminalPanelHeight, cancelCollapseTween]);

  const onResizeStart = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const root = rootRef.current;
    // 父元素即中央工作区 <main>，上限按其实时高度计算
    const workspace = root?.parentElement;
    if (event.button !== 0 || !root || !workspace) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeRef.current = {
      startY: event.clientY,
      startHeight: root.getBoundingClientRect().height,
      maxHeight: Math.max(MIN_HEIGHT, Math.floor(workspace.clientHeight * MAX_HEIGHT_RATIO)),
      moved: false,
    };
  };

  const onResizeMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const session = resizeRef.current;
    if (!session) return;
    if (!session.moved) {
      // 真正开始拖拽才接管：停掉进行中的收展补间（连同它留下的内联 overflow），
      // 从当前视觉值重新起算，补间可能已在按下后推进，沿用按下时的起点会跳一帧
      session.moved = true;
      cancelCollapseTween();
      session.startY = event.clientY;
      session.startHeight = rootRef.current?.offsetHeight ?? session.startHeight;
      document.body.style.cursor = "row-resize";
      document.body.style.userSelect = "none";
    }
    const next = session.startHeight + (session.startY - event.clientY);
    setDragHeight(clampHeight(next, session.maxHeight));
  };
  const onResizeEnd = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const session = resizeRef.current;
    if (!session) return;
    resizeRef.current = null;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    // 点击把手是空操作：不把补间进行中的高度误提交进 store（与侧栏把手同一约定）
    if (!session.moved) return;
    const next = session.startHeight + (session.startY - event.clientY);
    setDragHeight(null);
    // 拖拽真正接管过才清补间余值，交回常规高度链路
    setAnimHeight(null);
    dispatch({ type: "setTerminalPanelHeight", height: clampHeight(next, session.maxHeight) });
  };

  useEffect(
    () => () => {
      cancelCollapseTween();
      if (resizeRef.current?.moved) {
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }
    },
    [cancelCollapseTween],
  );

  const height = dragHeight ?? animHeight ?? terminalPanelHeight;

  return (
    <section
      ref={rootRef}
      className={[styles.panel, displayNone ? styles.panelHidden : ""].join(" ")}
      style={{ height }}
      aria-label={t("terminal.ariaPanel")}
    >
      <div
        className={[
          styles.resizeHandle,
          dragHeight !== null ? styles.resizeHandleDragging : "",
        ].join(" ")}
        title={t("terminal.resizeHandle")}
        onPointerDown={onResizeStart}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeEnd}
        onPointerCancel={onResizeEnd}
      />
      <TerminalWorkspace
        surface="bottom"
        visible={!hidden}
        onHide={() => dispatch({ type: "toggleTerminalPanel" })}
      />
    </section>
  );
}

function clampHeight(value: number, maxHeight: number): number {
  return Math.min(maxHeight, Math.max(MIN_HEIGHT, Math.round(value)));
}
