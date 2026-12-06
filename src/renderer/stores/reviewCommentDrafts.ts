import type { GitDiffLine } from "../../shared/ipc";
import {
  REVIEW_COMMENT_EXCERPT_LIMIT,
  REVIEW_COMMENT_LIMIT,
  REVIEW_COMMENT_LINE_LIMIT,
  REVIEW_COMMENT_TEXT_LIMIT,
  type ReviewComment,
  type ReviewCommentSource,
} from "../utils/reviewComments";

const EMPTY_COMMENTS: readonly ReviewComment[] = Object.freeze([]);

export type ReviewCommentValidationCode = "scope" | "text" | "lines" | "excerpt" | "limit";

/** UI maps the code to translated guidance, rather than displaying diagnostic exceptions directly. */
export class ReviewCommentValidationError extends Error {
  constructor(readonly code: ReviewCommentValidationCode) {
    super(`Invalid review comment: ${code}`);
    this.name = "ReviewCommentValidationError";
  }
}

function validateText(text: string): string {
  if (!text.trim() || text.length > REVIEW_COMMENT_TEXT_LIMIT) {
    throw new ReviewCommentValidationError("text");
  }
  return text.trim();
}

function copySource(source: ReviewCommentSource): ReviewCommentSource {
  return {
    ...source,
    change: {
      ...source.change,
      ...(source.change.snapshot ? { snapshot: { ...source.change.snapshot } } : {}),
    },
  };
}

/** Memory-only drafts survive tab/host remounts; each repository and composer pair stays isolated. */
export class ReviewCommentDrafts {
  private readonly drafts = new Map<string, readonly ReviewComment[]>();
  private readonly listeners = new Set<() => void>();
  private sequence = 0;

  get(scope: string | null): readonly ReviewComment[] {
    return (scope && this.drafts.get(scope)) || EMPTY_COMMENTS;
  }

  add(
    scope: string | null,
    source: ReviewCommentSource,
    lines: readonly GitDiffLine[],
    text: string,
  ): ReviewComment {
    if (!scope || !source.cwd.trim() || !source.repoRoot.trim()) {
      throw new ReviewCommentValidationError("scope");
    }
    const validated = validateText(text);
    if (!lines.length || lines.length > REVIEW_COMMENT_LINE_LIMIT) {
      throw new ReviewCommentValidationError("lines");
    }
    if (
      lines.reduce((length, line) => length + line.text.length + 2, 0) >
      REVIEW_COMMENT_EXCERPT_LIMIT
    ) {
      throw new ReviewCommentValidationError("excerpt");
    }
    const current = this.get(scope);
    if (current.length >= REVIEW_COMMENT_LIMIT) throw new ReviewCommentValidationError("limit");
    const comment: ReviewComment = {
      id: `review-comment-${++this.sequence}`,
      source: copySource(source),
      lines: lines.map((line) => ({ ...line })),
      text: validated,
      status: "unchecked",
    };
    this.write(scope, [...current, comment]);
    return comment;
  }

  update(scope: string | null, id: string, text: string): boolean {
    if (!scope) return false;
    const current = this.get(scope);
    if (!current.some((comment) => comment.id === id)) return false;
    // An editor must be able to delete all text temporarily without losing the pending note.
    if (text.length > REVIEW_COMMENT_TEXT_LIMIT) throw new ReviewCommentValidationError("text");
    if (current.find((comment) => comment.id === id)?.text === text) return true;
    this.write(
      scope,
      current.map((comment) => (comment.id === id ? { ...comment, text } : comment)),
    );
    return true;
  }

  remove(scope: string | null, id: string): void {
    if (!scope) return;
    const current = this.get(scope);
    const next = current.filter((comment) => comment.id !== id);
    if (next.length !== current.length) this.write(scope, next);
  }

  /** Validation responses cannot overwrite a comment edited or removed while Git was reading. */
  setStatus(
    scope: string | null,
    id: string,
    expectedComment: ReviewComment,
    status: ReviewComment["status"],
  ): void {
    if (!scope) return;
    const current = this.get(scope);
    if (!current.some((comment) => comment.id === id && comment === expectedComment)) return;
    if (expectedComment.status === status) return;
    this.write(
      scope,
      current.map((comment) => (comment === expectedComment ? { ...comment, status } : comment)),
    );
  }

  /** Transfer removes exactly the captured objects, preserving later edits and additions. */
  clearTransferred(scope: string | null, submitted: readonly ReviewComment[]): void {
    if (!scope || !submitted.length) return;
    const submittedSet = new Set(submitted);
    const current = this.get(scope);
    const next = current.filter((comment) => !submittedSet.has(comment));
    if (next.length !== current.length) this.write(scope, next);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private write(scope: string, comments: readonly ReviewComment[]): void {
    if (comments.length) this.drafts.set(scope, comments);
    else this.drafts.delete(scope);
    for (const listener of this.listeners) listener();
  }
}

export const reviewCommentDrafts = new ReviewCommentDrafts();
