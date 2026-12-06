import type { GitDiffLine } from "../../shared/ipc";
import {
  REVIEW_COMMENT_EXCERPT_LIMIT,
  REVIEW_COMMENT_LINE_LIMIT,
  REVIEW_COMMENT_TEXT_LIMIT,
  type ReviewCommentSource,
} from "../utils/reviewComments";
import { ReviewCommentValidationError } from "./reviewCommentDrafts";

export interface ReviewCommentEditorDraft {
  readonly source: ReviewCommentSource;
  readonly lines: readonly GitDiffLine[];
  readonly text: string;
}

/** Keep unfinished notes outside the selected-file subtree so Git refreshes cannot discard typing. */
export class ReviewCommentEditors {
  private readonly drafts = new Map<string, ReviewCommentEditorDraft>();
  private readonly listeners = new Set<() => void>();

  get(scope: string | null): ReviewCommentEditorDraft | null {
    return (scope && this.drafts.get(scope)) || null;
  }

  /** Opening another selection cannot replace a note that has not been saved or cancelled. */
  open(scope: string, source: ReviewCommentSource, lines: readonly GitDiffLine[]): boolean {
    if (this.drafts.has(scope)) return false;
    if (!scope || !source.cwd.trim() || !source.repoRoot.trim()) {
      throw new ReviewCommentValidationError("scope");
    }
    if (!lines.length || lines.length > REVIEW_COMMENT_LINE_LIMIT) {
      throw new ReviewCommentValidationError("lines");
    }
    if (
      lines.reduce((length, line) => length + line.text.length + 2, 0) >
      REVIEW_COMMENT_EXCERPT_LIMIT
    ) {
      throw new ReviewCommentValidationError("excerpt");
    }
    this.drafts.set(scope, {
      source: {
        ...source,
        change: {
          ...source.change,
          ...(source.change.snapshot ? { snapshot: { ...source.change.snapshot } } : {}),
        },
      },
      lines: lines.map((line) => ({ ...line })),
      text: "",
    });
    this.emit();
    return true;
  }

  /** Empty intermediate input is valid, and whitespace remains exactly as typed. */
  update(scope: string | null, text: string): void {
    const current = this.get(scope);
    if (!scope || !current || current.text === text) return;
    if (text.length > REVIEW_COMMENT_TEXT_LIMIT) throw new ReviewCommentValidationError("text");
    this.drafts.set(scope, { ...current, text });
    this.emit();
  }

  /** A delayed completion cannot dismiss a newer selection or later edits. */
  close(scope: string | null, expectedDraft?: ReviewCommentEditorDraft): void {
    if (!scope) return;
    const current = this.get(scope);
    if (!current || (expectedDraft && current !== expectedDraft)) return;
    this.drafts.delete(scope);
    this.emit();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

export const reviewCommentEditors = new ReviewCommentEditors();
