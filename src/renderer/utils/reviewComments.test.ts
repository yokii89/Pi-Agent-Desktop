import { describe, expect, it } from "vitest";
import type { TranslateFn } from "../../shared/i18n/types";
import type { GitChange, GitDiffLine, GitFileDiff } from "../../shared/ipc";
import {
  createReviewCommentSource,
  formatReviewComments,
  type ReviewComment,
  reviewCommentLocation,
  reviewCommentScope,
  reviewDiffFingerprint,
} from "./reviewComments";

const change: GitChange = {
  path: "src/file.ts",
  oldPath: null,
  layer: "unstaged",
  status: "modified",
  additions: 1,
  deletions: 1,
};

const lines: GitDiffLine[] = [
  { kind: "context", text: "function greet() {", oldLine: 10, newLine: 10 },
  { kind: "del", text: "  return 'old';", oldLine: 11, newLine: null, lineEnding: "crlf" },
  { kind: "add", text: "  return 'new';", oldLine: null, newLine: 11, noNewline: true },
];

function diff(): GitFileDiff {
  return {
    path: change.path,
    oldPath: null,
    binary: false,
    conflicted: false,
    truncated: false,
    hunks: [{ header: "@@ -10,2 +10,2 @@", lines: lines.map((line) => ({ ...line })) }],
  };
}

function comment(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return {
    id: "comment-1",
    source: createReviewCommentSource("D:/Repo", "D:/Repo", change, diff()),
    lines,
    text: "Please handle empty input.",
    status: "current",
    ...overrides,
  };
}

const translate: TranslateFn = (key, params) =>
  key.replace("ui.review.comments.", "") + (params ? ` ${JSON.stringify(params)}` : "");

describe("review comment scopes", () => {
  it("normalizes repository and home paths while preserving opaque session identities", () => {
    expect(reviewCommentScope("D:\\Repo\\", "home:D:\\Repo\\")).toBe(
      reviewCommentScope("d:/repo", "home:d:/repo"),
    );
    expect(reviewCommentScope("D:/Repo", "session:A")).not.toBe(
      reviewCommentScope("d:/repo", "session:a"),
    );
    expect(reviewCommentScope("D:/Repo", "session:a")).not.toBe(
      reviewCommentScope("D:/Other", "session:a"),
    );
    expect(reviewCommentScope("D:/Repo", "session:a")).not.toBe(
      reviewCommentScope("D:/Repo", "session:b"),
    );
    expect(reviewCommentScope(null, "session:a")).toBeNull();
    expect(reviewCommentScope("   ", "session:a")).toBeNull();
    expect(reviewCommentScope("D:/Repo", "")).toBeNull();
  });

  it("uses structured keys so separator-containing identities cannot collide", () => {
    expect(reviewCommentScope("D:/a|b", "session:c")).not.toBe(
      reviewCommentScope("D:/a", "b|session:c"),
    );
  });
});

