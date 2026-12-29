import { useEffect, useRef } from "react";
import { previewHighlights, revealFrameRange } from "../utils/previewDocument";
import { collectMatchRanges } from "../utils/previewFind";

/** Highlights belong to the current page's document and are released as soon as that page changes. */
export function useOfficeSearchHighlight(
  root: HTMLElement | (() => HTMLElement | null) | null,
  query: string,
  occurrence: number,
  tick: number | undefined,
): void {
  const revealed = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!root || !query) return;
    let registry: ReturnType<typeof previewHighlights>;
    let frame = requestAnimationFrame(() => {
      frame = 0;
      const element = typeof root === "function" ? root() : root;
      if (!element) return;
      registry = previewHighlights(element);
      const ranges = collectMatchRanges(element, query);
      const active = ranges[Math.min(occurrence, ranges.length - 1)];
      if (registry && ranges.length) {
        registry.set("pidesk-office-find", new Highlight(...ranges));
        if (active) registry.set("pidesk-office-find-active", new Highlight(active));
      }
      // 滚回已回收的行块只重建高亮，不重复执行上次搜索的滚动指令。
      if (!active || revealed.current === tick) return;
      revealed.current = tick;
      if (!revealFrameRange(active)) {
        let host = active.startContainer.parentElement;
        while (host && host !== document.body) {
          const style = getComputedStyle(host);
          const rect = active.getBoundingClientRect();
          const bounds = host.getBoundingClientRect();
          const gap = Number.parseFloat(style.getPropertyValue("--spacing-sm")) || 0;
          const corner = host.querySelector<HTMLElement>(
            ":scope > table[data-office-sheet] > thead th",
          );
          const top = bounds.top + (corner?.offsetHeight ?? 0) + gap;
          const left = bounds.left + (corner?.offsetWidth ?? 0) + gap;
          if (/(auto|scroll)/.test(style.overflowY) && host.scrollHeight > host.clientHeight) {
            if (rect.top < top) host.scrollTop += rect.top - top;
            else if (rect.bottom > bounds.top + host.clientHeight - gap)
              host.scrollTop += rect.bottom - bounds.top - host.clientHeight + gap;
          }
          if (/(auto|scroll)/.test(style.overflowX) && host.scrollWidth > host.clientWidth) {
            if (rect.left < left) host.scrollLeft += rect.left - left;
            else if (rect.right > bounds.left + host.clientWidth - gap)
              host.scrollLeft += rect.right - bounds.left - host.clientWidth + gap;
          }
          host = host.parentElement;
        }
      }
    });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      registry?.delete("pidesk-office-find");
      registry?.delete("pidesk-office-find-active");
      registry = undefined;
    };
  }, [root, query, occurrence, tick]);
}
