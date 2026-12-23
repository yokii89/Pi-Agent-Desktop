import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  type BrowserViewport,
  fitCapturedPhoneViewport,
} from "../../../../../shared/browserViewport";
import styles from "../BrowserPanel.module.css";

/** 菜单选新机型时，冻结图仍属于打开菜单那一刻的视口，不能跟着新机型变形。 */
export function BrowserFrozenFrame({
  viewport,
  src,
  children,
}: {
  viewport: BrowserViewport;
  src: string;
  children?: ReactNode;
}) {
  const [captured] = useState(viewport);
  const frameRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const frame = frameRef.current;
    const image = imageRef.current;
    const host = frame?.parentElement;
    if (!frame || !image || !host || captured.height === null) return;
    const resize = (): void => {
      // capturePage returns device-pixel dimensions, which can differ slightly from the
      // emulated CSS viewport after DPI scaling and integer DIP bounds rounding. Fit by the
      // logical phone size, then take the exact image aspect ratio to avoid stretching it.
      if (!image.naturalWidth || !image.naturalHeight) return;
      const fit = fitCapturedPhoneViewport(host.getBoundingClientRect(), captured, {
        width: image.naturalWidth,
        height: image.naturalHeight,
      });
      frame.style.width = `${fit.width}px`;
      frame.style.height = `${fit.height}px`;
    };
    resize();
    image.addEventListener("load", resize);
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    return () => {
      image.removeEventListener("load", resize);
      observer.disconnect();
    };
  }, [captured]);

  const widthOnly = captured.width !== null && captured.height === null;
  return (
    <div ref={frameRef} className={styles.frozenFrame} data-width-only={widthOnly || undefined}>
      <img ref={imageRef} className={styles.overlayFreeze} src={src} alt="" draggable={false} />
      {children}
    </div>
  );
}