describe("review comment source capture", () => {
  it("captures a stable fingerprint and clones snapshot metadata", () => {
    const changed = { ...change, snapshot: { before: "a", after: "b" } };
    const original = diff();
    const captured = createReviewCommentSource("D:/Repo/subdir", "D:/Repo", changed, original);
    changed.path = "later.ts";
    changed.snapshot.after = "c";
    original.hunks[0].lines[0].text = "later";
    expect(captured.change.path).toBe("src/file.ts");
    expect(captured.change.snapshot).toEqual({ before: "a", after: "b" });
    expect(captured.fingerprint).toBe(reviewDiffFingerprint(diff()));
  });

  it("hashes semantic fields rather than object key insertion order", () => {
    const original = diff();
    const reordered: GitFileDiff = {
      hunks: original.hunks,
      truncated: original.truncated,
      conflicted: original.conflicted,
      binary: original.binary,
      oldPath: original.oldPath,
      path: original.path,
    };
    expect(reviewDiffFingerprint(original)).toBe(reviewDiffFingerprint(reordered));
  });

  it.each([
    (value: GitFileDiff) => {
      value.path = "other.ts";
    },
    (value: GitFileDiff) => {
      value.oldPath = "old.ts";
    },
    (value: GitFileDiff) => {
      value.binary = true;
    },
    (value: GitFileDiff) => {
      value.conflicted = true;
    },
    (value: GitFileDiff) => {
      value.truncated = true;
    },
    (value: GitFileDiff) => {
      value.hunks[0].header = "@@ -20,2 +20,2 @@";
    },
    (value: GitFileDiff) => {
      value.hunks[0].lines[0].text = "different";
    },
    (value: GitFileDiff) => {
      value.hunks[0].lines[0].kind = "del";
    },
    (value: GitFileDiff) => {
      value.hunks[0].lines[0].oldLine = 20;
    },
    (value: GitFileDiff) => {
      value.hunks[0].lines[0].newLine = 20;
    },
    (value: GitFileDiff) => {
      value.hunks[0].lines[1].lineEnding = "lf";
    },
    (value: GitFileDiff) => {
      value.hunks[0].lines[2].noNewline = false;
    },
  ])("detects source changes including line endings and old/new coordinates (%#)", (mutate) => {
    const original = diff();
    const changed = diff();
    mutate(changed);
    expect(reviewDiffFingerprint(changed)).not.toBe(reviewDiffFingerprint(original));
  });
});

