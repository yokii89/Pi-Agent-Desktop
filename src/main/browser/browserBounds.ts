import { type BrowserViewport, fitPhoneViewport } from "../../shared/browserViewport";
import type { BrowserBoundsRequest } from "../../shared/ipc";

export interface BrowserViewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 主窗口缩放会改变渲染层 CSS px；WebContentsView 的 bounds 仍使用 DIP。 */
export function rendererBoundsToDip(
  bounds: Pick<BrowserBoundsRequest, "x" | "y" | "width" | "height">,
  uiZoomFactor: number,
): BrowserViewBounds {
  const scale = Number.isFinite(uiZoomFactor) && uiZoomFactor > 0 ? uiZoomFactor : 1;
  return {
    x: Math.round(bounds.x * scale),
    y: Math.round(bounds.y * scale),
    width: Math.max(1, Math.round(bounds.width * scale)),
    height: Math.max(1, Math.round(bounds.height * scale)),
  };
}

/** 宽度模式仍左对齐并受面板限制；手机模式居中，缩放的是合成画面而非网页布局。 */
export function browserViewLayout(
  host: BrowserBoundsRequest,
  uiZoomFactor: number,
  viewport: BrowserViewport,
) {
  if (viewport.height === null) {
    const bounds = rendererBoundsToDip(host, uiZoomFactor);
    if (viewport.width !== null) bounds.width = Math.min(viewport.width, bounds.width);
    return { bounds, phone: null };
  }
  const fit = fitPhoneViewport(host, viewport);
  const bounds = rendererBoundsToDip(
    {
      x: host.x + (host.width - fit.width) / 2,
      y: host.y + (host.height - fit.height) / 2,
      width: fit.width,
      height: fit.height,
    },
    uiZoomFactor,
  );
  // 原生视图按整数 DIP 对齐，取舍入后能完整容纳页面的比例。
  const scale = Math.min(bounds.width / viewport.width, bounds.height / viewport.height);
  return { bounds, phone: { size: { width: viewport.width, height: viewport.height }, scale } };
}
