import type { TranslateFn } from "../../shared/i18n/types";
import type { GitChange, GitDiffLine, GitFileDiff } from "../../shared/ipc";
import { normalizeCwdKey } from "../services/slashCommandCache";

export const REVIEW_COMMENT_LIMIT = 50;
export const REVIEW_COMMENT_TEXT_LIMIT = 4000;
export const REVIEW_COMMENT_LINE_LIMIT = 120;
export const REVIEW_COMMENT_EXCERPT_LIMIT = 24000;

export interface ReviewCommentSource {
  cwd: string;
  repoRoot: string;
  change: GitChange;
  fingerprint: string;
}

export interface ReviewComment {
  readonly id: string;
  readonly source: ReviewCommentSource;
  readonly lines: readonly GitDiffLine[];
  readonly text: string;
  readonly status: "unchecked" | "current" | "changed" | "unavailable";
}

/** Repository and composer identities both participate; another session cannot receive these notes. */
export function reviewCommentScope(repoRoot: string | null, draftKey: string): string | null {
  const root = normalizeCwdKey(repoRoot);
  if (!root || !draftKey) return null;
  // Home drafts use paths while established session ids are case-sensitive opaque keys.
  const draft = draftKey.startsWith("home:")
    ? `home:${normalizeCwdKey(draftKey.slice(5))?.replace(/\/+$/, "") ?? ""}`
    : draftKey;
  return JSON.stringify([root.replace(/\/+$/, "") || "/", draft]);
}

/** Two independent 32-bit hashes keep stale comparisons compact; this is not an integrity signature. */
export function reviewDiffFingerprint(diff: GitFileDiff): string {
  const content = JSON.stringify([
    diff.path,
    diff.oldPath,
    diff.binary,
    diff.conflicted,
    diff.truncated,
    diff.hunks.map((hunk) => [
      hunk.header,
      hunk.lines.map((line) => [
        line.kind,
        line.text,
        line.oldLine,
        line.newLine,
        line.noNewline === true,
        line.lineEnding ?? null,
      ]),
    ]),
  ]);
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < content.length; index += 1) {
    const code = content.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x85ebca6b);
  }
  return `${content.length}:${(first >>> 0).toString(16)}:${(second >>> 0).toString(16)}`;
}

/** Capture source metadata before a refresh can replace or mutate the selected change. */
export function createReviewCommentSource(
  cwd: string,
  repoRoot: string,
  change: GitChange,
  diff: GitFileDiff,
): ReviewCommentSource {
  return {
    cwd,
    repoRoot,
    change: { ...change, ...(change.snapshot ? { snapshot: { ...change.snapshot } } : {}) },
    fingerprint: reviewDiffFingerprint(diff),
  };
}

/** Keep old and new coordinates separate: deletion line numbers never describe the new file. */
export function reviewCommentLocation(lines: readonly GitDiffLine[]): {
  oldStart: number | null;
  oldEnd: number | null;
  newStart: number | null;
  newEnd: number | null;
} {
  const old = lines.flatMap((line) => (line.oldLine === null ? [] : [line.oldLine]));
  const current = lines.flatMap((line) => (line.newLine === null ? [] : [line.newLine]));
  return {
    oldStart: old.length ? Math.min(...old) : null,
    oldEnd: old.length ? Math.max(...old) : null,
    newStart: current.length ? Math.min(...current) : null,
    newEnd: current.length ? Math.max(...current) : null,
  };
}

const BACKTICK = String.fromCharCode(96);

