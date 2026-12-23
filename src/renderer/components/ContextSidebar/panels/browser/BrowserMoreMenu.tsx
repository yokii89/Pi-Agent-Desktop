import {
  ArrowsClockwise,
  Cookie,
  DotsThree,
  Files,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Toolbox,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useGlideOverlay } from "../../../../hooks/useGlideOverlay";
import { useGlidePill } from "../../../../hooks/useGlidePill";
import { useT } from "../../../../hooks/useT";
import { browserService } from "../../../../services/browserService";
import { useBrowserStore, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from "../../../../stores/browserStore";
import { prepareOverlayFreeze, releaseOverlayFreeze } from "../../../../utils/overlayFreeze";
import glideStyles from "../../../ui/GlideList.module.css";
import { IconButton } from "../../../ui/IconButton";
import styles from "./BrowserMoreMenu.module.css";
import { BrowserViewportControls } from "./BrowserViewportControls";

/** 面板与触发按钮的垂直间隔。 */
const GAP = 6;
/** 贴视口边缘的安全距离。 */
const VIEWPORT_MARGIN = 8;
/** 菜单自身的抑制来源。 */
const SUPPRESS_REASON = "moreMenu";

/**
 * 「更多」菜单：触发按钮 + 真正的浮层（portal + fixed）。
 *
 * WebContentsView 是原生合成层，会盖住渲染层浮层，打开时需藏掉页面视图。
 * 防闪：先截冻结帧并画在宿主区，再 suppress（见 prepareOverlayFreeze）。
 *
 * 三态 `phase` 而不是布尔 `open`：收起要演完 120ms 动画再卸载，而**抑制释放必须等面板真的没了**
 * ——视图先挂回来会把淡出中的面板直接盖掉。所以释放挂在 `phase → closed` 边沿上，
 * 而不是"用户点了关闭"那一刻（docs/design/43 的时序契约因此保持不变，只是多撑 120ms 冻结帧）。
 */
export function BrowserMoreMenu() {
  const t = useT();
  const { setOverlayFreeze } = useBrowserStore();
  const [phase, setPhase] = useState<"closed" | "open" | "closing">("closed");
  const openingRef = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const open = phase === "open";

  const mounted = phase !== "closed";
  // 退场结束或切走侧栏导致整个菜单卸载时，才能让原生视图重新盖上来。
  useEffect(() => {
    if (!mounted) return;
    return () => {
      void releaseOverlayFreeze(SUPPRESS_REASON, setOverlayFreeze);
    };
  }, [mounted, setOverlayFreeze]);

  const openMenu = async (): Promise<void> => {
    if (mounted || openingRef.current) return;
    openingRef.current = true;
    try {
      await prepareOverlayFreeze(SUPPRESS_REASON, setOverlayFreeze);
    } catch {
      await browserService.setOverlaySuppressed(true, SUPPRESS_REASON);
    } finally {
      openingRef.current = false;
    }
    // 截帧期间侧栏也可能被快捷键关闭，此时没有 mounted 阶段可执行清理。
    if (!triggerRef.current) {
      void releaseOverlayFreeze(SUPPRESS_REASON, setOverlayFreeze);
      return;
    }
    setPhase("open");
  };

  const beginClose = useCallback((): void => {
    if (phase === "closed") return;
    if (phase === "closing") {
      setPhase("closed");
      return;
    }
    setPhase("closing");
  }, [phase]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      // 手机列表由 Select 单独 portal 到 body，按下选项不能先卸载外层菜单。
      if (target instanceof Element && target.closest(`.${styles.phonePanel}`)) return;
      beginClose();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      beginClose();
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, beginClose]);

  return (
    <>
      <IconButton
        ref={triggerRef}
        title={t("browser.moreTrigger")}
        active={open}
        aria-expanded={mounted}
        aria-haspopup="menu"
        onClick={() => {
          if (mounted) beginClose();
          else void openMenu();
        }}
      >
        <DotsThree size={16} weight="regular" />
      </IconButton>
      {mounted &&
        createPortal(
          <MoreMenuPanel
            panelRef={panelRef}
            anchor={triggerRef.current}
            closing={phase === "closing"}
            onClosedNow={() => setPhase("closed")}
            onClose={() => {
              // 选项在独立 portal 中；在它卸载前交还焦点，不打断点击菜单外部的焦点转移。
              triggerRef.current?.focus({ preventScroll: true });
              beginClose();
            }}
          />,
          document.body,
        )}
    </>
  );
}

