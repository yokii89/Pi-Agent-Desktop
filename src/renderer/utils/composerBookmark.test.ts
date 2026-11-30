import { describe, expect, it } from "vitest";
import {
  bookmarkComposerPoint,
  type ComposerBookmarkPoint,
  type ComposerBookmarkTree,
  resolveComposerPoint,
} from "./composerBookmark";

interface TestNode {
  kind: ReturnType<ComposerBookmarkTree<TestNode>["kind"]>;
  text: string;
  children: TestNode[];
}

const tree: ComposerBookmarkTree<TestNode> = {
  children: (node) => node.children,
  kind: (node) => node.kind,
  textLength: (node) => node.text.length,
};

function node(kind: TestNode["kind"], ...children: TestNode[]): TestNode {
  return { kind, text: "", children };
}

function text(value: string): TestNode {
  return { kind: "text", text: value, children: [] };
}

function bookmark(root: TestNode, target: TestNode, offset: number): number | null {
  return bookmarkComposerPoint(root, { node: target, offset }, tree);
}

function resolve(root: TestNode, offset: number): ComposerBookmarkPoint<TestNode> {
  return resolveComposerPoint(root, offset, tree);
}

function expectPoint(
  point: ComposerBookmarkPoint<TestNode>,
  target: TestNode,
  offset: number,
): void {
  expect(point.node).toBe(target);
  expect(point.offset).toBe(offset);
}

describe("composer selection bookmarks", () => {
  it("keeps the caret on the second restored line after deleting d from abc BR def", () => {
    const first = text("abc");
    const second = text("ef");
    const root = node("inline", first, node("atom"), second);
    expect(bookmark(root, second, 0)).toBe(4);
    expectPoint(resolve(root, 4), root, 2);
    expect(bookmark(root, first, 3)).toBe(3);
    expectPoint(resolve(root, 3), first, 3);
  });

  it("distinguishes both sides of a break, including empty lines and trailing breaks", () => {
    const root = node("inline", text("abc"), node("atom"), node("atom"));
    expect(bookmark(root, root, 1)).toBe(3);
    expect(bookmark(root, root, 2)).toBe(4);
    expect(bookmark(root, root, 3)).toBe(5);
    expectPoint(resolve(root, 4), root, 2);
    expectPoint(resolve(root, 5), root, 3);
  });

  it("keeps a native text newline as one UTF-16 position", () => {
    const value = text("abc\nef");
    const root = node("inline", value);
    expect(bookmark(root, value, 4)).toBe(4);
    expectPoint(resolve(root, 4), value, 4);
  });

  it("counts a chip once regardless of the label length", () => {
    const before = text("before");
    const after = text("after");
    const chip = node("atom", text("a long file or element label"));
    const root = node("inline", before, chip, after);
    expect(bookmark(root, root, 1)).toBe(6);
    expect(bookmark(root, root, 2)).toBe(7);
    expect(bookmark(root, after, 0)).toBe(7);
    expectPoint(resolve(root, 6), before, 6);
    expectPoint(resolve(root, 7), root, 2);
  });

  it("keeps every boundary between adjacent chips distinguishable", () => {
    const root = node("inline", node("atom"), node("atom"), node("atom"));
    for (let offset = 0; offset <= 3; offset += 1) {
      expect(bookmark(root, root, offset)).toBe(offset);
      expectPoint(resolve(root, offset), root, offset);
    }
  });

  it("declines endpoints inside chip labels or decorative icons", () => {
    const label = text("chip label");
    const chip = node("atom", label);
    const iconText = text("svg title");
    const icon = node("ignored", iconText);
    const root = node("inline", chip, icon, text("hello"));
    expect(bookmark(root, label, 2)).toBeNull();
    expect(bookmark(root, chip, 0)).toBeNull();
    expect(bookmark(root, iconText, 0)).toBeNull();
    expect(bookmark(root, icon, 0)).toBeNull();
    expect(bookmark(root, text("outside editor"), 0)).toBeNull();
  });

  it("ignores URL wrappers and favicon subtrees when text is split", () => {
    const value = "see https://example.com now";
    const original = text(value);
    const root = node("inline", original);
    const target = bookmark(root, original, 14);
    const url = text("https://example.com");
    const decorated = node(
      "inline",
      text("see "),
      node("inline", node("ignored", text("favicon")), url),
      text(" now"),
    );
    expect(target).toBe(14);
    expectPoint(resolve(decorated, target ?? -1), url, 10);
  });

  it("restores endpoints in text that was merged inside a valid URL", () => {
    const second = text("example.com");
    const root = node("inline", node("inline", node("ignored"), text("https://"), second));
    const target = bookmark(root, second, 3);
    const merged = text("https://example.com");
    const decorated = node("inline", node("inline", node("ignored"), merged));
    expectPoint(resolve(decorated, target ?? -1), merged, 11);
  });

  it("preserves a backward anchor and focus across a chip and a break", () => {
    const before = text("abc");
    const after = text("def https://example.com");
    const root = node("inline", before, node("atom"), node("atom"), after);
    const anchor = bookmark(root, after, 3);
    const focus = bookmark(root, before, 1);
    expect(anchor).toBe(8);
    expect(focus).toBe(1);
    const nextBefore = text("abc");
    const nextAfter = text("def ");
    const decorated = node(
      "inline",
      nextBefore,
      node("atom"),
      node("atom"),
      nextAfter,
      node("inline", node("ignored"), text("https://example.com")),
    );
    expectPoint(resolve(decorated, anchor ?? -1), nextAfter, 3);
    expectPoint(resolve(decorated, focus ?? -1), nextBefore, 1);
  });

  it("distinguishes block edges from the preceding and following lines", () => {
    const first = text("abc");
    const second = text("def");
    const block = node("block", second);
    const last = text("ghi");
    const root = node("inline", first, block, last);
    expect(bookmark(root, first, 3)).toBe(3);
    expect(bookmark(root, block, 0)).toBe(4);
    expect(bookmark(root, second, 0)).toBe(4);
    expect(bookmark(root, block, 1)).toBe(7);
    expect(bookmark(root, last, 0)).toBe(8);
    expectPoint(resolve(root, 4), block, 0);
    expectPoint(resolve(root, 8), last, 0);
  });

  it("round trips every offset after URL wrapping across text, chips, breaks and blocks", () => {
    const original = node(
      "inline",
      text("abc\n"),
      node("atom"),
      node("atom"),
      text("https://example.com"),
      node("block", text("ef😀")),
    );
    const decorated = node(
      "inline",
      node("inline", text("abc\n")),
      node("atom", text("file label")),
      node("atom"),
      node("inline", node("ignored", text("favicon")), text("https://"), text("example.com")),
      node("block", text("ef😀")),
    );
    const end = bookmark(original, original, original.children.length);
    expect(end).not.toBeNull();
    for (let offset = 0; offset <= (end ?? 0); offset += 1) {
      const point = resolve(decorated, offset);
      expect(bookmark(decorated, point.node, point.offset)).toBe(offset);
    }
  });

  it("resolves an empty document and clamps an obsolete endpoint to the end", () => {
    const empty = node("inline");
    expect(bookmark(empty, empty, 0)).toBe(0);
    expectPoint(resolve(empty, 0), empty, 0);
    const root = node("inline", text("abc"));
    expectPoint(resolve(root, 99), root, 1);
  });
});
