export interface OfficeBlock {
  top: number;
  height: number;
}

/** 阅读页、幻灯片和工作表行块共用同一条连续滚动轴。 */
export function layoutOfficeBlocks(heights: readonly number[], gap = 0) {
  let height = 0;
  const blocks = heights.map((size, index) => {
    if (index) height += gap;
    const top = height;
    height += size;
    return { top, height: size };
  });
  return { blocks, height };
}

export type OfficeLayout = ReturnType<typeof layoutOfficeBlocks>;

function blockAt(blocks: readonly OfficeBlock[], top: number): number {
  let start = 0;
  let end = blocks.length;
  while (start + 1 < end) {
    const middle = Math.floor((start + end) / 2);
    if (blocks[middle].top <= top) start = middle;
    else end = middle;
  }
  return start;
}

/** 预读视口上下各四分之一屏；显式跳到末尾短页时，以实际可见的目标为准。 */
export function officeBlockWindow(
  layout: OfficeLayout,
  top: number,
  viewport: number,
  target?: number,
) {
  const { blocks, height } = layout;
  const first = blockAt(blocks, top - viewport / 4);
  const last = blockAt(blocks, top + viewport * 1.25);
  let current = blockAt(blocks, top);
  const block = blocks[current];
  if (
    target !== undefined &&
    blocks[target]?.top < top + viewport &&
    blocks[target].top + blocks[target].height > top
  ) {
    current = target;
  } else if (top > 0 && top + viewport >= height - 1) {
    current = blocks.length - 1;
  } else if (top > block.top + block.height - Math.min(viewport, block.height) / 2) {
    current = Math.min(current + 1, last);
  }
  return { first, last, current };
}

/** 补测上方内容、图片加载或调宽时，保留阅读块及其内部的相对位置。 */
export function officeScrollAnchor(
  previous: OfficeLayout,
  next: OfficeLayout,
  current: number,
  top: number,
  viewport: number,
): number {
  // 拖到尽头时末页可能还没渲染，补测变高后仍要能看到最后一行。
  if (top > 0 && current === previous.blocks.length - 1 && top + viewport >= previous.height - 1)
    return next.height;
  const before = previous.blocks[current];
  const after = next.blocks[current];
  const offset = top - before.top;
  return after.top + (offset > 0 ? (offset / before.height) * after.height : offset);
}