/** 菜单面板：贴「…」下方、右对齐；放不下则翻到上方。进出场都走浮层定帧补间（docs/design/51）。 */
function MoreMenuPanel({
  panelRef,
  anchor,
  closing,
  onClosedNow,
  onClose,
}: {
  panelRef: React.RefObject<HTMLDivElement | null>;
  anchor: HTMLElement | null;
  /** 父级请求收起：面板自己演完出场动画再通知卸载。 */
  closing: boolean;
  onClosedNow: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const overlay = useGlideOverlay(panelRef);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    // 用布局盒尺寸而非 getBoundingClientRect：入场补间期间盒子带着 scale，会量小一档
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;

    let top = rect.bottom + GAP;
    let vOrigin = "top";
    if (top + height > viewportH - VIEWPORT_MARGIN) {
      const above = rect.top - GAP - height;
      if (above >= VIEWPORT_MARGIN) {
        top = above;
        vOrigin = "bottom";
      } else top = Math.max(VIEWPORT_MARGIN, viewportH - height - VIEWPORT_MARGIN);
    }
    let left = rect.right - width;
    if (left < VIEWPORT_MARGIN) left = VIEWPORT_MARGIN;
    if (left + width > viewportW - VIEWPORT_MARGIN) {
      left = Math.max(VIEWPORT_MARGIN, viewportW - width - VIEWPORT_MARGIN);
    }

    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
    // 面板右缘对齐触发按钮：缩放要从贴着按钮的那一角长出
    panel.style.transformOrigin = `${vOrigin} right`;

    overlay.prime();
    overlay.enter();
    panel.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [anchor, overlay, panelRef]);

  // 出场只演一次：动画期间父级可能因 store 更新重渲染，重演会把淡到一半的面板拉回去
  const exiting = useRef(false);
  useEffect(() => {
    if (!closing || exiting.current) return;
    exiting.current = true;
    overlay.exit(onClosedNow);
  }, [closing, overlay, onClosedNow]);

  return (
    <div
      ref={panelRef}
      className={styles.panel}
      data-overlay-panel=""
      role="menu"
      aria-label={t("browser.more")}
    >
      <MenuBody onClose={onClose} />
    </div>
  );
}

/** 菜单内容：强制刷新 / DevTools / 缩放 / 视口 / 清理。 */
function MenuBody({ onClose }: { onClose: () => void }) {
  const t = useT();
  const store = useBrowserStore();
  const zoomPercent = Math.round(store.zoomFactor * 100);
  const listRef = useRef<HTMLDivElement>(null);
  /** 可点行的动作，下标与 data-glide-index 对齐（缩放/视口是控件行，不占行序）。 */
  const picks = useRef<(() => void)[]>([]);
  const pill = useGlidePill(listRef, { onPick: (index) => picks.current[index]?.() });
  picks.current = [
    () => {
      void store.forceReload();
      onClose();
    },
    () => {
      void store.openDevTools();
      onClose();
    },
    () => {
      void store.clearCookies();
      onClose();
    },
    () => {
      void store.clearCache();
      onClose();
    },
  ];

  return (
    <div ref={listRef} className={styles.menu} {...pill.listProps}>
      <span ref={pill.pillRef} className={glideStyles.pill} aria-hidden="true" />
      <button
        type="button"
        role="menuitem"
        className={styles.action}
        data-glide-index={0}
        onClick={(event) => {
          if (pill.consumeClick(event.detail)) return;
          void store.forceReload();
          onClose();
        }}
      >
        <span className={styles.actionIcon}>
          <ArrowsClockwise size={16} weight="regular" />
        </span>
        <span>{t("browser.forceReload")}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className={styles.action}
        data-glide-index={1}
        onClick={(event) => {
          if (pill.consumeClick(event.detail)) return;
          void store.openDevTools();
          onClose();
        }}
      >
        <span className={styles.actionIcon}>
          <Toolbox size={16} weight="regular" />
        </span>
        <span>DevTools</span>
      </button>

      <div className={styles.zoomRow}>
        <span className={styles.zoomLabel}>{t("browser.zoom")}</span>
        {store.viewport.height !== null ? (
          <span className={styles.zoomValue}>{t("browser.viewport.fit")}</span>
        ) : (
          <>
            <button
              type="button"
              className={styles.zoomButton}
              title={t("browser.zoom.out")}
              aria-label={t("browser.zoom.out")}
              disabled={store.zoomFactor <= ZOOM_MIN + 1e-6}
              onClick={() => store.stepZoom(-ZOOM_STEP)}
            >
              <MagnifyingGlassMinus size={16} weight="regular" />
            </button>
            <span className={styles.zoomValue}>{zoomPercent}%</span>
            <button
              type="button"
              className={styles.zoomButton}
              title={t("browser.zoom.in")}
              aria-label={t("browser.zoom.in")}
              disabled={store.zoomFactor >= ZOOM_MAX - 1e-6}
              onClick={() => store.stepZoom(ZOOM_STEP)}
            >
              <MagnifyingGlassPlus size={16} weight="regular" />
            </button>
          </>
        )}
      </div>

      <BrowserViewportControls onClose={onClose} />

      <hr className={styles.divider} />

      <button
        type="button"
        role="menuitem"
        className={[styles.action, styles.actionDanger].join(" ")}
        data-glide-index={2}
        onClick={(event) => {
          if (pill.consumeClick(event.detail)) return;
          void store.clearCookies();
          onClose();
        }}
      >
        <span className={styles.actionIcon}>
          <Cookie size={16} weight="regular" />
        </span>
        <span>{t("browser.clearCookies")}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className={[styles.action, styles.actionDanger].join(" ")}
        data-glide-index={3}
        onClick={(event) => {
          if (pill.consumeClick(event.detail)) return;
          void store.clearCache();
          onClose();
        }}
      >
        <span className={styles.actionIcon}>
          <Files size={16} weight="regular" />
        </span>
        <span>{t("browser.clearCache")}</span>
      </button>
    </div>
  );
}
