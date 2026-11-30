import {
  bookmarkComposerPoint,
  type ComposerBookmarkTree,
  resolveComposerPoint,
} from "./composerBookmark";
import { EL_ID_ATTR, FILE_ID_ATTR, LINK_ICON_ATTR, SLASH_CMD_ATTR } from "./composerDom";

const CHIP_SELECTOR = `[${EL_ID_ATTR}], [${FILE_ID_ATTR}], [${SLASH_CMD_ATTR}]`;

function bookmarkTree(root: HTMLElement): ComposerBookmarkTree<Node> {
  return {
    children: (node) => node.childNodes,
    textLength: (node) => node.nodeValue?.length ?? 0,
    kind: (node) => {
      if (node === root) return "inline";
      if (node instanceof Text) return "text";
      if (node instanceof HTMLElement) {
        if (node.hasAttribute(LINK_ICON_ATTR)) return "ignored";
        if (
          node.tagName === "BR" ||
          node.contentEditable === "false" ||
          node.matches(CHIP_SELECTOR)
        ) {
          return "atom";
        }
        if (node.tagName === "DIV" || node.tagName === "P") return "block";
      }
      return "inline";
    },
  };
}

export interface ComposerSelectionBookmark {
  anchor: number;
  focus: number;
}

/** Preserve anchor/focus order, including backward selections across chips and line breaks. */
export function bookmarkComposerSelection(
  root: HTMLElement,
  selection: Selection,
): ComposerSelectionBookmark | null {
  if (!selection.rangeCount || !selection.anchorNode || !selection.focusNode) return null;
  const tree = bookmarkTree(root);
  const anchor = bookmarkComposerPoint(
    root,
    { node: selection.anchorNode, offset: selection.anchorOffset },
    tree,
  );
  const focus = bookmarkComposerPoint(
    root,
    { node: selection.focusNode, offset: selection.focusOffset },
    tree,
  );
  return anchor === null || focus === null ? null : { anchor, focus };
}

/** Restore selection direction after a URL structure change, without selecting chip labels. */
export function restoreComposerSelection(
  root: HTMLElement,
  selection: Selection,
  bookmark: ComposerSelectionBookmark,
): void {
  const tree = bookmarkTree(root);
  const anchor = resolveComposerPoint(root, bookmark.anchor, tree);
  const focus = resolveComposerPoint(root, bookmark.focus, tree);
  if (
    selection.anchorNode === anchor.node &&
    selection.anchorOffset === anchor.offset &&
    selection.focusNode === focus.node &&
    selection.focusOffset === focus.offset
  ) {
    return;
  }
  selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
}

/** Delete a chip locally and leave the caret at its former position. */
export function removeComposerChip(
  root: HTMLElement,
  chip: HTMLElement,
  removeSpacer = false,
): boolean {
  if (!root.contains(chip) || !chip.matches(CHIP_SELECTOR)) return false;
  const range = document.createRange();
  range.selectNode(chip);
  const spacer = chip.nextSibling;
  if (removeSpacer && spacer instanceof Text && spacer.data === " ") range.setEndAfter(spacer);
  range.deleteContents();
  range.collapse(true);
  root.focus();
  const selection = window.getSelection();
  selection?.setBaseAndExtent(
    range.startContainer,
    range.startOffset,
    range.startContainer,
    range.startOffset,
  );
  return true;
}

/** Find an immediately preceding chip, including boundaries inside transparent inline wrappers. */
export function composerChipBeforeCaret(root: HTMLElement): HTMLElement | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  let node = range.startContainer;
  let offset = range.startOffset;
  if (!root.contains(node)) return null;
  if (node instanceof Text) {
    if (offset > 0) return null;
  } else if (offset > 0) {
    node = node.childNodes[offset - 1];
    offset = node instanceof Text ? node.length : node.childNodes.length;
  }
  while (true) {
    if (node instanceof HTMLElement) {
      if (node.matches(CHIP_SELECTOR)) return node;
      if (
        node !== root &&
        (node.tagName === "BR" || node.tagName === "DIV" || node.tagName === "P")
      ) {
        return null;
      }
      if (offset > 0) {
        node = node.childNodes[offset - 1];
        offset = node instanceof Text ? node.length : node.childNodes.length;
        continue;
      }
    } else if (node instanceof Text && offset > 0) return null;
    if (node === root) return null;
    const previous = node.previousSibling;
    if (previous) {
      node = previous;
      offset = node instanceof Text ? node.length : node.childNodes.length;
    } else {
      const parent = node.parentNode;
      if (!parent) return null;
      node = parent;
      offset = 0;
    }
  }
}

/** Text immediately before the caret, bounded by chips and line breaks. */
export function textBeforeCaret(
  root: HTMLElement,
): { text: string; nodes: Text[]; range: Range } | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return null;
  const caret = selection.getRangeAt(0);
  if (!root.contains(caret.startContainer)) return null;
  const range = document.createRange();
  range.selectNodeContents(root);
  range.setEnd(caret.startContainer, caret.startOffset);
  const nodes: Text[] = [];
  let text = "";
  const walk = (node: Node): void => {
    if (!range.intersectsNode(node)) return;
    if (node instanceof Text) {
      nodes.push(node);
      text += node.data.slice(0, node === caret.startContainer ? caret.startOffset : undefined);
    } else if (node instanceof HTMLElement) {
      if (node.contentEditable === "false" || node.tagName === "BR") {
        nodes.length = 0;
        text = "";
        return;
      }
      if (node.tagName === "DIV" || node.tagName === "P") {
        nodes.length = 0;
        text = "";
      }
      for (const child of node.childNodes) walk(child);
    }
  };
  for (const child of root.childNodes) walk(child);
  return { text, nodes, range: caret.cloneRange() };
}

/** Select only the trailing token; never rebuild the editable tree. */
export function trailingTokenRange(root: HTMLElement, pattern: RegExp): Range | null {
  const context = textBeforeCaret(root);
  if (!context) return null;
  const token = context.text.match(/\S+$/)?.[0];
  if (!token) return null;
  pattern.lastIndex = 0;
  if (!pattern.test(token)) return null;
  let offset = context.text.length - token.length;
  for (const node of context.nodes) {
    if (offset < node.length) {
      context.range.setStart(node, offset);
      return context.range;
    }
    offset -= node.length;
  }
  return null;
}

/** Replace a caret token with one node and place the caret after it. */
export function replaceCaretToken(root: HTMLElement, pattern: RegExp, node: Node): boolean {
  const range = trailingTokenRange(root, pattern);
  if (!range) return false;
  range.deleteContents();
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  return true;
}
