export interface PreviewBlock {
  top: number;
  height: number;
}

function blockAt(blocks: readonly PreviewBlock[], offset: number): number {
  let start = 0;
  let end = blocks.length;
  while (start + 1 < end) {
    const middle = Math.floor((start + end) / 2);
    if (blocks[middle].top <= offset) start = middle;
    else end = middle;
  }
  return start;
}

/** 阅读页、幻灯片和行块共用可见性判定。末尾不足一屏时，用户指明的可见页优先。 */
export function previewWindow(
  blocks: readonly PreviewBlock[],
  top: number,
  viewport: number,
  margin: number,
  target?: number,
) {
  const first = blockAt(blocks, top - margin);
  const last = blockAt(blocks, top + viewport + margin);
  let current = blockAt(blocks, top);
  const block = blocks[current];
  const end = blocks[blocks.length - 1];
  if (
    target !== undefined &&
    blocks[target]?.top < top + viewport &&
    blocks[target].top + blocks[target].height > top
  ) {
    current = target;
  } else if (top > 0 && top + viewport >= end.top + end.height - 1) {
    current = blocks.length - 1;
  } else if (top > block.top + block.height - Math.min(viewport, block.height) / 2) {
    current = Math.min(current + 1, last);
  }
  return { first, last, current };
}

/** 补测可能早于 scroll 事件。除非新布局把旧位置夹在边界，否则以真实滚动位置为准。 */
export function liveScrollOffset(saved: number, actual: number, maximum: number): number {
  return saved > maximum + 1 && actual >= maximum - 1 ? saved : actual;
}
