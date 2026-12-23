import { type PointerEvent as ReactPointerEvent, useCallback, useRef, useState } from "react";
import { useT } from "../../../../hooks/useT";
import type { RegionCaptureSession } from "../../../../stores/browserStore";
import { useBrowserStore } from "../../../../stores/browserStore";
import styles from "./RegionCaptureOverlay.module.css";

interface Point {
  x: number;
  y: number;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function normalizeRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

/**
 * 区域截图选区层：与底图共用冻结帧的边界，拖拽框选后裁剪入托盘。
 * 页面原生视图此时已被抑制，这里才能接收到鼠标事件。
 */
export function RegionCaptureOverlay({ session }: { session: RegionCaptureSession }) {
  const t = useT();
  const store = useBrowserStore();
  const rootRef = useRef<HTMLDivElement>(null);
  const [start, setStart] = useState<Point | null>(null);
  const [current, setCurrent] = useState<Point | null>(null);
  const dragging = start !== null && current !== null;
  const rect = dragging ? normalizeRect(start, current) : null;

  // 选区和裁剪统一用网页 CSS px。手机预览会等比缩小，渲染时再按百分比映回冻结帧。
  const toLocal = useCallback(
    (event: ReactPointerEvent): Point | null => {
      const box = rootRef.current?.getBoundingClientRect();
      if (!box?.width || !box.height) return null;
      return {
        x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * session.width,
        y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)) * session.height,
      };
    },
    [session.width, session.height],
  );

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toLocal(event);
    if (!point) return;
    setStart(point);
    setCurrent(point);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!start) return;
    const point = toLocal(event);
    if (point) setCurrent(point);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!start) return;
    const point = toLocal(event) ?? current;
    setStart(null);
    setCurrent(null);
    if (!point) return;
    const next = normalizeRect(start, point);
    if (next.width < 2 || next.height < 2) return;
    void store.confirmRegionCapture(next);
  };

  return (
    <div
      ref={rootRef}
      className={styles.overlay}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        setStart(null);
        setCurrent(null);
      }}
    >
      <div className={styles.hint}>{t("browser.region.hint")}</div>
      {rect && rect.width > 0 && rect.height > 0 && (
        <div
          className={styles.selection}
          style={{
            left: `${(rect.x / session.width) * 100}%`,
            top: `${(rect.y / session.height) * 100}%`,
            width: `${(rect.width / session.width) * 100}%`,
            height: `${(rect.height / session.height) * 100}%`,
          }}
        >
          <span className={styles.selectionSize}>
            {Math.round(rect.width)}×{Math.round(rect.height)}
          </span>
        </div>
      )}
    </div>
  );
}
