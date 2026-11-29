import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useGlideOverlay } from "../../hooks/useGlideOverlay";
import styles from "./ContextMenu.module.css";
import { type MenuItem, MenuList } from "./Menu";

interface ContextMenuProps {
  /** 视口坐标（pointer 事件的 clientX/Y）。 */
  position: { x: number; y: number };
  items: MenuItem[];
  onClose: () => void;
}

/**
 * 光标定位的右键菜单：条目模型与 Menu 一致。
 * 打开时按实际尺寸收拢进视口边缘；点击外部 / Escape / 选中条目后关闭。
 *
 * 收起要先演完动画再通知父级卸载，所以内部记一次 `closing` 防止重复触发；
 * 父级主动卸载（如触发元素消失）则直接消失，没有出场动画——这是本组件的边界。
 *
 * **必须 portal 到 body**：外壳是 `position: fixed`，而左右侧栏 / 顶栏都是玻璃面
 * （`backdrop-filter` 会给 fixed 建包含块，`overflow: hidden` 还会裁掉超出部分）。
 * 挂在侧栏子树里时坐标会被当成「相对侧栏」、菜单被裁在侧栏内部——终端页签（非玻璃）
 * 曾是唯一调用方，所以这个缺陷一直没暴露。Popover / Modal 同理都走 portal。
 */
export function ContextMenu({ position, items, onClose }: ContextMenuProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const overlay = useGlideOverlay(panelRef);

  const beginClose = useCallback((): void => {
    if (closing.current) return;
    closing.current = true;
    overlay.exit(onClose);
  }, [onClose, overlay]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const previousFocus = document.activeElement;
    const firstItem = panel.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)');
    (firstItem ?? panel).focus({ preventScroll: true });
    return () => {
      // 点击别处或打开新对话框时，不把用户的新焦点抢回原处。
      if (
        previousFocus instanceof HTMLElement &&
        previousFocus.isConnected &&
        (panel.contains(document.activeElement) || document.activeElement === document.body)
      ) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  // 绘制前按菜单实际尺寸修正坐标，避免越出视口（useLayoutEffect 同步于首次绘制）
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    // 用布局盒尺寸：缩放中的 getBoundingClientRect 会量小一档
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const x = Math.max(4, Math.min(position.x, window.innerWidth - width - 4));
    const y = Math.max(4, Math.min(position.y, window.innerHeight - height - 4));
    panel.style.left = `${x}px`;
    panel.style.top = `${y}px`;
    // 被视口边缘挤开时，缩放要从不被挤走的那一角长出
    panel.style.transformOrigin = `${y < position.y ? "bottom" : "top"} ${x < position.x ? "right" : "left"}`;

    closing.current = false;
    overlay.prime();
    overlay.enter();
  }, [position, overlay]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) beginClose();
    };
    const onFocusIn = (event: FocusEvent): void => {
      if (event.target instanceof Node && !panelRef.current?.contains(event.target)) beginClose();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.key !== "Escape" ||
        event.isComposing ||
        event.defaultPrevented ||
        !panelRef.current?.contains(document.activeElement)
      ) {
        return;
      }
      // window 捕获先于 Popover 的 document 捕获与浮窗的 React 冒泡；
      // 只由持有焦点的菜单消费，后来打开的 Menu / Modal 仍能独立处理 Esc。
      event.preventDefault();
      event.stopImmediatePropagation();
      beginClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("focusin", onFocusIn);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [beginClose]);

  return createPortal(
    <div
      ref={panelRef}
      className={styles.panel}
      data-overlay-panel=""
      tabIndex={-1}
      style={{ left: position.x, top: position.y }}
    >
      <MenuList items={items} afterSelect={beginClose} />
    </div>,
    document.body,
  );
}
