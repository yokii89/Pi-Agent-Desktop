/** Validate navigation input without silently clamping a typo to another page. */
export function parsePreviewPage(value: string, total: number): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const page = Number(value);
  return Number.isSafeInteger(page) && page >= 1 && page <= total ? page - 1 : null;
}

/** 上下方向键留给连续滚动；只有不在选区或输入框中的左右方向键才翻页。 */
export function previewPageStep(event: KeyboardEvent): -1 | 1 | null {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  ) {
    return null;
  }
  const target = event.target;
  const targetNode =
    target && typeof target === "object" && "nodeType" in target ? (target as Node) : null;
  const targetElement =
    targetNode?.nodeType === 1 ? (targetNode as Element) : targetNode?.parentElement;
  if (targetElement) {
    if (
      targetElement.closest(
        "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
      )
    ) {
      return null;
    }
  }
  const selection = targetNode?.ownerDocument?.getSelection();
  if (selection && !selection.isCollapsed) return null;

  switch (event.key) {
    case "ArrowLeft":
      return -1;
    case "ArrowRight":
      return 1;
    default:
      return null;
  }
}