describe("review comment locations and prompts", () => {
  it("separates old and new line ranges for replacement, addition, deletion, and empty selections", () => {
    expect(reviewCommentLocation(lines)).toEqual({
      oldStart: 10,
      oldEnd: 11,
      newStart: 10,
      newEnd: 11,
    });
    expect(reviewCommentLocation([lines[1]])).toEqual({
      oldStart: 11,
      oldEnd: 11,
      newStart: null,
      newEnd: null,
    });
    expect(reviewCommentLocation([lines[2]])).toEqual({
      oldStart: null,
      oldEnd: null,
      newStart: 11,
      newEnd: 11,
    });
    expect(reviewCommentLocation([])).toEqual({
      oldStart: null,
      oldEnd: null,
      newStart: null,
      newEnd: null,
    });
  });

  it("includes repository, path, side ranges, layer, exact code signs, and the user's note", () => {
    const prompt = formatReviewComments([comment()], translate);
    expect(prompt).toContain('promptIntro {"count":1}');
    expect(prompt).toContain("D:/Repo");
    expect(prompt).toContain("src/file.ts");
    expect(prompt).toContain('promptOldLines {"range":"10–11"}');
    expect(prompt).toContain('promptNewLines {"range":"10–11"}');
    expect(prompt).toContain("panels.review.layer.unstaged");
    expect(prompt).toContain(" function greet() {\n-  return 'old';\n+  return 'new';");
    expect(prompt).toContain("promptComment\n> Please handle empty input.");
    expect(prompt).not.toContain("promptChanged");
    expect(prompt).not.toContain("promptUnavailable");
  });

  it("retains rename and fixed snapshot identities instead of calling a snapshot a live layer", () => {
    const original = comment();
    const note = {
      ...original,
      source: {
        ...original.source,
        change: {
          ...change,
          oldPath: "before.ts",
          snapshot: { before: "old-tree", after: "new-tree" },
        },
      },
    };
    const prompt = formatReviewComments([note], translate);
    expect(prompt).toContain("before.ts");
    expect(prompt).toContain('promptSnapshot {"before":"old-tree","after":"new-tree"}');
    expect(prompt).not.toContain("promptLayer");
  });

  it("keeps deleted and added line numbers on their own side", () => {
    const deleted = formatReviewComments([comment({ lines: [lines[1]] })], translate);
    expect(deleted).toContain('promptOldLines {"range":"11"}');
    expect(deleted).not.toContain("promptNewLines");
    const added = formatReviewComments([comment({ lines: [lines[2]] })], translate);
    expect(added).toContain('promptNewLines {"range":"11"}');
    expect(added).not.toContain("promptOldLines");
  });

  it("separates selections spanning hunks rather than presenting omitted code as adjacent", () => {
    const spanning: GitDiffLine[] = [
      { kind: "context", text: "first hunk", oldLine: 2, newLine: 2 },
      { kind: "del", text: "old", oldLine: 3, newLine: null },
      { kind: "add", text: "new", oldLine: null, newLine: 3 },
      { kind: "context", text: "second hunk", oldLine: 20, newLine: 20 },
    ];
    const prompt = formatReviewComments([comment({ lines: spanning })], translate);
    expect(prompt).toContain("-old\n+new\n@@ promptGap @@\n second hunk");
    expect(prompt.match(/@@ promptGap @@/g)).toHaveLength(1);
  });

  it("detects gaps on either side and preserves Git's no-final-newline marker", () => {
    for (const kind of ["add", "del"] as const) {
      const selected: GitDiffLine[] = [
        {
          kind,
          text: "first",
          oldLine: kind === "del" ? 2 : null,
          newLine: kind === "add" ? 2 : null,
        },
        {
          kind,
          text: "later",
          oldLine: kind === "del" ? 20 : null,
          newLine: kind === "add" ? 20 : null,
          noNewline: true,
        },
      ];
      const prompt = formatReviewComments([comment({ lines: selected })], translate);
      expect(prompt).toContain("@@ promptGap @@");
      expect(prompt).toContain("\\ No newline at end of file");
    }
    expect(formatReviewComments([comment()], translate)).not.toContain("@@ promptGap @@");
  });

  it("uses longer fences for captured Markdown code and inline fences for unusual filenames", () => {
    const ticks = String.fromCharCode(96);
    const original = comment();
    const path = `src/a${ticks.repeat(2)}.ts`;
    const code = `${ticks.repeat(4)}diff`;
    const prompt = formatReviewComments(
      [
        {
          ...original,
          source: { ...original.source, change: { ...change, path } },
          lines: [{ kind: "add", oldLine: null, newLine: 1, text: code }],
        },
      ],
      translate,
    );
    expect(prompt).toContain(`${ticks.repeat(3)} ${path} ${ticks.repeat(3)}`);
    expect(prompt).toContain(`${ticks.repeat(5)}diff\n+${code}\n${ticks.repeat(5)}`);
  });

  it.each(["changed", "unavailable", "unchecked"] as const)(
    "warns about %s source verification",
    (status) => {
      const prompt = formatReviewComments([comment({ status })], translate);
      expect(prompt).toContain(status === "changed" ? "promptChanged" : "promptUnavailable");
    },
  );

  it("returns no task for an empty batch and numbers multiple comments without losing repository identity", () => {
    expect(formatReviewComments([], translate)).toBe("");
    const second = comment({ id: "two", text: "Second note" });
    const prompt = formatReviewComments([comment(), second], translate);
    expect(prompt.match(/promptRepository/g)).toHaveLength(1);
    expect(prompt).toContain('"index":2');
    expect(prompt).toContain("Second note");
  });

  it("quotes every user comment line so Markdown cannot swallow following review sections", () => {
    const ticks = String.fromCharCode(96).repeat(3);
    const text = [
      "Use this example:",
      "",
      "### This heading belongs to the comment",
      `${ticks}ts`,
      "return null;",
    ].join("\n");
    const prompt = formatReviewComments(
      [comment({ text }), comment({ id: "two", text: "Second note" })],
      translate,
    );

    expect(prompt).toContain(
      `promptComment\n> Use this example:\n> \n> ### This heading belongs to the comment\n> ${ticks}ts\n> return null;\n\npromptItem`,
    );
    expect(prompt).toContain("promptComment\n> Second note");
  });

  it("refuses to format empty edits or oversized captured content instead of silently dropping it", () => {
    expect(() => formatReviewComments([comment({ text: "  \n" })], translate)).toThrow(RangeError);
    expect(() => formatReviewComments([comment({ text: "a".repeat(4001) })], translate)).toThrow(
      RangeError,
    );
    expect(() => formatReviewComments([comment({ lines: [] })], translate)).toThrow(RangeError);
    expect(() =>
      formatReviewComments(
        [comment({ lines: [{ ...lines[0], text: "x".repeat(24000) }] })],
        translate,
      ),
    ).toThrow(RangeError);
  });
});
