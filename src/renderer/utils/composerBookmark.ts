/** URL wrappers are transparent; atomic nodes and block edges occupy distinct positions. */
export interface ComposerBookmarkTree<T> {
  children: (node: T) => ArrayLike<T>;
  kind: (node: T) => "text" | "atom" | "block" | "inline" | "ignored";
  textLength: (node: T) => number;
}

export interface ComposerBookmarkPoint<T> {
  node: T;
  offset: number;
}

function nodeLength<T>(node: T, tree: ComposerBookmarkTree<T>): number {
  const kind = tree.kind(node);
  if (kind === "text") return tree.textLength(node);
  if (kind === "atom") return 1;
  if (kind === "ignored") return 0;
  let length = kind === "block" ? 2 : 0;
  for (const child of Array.from(tree.children(node))) length += nodeLength(child, tree);
  return length;
}

/** Bookmark a DOM endpoint without conflating the two sides of a break or chip. */
export function bookmarkComposerPoint<T>(
  root: T,
  point: ComposerBookmarkPoint<T>,
  tree: ComposerBookmarkTree<T>,
): number | null {
  let position = 0;
  const visit = (node: T): number | null => {
    const kind = tree.kind(node);
    if (kind === "atom" || kind === "ignored") {
      position += nodeLength(node, tree);
      return null;
    }
    if (kind === "block") position += 1;
    if (node === point.node) {
      if (kind === "text") return position + point.offset;
      const children = tree.children(node);
      for (let index = 0; index < point.offset; index += 1) {
        position += nodeLength(children[index], tree);
      }
      return position;
    }
    if (kind === "text") position += tree.textLength(node);
    else {
      for (const child of Array.from(tree.children(node))) {
        const found = visit(child);
        if (found !== null) return found;
      }
    }
    if (kind === "block") position += 1;
    return null;
  };
  return visit(root);
}

/** Resolve a bookmark after transparent URL wrappers have split or merged text nodes. */
export function resolveComposerPoint<T>(
  root: T,
  target: number,
  tree: ComposerBookmarkTree<T>,
): ComposerBookmarkPoint<T> {
  let position = 0;
  const visit = (node: T): ComposerBookmarkPoint<T> | null => {
    const kind = tree.kind(node);
    if (kind === "text") {
      const length = tree.textLength(node);
      if (target <= position + length) return { node, offset: target - position };
      position += length;
      return null;
    }
    if (kind === "block") {
      position += 1;
      if (target <= position) return { node, offset: 0 };
    }
    const children = tree.children(node);
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index];
      const childKind = tree.kind(child);
      if (childKind === "ignored") continue;
      if (childKind === "atom") {
        if (target <= position) return { node, offset: index };
        position += 1;
        if (target <= position) return { node, offset: index + 1 };
      } else {
        if (childKind === "block" && target <= position) return { node, offset: index };
        const found = visit(child);
        if (found) return found;
      }
    }
    if (kind === "block") {
      if (target <= position) return { node, offset: children.length };
      position += 1;
    }
    return null;
  };
  return visit(root) ?? { node: root, offset: tree.children(root).length };
}
