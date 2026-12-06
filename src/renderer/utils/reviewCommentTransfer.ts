import type { TranslateFn } from "../../shared/i18n/types";
import type { ComposerDraftHandle, ComposerDraftStore } from "../stores/composerDrafts";
import type { ReviewCommentDrafts } from "../stores/reviewCommentDrafts";
import { formatReviewComments } from "./reviewComments";
import {
  type ReviewCommentBatch,
  type ReviewCommentStatus,
  reviewCommentBatchIsCurrent,
} from "./reviewCommentValidation";

export interface ReviewCommentTransferBatch extends ReviewCommentBatch {
  target: ComposerDraftHandle;
  statuses: ReadonlyMap<string, ReviewCommentStatus>;
}

export interface ReviewCommentTransferContext {
  scope: string | null;
  draftKey: string;
  drafts: ComposerDraftStore;
  comments: ReviewCommentDrafts;
  t: TranslateFn;
  /** Only the explicit stale-source confirmation may enable this. */
  allowStale?: boolean;
}

/** Append to the captured draft exactly once; never submit prompts or overwrite draft contents. */
export function transferReviewCommentBatch(
  batch: ReviewCommentTransferBatch,
  context: ReviewCommentTransferContext,
): "transferred" | "changed" | "needsConfirmation" {
  if (
    !reviewCommentBatchIsCurrent(batch, {
      scope: context.scope,
      draftKey: context.draftKey,
      comments: context.comments.get(context.scope),
    }) ||
    context.drafts.bind(batch.draftKey) !== batch.target
  ) {
    return "changed";
  }
  if (
    !context.allowStale &&
    batch.comments.some((comment) => batch.statuses.get(comment.id) !== "current")
  ) {
    return "needsConfirmation";
  }
  // Format first: any invalid text leaves both real stores intact for correction.
  const text = formatReviewComments(
    batch.comments.map((comment) => ({
      ...comment,
      status: batch.statuses.get(comment.id) ?? "unavailable",
    })),
    context.t,
  );
  if (!text.trim()) return "changed";
  batch.target.enqueue({ kind: "text", text });
  context.comments.clearTransferred(batch.scope, batch.comments);
  return "transferred";
}
