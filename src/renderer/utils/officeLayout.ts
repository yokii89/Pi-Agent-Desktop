import { type PreviewBlock, previewWindow } from "./previewScroll";

/** 阅读页、幻灯片和工作表行块共用同一条连续滚动轴。 */
export function layoutOfficeBlocks(heights: readonly number[], gap = 0) {
  let height = 0;
  const blocks: PreviewBlock[] = heights.map((size, index) => {
    if (index) height += gap;
    const top = height;
    height += size;
    return { top, height: size };
  });
  return { blocks, height };
}

export type OfficeLayout = ReturnType<typeof layoutOfficeBlocks>;

/** 预读视口上下各四分之一屏；显式跳到末尾短页时，以实际可见的目标为准。 */
export function officeBlockWindow(
  layout: OfficeLayout,
  top: number,
  viewport: number,
  target?: number,
) {
  return previewWindow(layout.blocks, top, viewport, viewport / 4, target);
}

/** 补测上方内容、图片加载或调宽时，保留阅读块及其内部的相对位置。 */
export function officeScrollAnchor(
  previous: OfficeLayout,
  next: OfficeLayout,
  current: number,
  top: number,
  viewport: number,
  jumped = false,
): number {
  // 跳到尚未量准的末页要看页首；拖到尽头则要继续看到最后一行。
  if (jumped) return next.blocks[current].top;
  if (top > 0 && current === previous.blocks.length - 1 && top + viewport >= previous.height - 1)
    return next.height;
  const before = previous.blocks[current];
  const after = next.blocks[current];
  const offset = top - before.top;
  return after.top + (offset > 0 ? (offset / before.height) * after.height : offset);
}
