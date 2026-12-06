import { describe, expect, it } from "vitest";
import type { GitChange, GitDiffLine } from "../../shared/ipc";
import {
  REVIEW_COMMENT_EXCERPT_LIMIT,
  REVIEW_COMMENT_LIMIT,
  REVIEW_COMMENT_LINE_LIMIT,
  REVIEW_COMMENT_TEXT_LIMIT,
  type ReviewCommentSource,
  reviewCommentScope,
} from "../utils/reviewComments";
import { ReviewCommentDrafts, ReviewCommentValidationError } from "./reviewCommentDrafts";

const change: GitChange = {
  path: "src/file.ts",
  oldPath: null,
  layer: "unstaged",
  status: "modified",
  additions: 1,
  deletions: 0,
};
const source: ReviewCommentSource = {
  cwd: "D:/Repo",
  repoRoot: "D:/Repo",
  change,
  fingerprint: "fingerprint",
};
const lines: GitDiffLine[] = [{ kind: "add", oldLine: null, newLine: 1, text: "const value = 1;" }];
const scope = reviewCommentScope("D:/Repo", "session:one");

describe("review comment drafts", () => {
  it("keeps stable empty snapshots and retains scoped notes across host unsubscribe/remount", () => {
    const drafts = new ReviewCommentDrafts();
    expect(drafts.get(null)).toBe(drafts.get(scope));
    let notifications = 0;
    const unmount = drafts.subscribe(() => notifications++);
    const note = drafts.add(scope, source, lines, "First");
    const snapshot = drafts.get(scope);
    unmount();
    expect(drafts.get(scope)).toBe(snapshot);
    drafts.update(scope, note.id, "After remount");
    expect(notifications).toBe(1);
    expect(drafts.get(scope)[0].text).toBe("After remount");
  });

  it("isolates projects and sessions, including normalized Windows paths", () => {
    const drafts = new ReviewCommentDrafts();
    const same = reviewCommentScope("d:\\repo\\", "session:one");
    const otherSession = reviewCommentScope("D:/Repo", "session:two");
    const otherProject = reviewCommentScope("D:/Other", "session:one");
    drafts.add(scope, source, lines, "Only here");
    expect(drafts.get(same)).toBe(drafts.get(scope));
    expect(drafts.get(otherSession)).toHaveLength(0);
    expect(drafts.get(otherProject)).toHaveLength(0);
  });

  it("copies caller-owned metadata and code rather than retaining mutable aliases", () => {
    const drafts = new ReviewCommentDrafts();
    const captured = { ...source, change: { ...change, snapshot: { before: "a", after: "b" } } };
    const selected = lines.map((line) => ({ ...line }));
    const note = drafts.add(scope, captured, selected, "  Keep source  ");
    captured.change.path = "other.ts";
    captured.change.snapshot.after = "c";
    selected[0].text = "modified";
    expect(note.source.change.path).toBe(change.path);
    expect(note.source.change.snapshot).toEqual({ before: "a", after: "b" });
    expect(note.lines[0].text).toBe(lines[0].text);
    expect(note.text).toBe("Keep source");
  });

  it.each(["", "   ", "\n\t", "a".repeat(REVIEW_COMMENT_TEXT_LIMIT + 1)])(
    "rejects invalid new text (%#)",
    (text) => {
      const drafts = new ReviewCommentDrafts();
      expect(() => drafts.add(scope, source, lines, text)).toThrow(ReviewCommentValidationError);
      expect(drafts.get(scope)).toHaveLength(0);
    },
  );

  it("rejects unknown source scope, oversized selections, and long individual code lines without truncating", () => {
    const drafts = new ReviewCommentDrafts();
    expect(() => drafts.add(null, source, lines, "note")).toThrow(ReviewCommentValidationError);
    expect(() => drafts.add(scope, source, [], "note")).toThrow(ReviewCommentValidationError);
    expect(() =>
      drafts.add(
        scope,
        source,
        Array.from({ length: REVIEW_COMMENT_LINE_LIMIT + 1 }, () => lines[0]),
        "note",
      ),
    ).toThrow(ReviewCommentValidationError);
    expect(() =>
      drafts.add(
        scope,
        source,
        [{ ...lines[0], text: "x".repeat(REVIEW_COMMENT_EXCERPT_LIMIT) }],
        "note",
      ),
    ).toThrow(ReviewCommentValidationError);
    expect(drafts.get(scope)).toHaveLength(0);
  });

  it("enforces per-batch limits while allowing exact text and selection boundaries", () => {
    const drafts = new ReviewCommentDrafts();
    drafts.add(
      scope,
      source,
      Array.from({ length: REVIEW_COMMENT_LINE_LIMIT }, () => lines[0]),
      "x".repeat(REVIEW_COMMENT_TEXT_LIMIT),
    );
    for (let index = 1; index < REVIEW_COMMENT_LIMIT; index += 1)
      drafts.add(scope, source, lines, "note");
    expect(() => drafts.add(scope, source, lines, "overflow")).toThrow(
      ReviewCommentValidationError,
    );
    expect(drafts.get(scope)).toHaveLength(REVIEW_COMMENT_LIMIT);
  });

  it("ignores late validation of an edited or removed note", () => {
    const drafts = new ReviewCommentDrafts();
    const original = drafts.add(scope, source, lines, "First");
    drafts.update(scope, original.id, "Edited");
    drafts.setStatus(scope, original.id, original, "changed");
    const edited = drafts.get(scope)[0];
    expect(edited.status).toBe("unchecked");
    drafts.setStatus(scope, edited.id, edited, "current");
    expect(drafts.get(scope)[0].status).toBe("current");
    const checked = drafts.get(scope)[0];
    drafts.remove(scope, checked.id);
    drafts.setStatus(scope, checked.id, checked, "changed");
    expect(drafts.get(scope)).toHaveLength(0);
  });

  it("preserves temporary empty edits and input whitespace while rejecting oversized updates", () => {
    const drafts = new ReviewCommentDrafts();
    const note = drafts.add(scope, source, lines, "First");
    expect(drafts.update(scope, note.id, "")).toBe(true);
    expect(drafts.get(scope)[0].text).toBe("");
    expect(drafts.update(scope, note.id, "  Keep indentation\n")).toBe(true);
    expect(drafts.get(scope)[0].text).toBe("  Keep indentation\n");
    expect(() => drafts.update(scope, note.id, "a".repeat(REVIEW_COMMENT_TEXT_LIMIT + 1))).toThrow(
      ReviewCommentValidationError,
    );
    expect(drafts.get(scope)[0].text).toBe("  Keep indentation\n");
  });

  it("clears only transferred versions and retains additions and edits made while validating", () => {
    const drafts = new ReviewCommentDrafts();
    const first = drafts.add(scope, source, lines, "First");
    const second = drafts.add(scope, source, lines, "Second");
    const submitted = drafts.get(scope);
    drafts.update(scope, second.id, "Edited second");
    const third = drafts.add(scope, source, lines, "Third");
    drafts.clearTransferred(scope, submitted);
    expect(drafts.get(scope).map((note) => note.id)).toEqual([second.id, third.id]);
    expect(drafts.get(scope).some((note) => note.id === first.id)).toBe(false);
    expect(drafts.get(scope)[0].text).toBe("Edited second");
    drafts.clearTransferred(scope, submitted);
    expect(drafts.get(scope)).toHaveLength(2);
  });

  it("preserves edits even when changed back to the submitted text", () => {
    const drafts = new ReviewCommentDrafts();
    const first = drafts.add(scope, source, lines, "same");
    drafts.update(scope, first.id, "different");
    drafts.update(scope, first.id, "same");
    drafts.clearTransferred(scope, [first]);
    expect(drafts.get(scope)).toHaveLength(1);
  });

  it("does not notify for missing ids or repeated validation, and removes the last snapshot cleanly", () => {
    const drafts = new ReviewCommentDrafts();
    let notifications = 0;
    drafts.subscribe(() => notifications++);
    expect(drafts.update(scope, "missing", "text")).toBe(false);
    drafts.remove(scope, "missing");
    expect(notifications).toBe(0);
    const first = drafts.add(scope, source, lines, "note");
    drafts.setStatus(scope, first.id, first, "unchecked");
    expect(drafts.update(scope, first.id, "note")).toBe(true);
    expect(notifications).toBe(1);
    drafts.clearTransferred(scope, [first]);
    expect(notifications).toBe(2);
    expect(drafts.get(scope)).toBe(drafts.get(null));
  });
});
