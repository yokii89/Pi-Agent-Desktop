import { describe, expect, it } from "vitest";
import type { GitDiffLine } from "../../shared/ipc";
import {
  REVIEW_COMMENT_EXCERPT_LIMIT,
  REVIEW_COMMENT_LINE_LIMIT,
  REVIEW_COMMENT_TEXT_LIMIT,
  type ReviewCommentSource,
} from "../utils/reviewComments";
import { ReviewCommentValidationError } from "./reviewCommentDrafts";
import { ReviewCommentEditors } from "./reviewCommentEditors";

const source: ReviewCommentSource = {
  cwd: "D:/Repo",
  repoRoot: "D:/Repo",
  fingerprint: "original",
  change: {
    path: "file.ts",
    oldPath: null,
    layer: "unstaged",
    status: "modified",
    additions: 1,
    deletions: 0,
  },
};
const lines: GitDiffLine[] = [{ kind: "add", text: "const x = 1;", oldLine: null, newLine: 1 }];

describe("unfinished review comment editors", () => {
  it("keeps stable snapshots through unsubscribe/remount and isolates session/project scopes", () => {
    const editors = new ReviewCommentEditors();
    expect(editors.get(null)).toBeNull();
    expect(editors.get("a")).toBeNull();
    let notifications = 0;
    const unmount = editors.subscribe(() => notifications++);
    expect(editors.open("a", source, lines)).toBe(true);
    const first = editors.get("a");
    expect(editors.get("a")).toBe(first);
    editors.update("a", "Unfinished input");
    unmount();
    const typed = editors.get("a");
    expect(typed?.text).toBe("Unfinished input");
    expect(editors.get("b")).toBeNull();
    editors.open("b", source, lines);
    editors.update("b", "Another session");
    expect(editors.get("a")).toBe(typed);
    expect(editors.get("b")?.text).toBe("Another session");
    expect(notifications).toBe(2);
  });

  it("does not overwrite an existing unfinished note when opening a new selection", () => {
    const editors = new ReviewCommentEditors();
    editors.open("a", source, lines);
    editors.update("a", "Keep this draft");
    const snapshot = editors.get("a");
    expect(editors.open("a", { ...source, fingerprint: "different" }, [])).toBe(false);
    expect(editors.get("a")).toBe(snapshot);
    expect(editors.get("a")?.source.fingerprint).toBe("original");
    expect(editors.get("a")?.text).toBe("Keep this draft");
  });

  it("copies source snapshot and selected code so background refreshes cannot retarget an editor", () => {
    const editors = new ReviewCommentEditors();
    const captured = {
      ...source,
      change: { ...source.change, snapshot: { before: "a", after: "b" } },
    };
    const selected = lines.map((line) => ({ ...line }));
    editors.open("a", captured, selected);
    captured.change.path = "other.ts";
    captured.change.snapshot.after = "c";
    selected[0].text = "new code";
    const draft = editors.get("a");
    expect(draft?.source.change.path).toBe("file.ts");
    expect(draft?.source.change.snapshot).toEqual({ before: "a", after: "b" });
    expect(draft?.lines[0].text).toBe("const x = 1;");
  });

  it("retains empty edits and whitespace while enforcing the existing text limit", () => {
    const editors = new ReviewCommentEditors();
    editors.open("a", source, lines);
    editors.update("a", "  indented\n");
    expect(editors.get("a")?.text).toBe("  indented\n");
    editors.update("a", "");
    expect(editors.get("a")?.text).toBe("");
    editors.update("a", "x".repeat(REVIEW_COMMENT_TEXT_LIMIT));
    const maximum = editors.get("a");
    expect(() => editors.update("a", "x".repeat(REVIEW_COMMENT_TEXT_LIMIT + 1))).toThrow(
      ReviewCommentValidationError,
    );
    expect(editors.get("a")).toBe(maximum);
  });

  it("does not let a completion for an older snapshot close later edits or a newer selection", () => {
    const editors = new ReviewCommentEditors();
    editors.open("a", source, lines);
    const first = editors.get("a");
    editors.update("a", "later text");
    const typed = editors.get("a");
    if (!first || !typed) throw new Error("Expected editor snapshots");
    editors.close("a", first);
    expect(editors.get("a")).toBe(typed);
    editors.close("a", typed);
    expect(editors.get("a")).toBeNull();
    editors.open("a", source, lines);
    const next = editors.get("a");
    editors.close("a", typed);
    expect(editors.get("a")).toBe(next);
    editors.close("a");
    expect(editors.get("a")).toBeNull();
  });

  it("ignores missing scopes and no-op updates without notifying subscribers", () => {
    const editors = new ReviewCommentEditors();
    let notifications = 0;
    editors.subscribe(() => notifications++);
    editors.update(null, "text");
    editors.update("missing", "text");
    editors.close(null);
    editors.close("missing");
    expect(notifications).toBe(0);
    editors.open("a", source, lines);
    const first = editors.get("a");
    editors.update("a", "");
    expect(editors.open("a", source, lines)).toBe(false);
    expect(editors.get("a")).toBe(first);
    expect(notifications).toBe(1);
  });

  it("rejects invalid source scope and oversized selections before storing anything", () => {
    const editors = new ReviewCommentEditors();
    expect(() => editors.open("", source, lines)).toThrow(ReviewCommentValidationError);
    expect(() => editors.open("a", { ...source, cwd: " " }, lines)).toThrow(
      ReviewCommentValidationError,
    );
    expect(() => editors.open("a", source, [])).toThrow(ReviewCommentValidationError);
    expect(() =>
      editors.open(
        "a",
        source,
        Array.from({ length: REVIEW_COMMENT_LINE_LIMIT + 1 }, () => lines[0]),
      ),
    ).toThrow(ReviewCommentValidationError);
    expect(() =>
      editors.open("a", source, [{ ...lines[0], text: "x".repeat(REVIEW_COMMENT_EXCERPT_LIMIT) }]),
    ).toThrow(ReviewCommentValidationError);
    expect(editors.get("a")).toBeNull();
  });
});