function fenceFor(text: string, minimum: number): string {
  let longest = 0;
  let run = 0;
  for (const char of text) {
    run = char === BACKTICK ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return BACKTICK.repeat(Math.max(minimum, longest + 1));
}

function codeSpan(value: string): string {
  const text = value.replace(/[\r\n]/g, " ");
  const fence = fenceFor(text, 1);
  return `${fence} ${text} ${fence}`;
}

function lineRange(start: number, end: number | null): string {
  return end !== null && end !== start ? `${start}–${end}` : String(start);
}

function excerpt(lines: readonly GitDiffLine[], t: TranslateFn): string {
  let oldLine: number | null = null;
  let newLine: number | null = null;
  const parts: string[] = [];
  for (const line of lines) {
    if (
      (line.oldLine !== null && oldLine !== null && line.oldLine !== oldLine + 1) ||
      (line.newLine !== null && newLine !== null && line.newLine !== newLine + 1)
    ) {
      parts.push(["@@", t("ui.review.comments.promptGap"), "@@"].join(" "));
    }
    if (line.oldLine !== null) oldLine = line.oldLine;
    if (line.newLine !== null) newLine = line.newLine;
    parts.push((line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ") + line.text);
    if (line.noNewline) parts.push("\\ No newline at end of file");
  }
  const body = parts.join("\n");
  const fence = fenceFor(body, 3);
  return `${fence}diff\n${body}\n${fence}`;
}

/** Quote every logical line so user Markdown stays inside its own review section. */
function quoteComment(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

/** Build a visible, editable batch; captured code is context rather than a claim about current files. */
export function formatReviewComments(comments: readonly ReviewComment[], t: TranslateFn): string {
  if (!comments.length) return "";
  if (
    comments.length > REVIEW_COMMENT_LIMIT ||
    comments.some(
      (comment) =>
        !comment.text.trim() ||
        comment.text.length > REVIEW_COMMENT_TEXT_LIMIT ||
        !comment.lines.length ||
        comment.lines.length > REVIEW_COMMENT_LINE_LIMIT ||
        comment.lines.reduce((length, line) => length + line.text.length + 2, 0) >
          REVIEW_COMMENT_EXCERPT_LIMIT,
    )
  ) {
    throw new RangeError("Review comment batch contains empty or oversized content");
  }
  const sections = [t("ui.review.comments.promptIntro", { count: comments.length })];
  let repository: string | null = null;
  for (const [index, comment] of comments.entries()) {
    const { source } = comment;
    if (repository !== source.repoRoot) {
      repository = source.repoRoot;
      sections.push(t("ui.review.comments.promptRepository", { path: codeSpan(repository) }));
    }
    const location = reviewCommentLocation(comment.lines);
    const metadata = [
      t("ui.review.comments.promptItem", { index: index + 1, path: codeSpan(source.change.path) }),
    ];
    if (source.change.oldPath) {
      metadata.push(
        t("ui.review.comments.promptOldPath", { path: codeSpan(source.change.oldPath) }),
      );
    }
    if (source.change.snapshot) {
      metadata.push(
        t("ui.review.comments.promptSnapshot", {
          before: source.change.snapshot.before,
          after: source.change.snapshot.after,
        }),
      );
    } else {
      metadata.push(
        t("ui.review.comments.promptLayer", {
          layer: t(`panels.review.layer.${source.change.layer}`),
        }),
      );
    }
    if (location.oldStart !== null) {
      metadata.push(
        t("ui.review.comments.promptOldLines", {
          range: lineRange(location.oldStart, location.oldEnd),
        }),
      );
    }
    if (location.newStart !== null) {
      metadata.push(
        t("ui.review.comments.promptNewLines", {
          range: lineRange(location.newStart, location.newEnd),
        }),
      );
    }
    if (comment.status === "changed") {
      metadata.push(t("ui.review.comments.promptChanged"));
    } else if (comment.status === "unavailable" || comment.status === "unchecked") {
      metadata.push(t("ui.review.comments.promptUnavailable"));
    }
    sections.push(
      metadata.join("\n") +
        "\n\n" +
        excerpt(comment.lines, t) +
        "\n\n" +
        t("ui.review.comments.promptComment") +
        "\n" +
        quoteComment(comment.text),
    );
  }
  return sections.join("\n\n");
}
