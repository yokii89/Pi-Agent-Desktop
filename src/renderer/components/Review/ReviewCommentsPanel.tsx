import { ChatText, PaperPlaneTilt, Trash, Warning } from "@phosphor-icons/react";
import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { useCollapseAnimation } from "../../hooks/useCollapseAnimation";
import { useReviewComments } from "../../hooks/useReviewComments";
import { useT } from "../../hooks/useT";
import { gitService } from "../../services/gitService";
import { useComposerStore } from "../../stores/composerStore";
import { reviewCommentDrafts } from "../../stores/reviewCommentDrafts";
import { useUiStore } from "../../stores/uiStore";
import {
  REVIEW_COMMENT_TEXT_LIMIT,
  type ReviewComment,
  reviewCommentLocation,
} from "../../utils/reviewComments";
import {
  type ReviewCommentTransferBatch,
  transferReviewCommentBatch,
} from "../../utils/reviewCommentTransfer";
import {
  type ReviewCommentStatus,
  reviewCommentBatchIsCurrent,
  validateReviewComments,
} from "../../utils/reviewCommentValidation";
import { Button } from "../ui/Button";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { GlideChevron } from "../ui/GlideChevron";
import styles from "./ReviewCommentsPanel.module.css";

interface PendingBatch extends ReviewCommentTransferBatch {
  epoch: number;
}

function lineRange(start: number, end: number | null): string {
  return end !== null && start !== end ? `${start}–${end}` : String(start);
}

/** Saved review notes share one model across docked and floating hosts. */
export function ReviewCommentsPanel() {
  const t = useT();
  const { scope, comments, draftKey, cwd } = useReviewComments();
  const { drafts } = useComposerStore();
  const { navigate, closeReviewWindow, reviewWindowOpen, showToast } = useUiStore();
  const [expanded, setExpanded] = useState(false);
  const collapse = useCollapseAnimation<HTMLDivElement, HTMLDivElement>(expanded);
  const listId = useId();
  const [checking, setChecking] = useState(false);
  const [pending, setPending] = useState<PendingBatch | null>(null);
  const [validated, setValidated] = useState<ReadonlyMap<ReviewComment, ReviewCommentStatus>>(
    new Map(),
  );
  const mountedRef = useRef(false);
  const busyRef = useRef(false);
  const operationRef = useRef(0);
  const ownerRef = useRef({ scope, draftKey, cwd, epoch: 0 });
  if (
    ownerRef.current.scope !== scope ||
    ownerRef.current.draftKey !== draftKey ||
    ownerRef.current.cwd !== cwd
  ) {
    ownerRef.current = { scope, draftKey, cwd, epoch: ownerRef.current.epoch + 1 };
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      operationRef.current += 1;
    };
  }, []);

  // A tab/session change cancels an in-flight read, while the shared drafts remain intact.
  // biome-ignore lint/correctness/useExhaustiveDependencies: ownership is the reset signal
  useEffect(() => {
    operationRef.current += 1;
    busyRef.current = false;
    setChecking(false);
    setPending(null);
    setValidated(new Map());
  }, [scope, draftKey, cwd]);

  const batchIsCurrent = (batch: PendingBatch): boolean => {
    const owner = ownerRef.current;
    return (
      mountedRef.current &&
      batch.epoch === owner.epoch &&
      drafts.bind(batch.draftKey) === batch.target &&
      reviewCommentBatchIsCurrent(batch, {
        scope: owner.scope,
        draftKey: owner.draftKey,
        comments: reviewCommentDrafts.get(owner.scope),
      })
    );
  };

  const transfer = (batch: PendingBatch, confirmed = false): void => {
    if (!batchIsCurrent(batch)) {
      setPending(null);
      showToast(t("ui.review.comments.targetChanged"));
      return;
    }
    try {
      const result = transferReviewCommentBatch(batch, {
        scope: ownerRef.current.scope,
        draftKey: ownerRef.current.draftKey,
        drafts,
        comments: reviewCommentDrafts,
        t,
        allowStale: confirmed,
      });
      if (result === "needsConfirmation") {
        setPending(batch);
        return;
      }
      setPending(null);
      if (result === "changed") {
        showToast(t("ui.review.comments.targetChanged"));
        return;
      }
      setValidated(new Map());
      navigate("session");
      if (reviewWindowOpen) closeReviewWindow();
      showToast(t("ui.review.comments.added", { count: batch.comments.length }));
    } catch {
      setPending(null);
      showToast(t("ui.review.comments.transferFailed"));
    }
  };

  const startTransfer = async (): Promise<void> => {
    if (busyRef.current || pending || !scope || !comments.length) return;
    if (comments.some((comment) => !comment.text.trim())) return;
    const batch: PendingBatch = {
      scope,
      draftKey,
      comments: [...comments],
      target: drafts.bind(draftKey),
      epoch: ownerRef.current.epoch,
      statuses: new Map(),
    };
    const operation = ++operationRef.current;
    busyRef.current = true;
    setChecking(true);
    try {
      batch.statuses = await validateReviewComments(batch.comments, gitService);
      if (operation !== operationRef.current || !batchIsCurrent(batch)) {
        if (mountedRef.current && operation === operationRef.current) {
          showToast(t("ui.review.comments.targetChanged"));
        }
        return;
      }
      setValidated(
        new Map(
          batch.comments.map((comment) => [
            comment,
            batch.statuses.get(comment.id) ?? "unavailable",
          ]),
        ),
      );
      if (batch.comments.some((comment) => batch.statuses.get(comment.id) !== "current")) {
        setPending(batch);
      } else {
        transfer(batch);
      }
    } catch {
      if (mountedRef.current && operation === operationRef.current) {
        showToast(t("ui.review.comments.transferFailed"));
      }
    } finally {
      if (mountedRef.current && operation === operationRef.current) {
        busyRef.current = false;
        setChecking(false);
      }
    }
  };

  if (!comments.length) return null;
  const editingDisabled = checking || pending !== null;
  const hasBlank = comments.some((comment) => !comment.text.trim());
  const warnings = pending?.comments.filter(
    (comment) => pending.statuses.get(comment.id) !== "current",
  );

  return (
    <section className={styles.panel} aria-label={t("ui.review.comments.title")}>
      <div className={styles.header}>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((value) => !value)}
          style={{ "--gs-chev": expanded ? "180deg" : "0deg" } as CSSProperties}
        >
          <ChatText size={16} weight="regular" />
          <span>{t("ui.review.comments.count", { count: comments.length })}</span>
          <GlideChevron />
        </button>
        <Button
          className={styles.transfer}
          disabled={editingDisabled || hasBlank}
          title={hasBlank ? t("ui.review.comments.emptyText") : undefined}
          onClick={() => void startTransfer()}
        >
          <PaperPlaneTilt size={16} weight="regular" />
          {t(checking ? "ui.review.comments.checking" : "ui.review.comments.transfer")}
        </Button>
      </div>
      {collapse.rendered && (
        <div ref={collapse.ref} id={listId}>
          <div ref={collapse.innerRef} className={styles.list}>
            <p className={styles.hint}>{t("ui.review.comments.draftHint")}</p>
            {comments.map((comment, index) => {
              const location = reviewCommentLocation(comment.lines);
              const status = validated.get(comment) ?? comment.status;
              return (
                <div key={comment.id} className={styles.comment}>
                  <div className={styles.commentHeader}>
                    <span className={styles.path} title={comment.source.change.path}>
                      {comment.source.change.path}
                    </span>
                    <button
                      type="button"
                      className={styles.remove}
                      disabled={editingDisabled}
                      title={t("ui.review.comments.remove")}
                      aria-label={t("ui.review.comments.removeItem", { index: index + 1 })}
                      onClick={() => reviewCommentDrafts.remove(scope, comment.id)}
                    >
                      <Trash size={16} weight="regular" />
                    </button>
                  </div>
                  <div className={styles.location}>
                    <span>
                      {comment.source.change.snapshot
                        ? t("ui.review.comments.snapshot")
                        : t(`panels.review.layer.${comment.source.change.layer}`)}
                    </span>
                    {location.oldStart !== null && (
                      <span>
                        {t("ui.review.comments.oldLines", {
                          range: lineRange(location.oldStart, location.oldEnd),
                        })}
                      </span>
                    )}
                    {location.newStart !== null && (
                      <span>
                        {t("ui.review.comments.newLines", {
                          range: lineRange(location.newStart, location.newEnd),
                        })}
                      </span>
                    )}
                  </div>
                  <textarea
                    className={styles.input}
                    value={comment.text}
                    maxLength={REVIEW_COMMENT_TEXT_LIMIT}
                    rows={2}
                    disabled={editingDisabled}
                    aria-label={t("ui.review.comments.editItem", { index: index + 1 })}
                    onChange={(event) =>
                      reviewCommentDrafts.update(scope, comment.id, event.target.value)
                    }
                  />
                  {!comment.text.trim() && (
                    <p className={styles.warning}>{t("ui.review.comments.emptyText")}</p>
                  )}
                  {(status === "changed" || status === "unavailable") && (
                    <p className={styles.warning} role="status">
                      <Warning size={16} weight="regular" />
                      {t(`ui.review.comments.${status}`)}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={pending !== null}
        nested={reviewWindowOpen}
        title={t("ui.review.comments.confirmTitle")}
        message={
          <>
            <p>{t("ui.review.comments.confirmMessage", { count: warnings?.length ?? 0 })}</p>
            <ul className={styles.warningList}>
              {warnings?.map((comment) => (
                <li key={comment.id}>
                  <span>{comment.source.change.path}</span>
                  {" · "}
                  {t(
                    `ui.review.comments.${pending?.statuses.get(comment.id) === "changed" ? "changed" : "unavailable"}`,
                  )}
                </li>
              ))}
            </ul>
          </>
        }
        confirmLabel={t("ui.review.comments.confirmTransfer")}
        onConfirm={() => {
          if (pending) transfer(pending, true);
        }}
        onCancel={() => setPending(null)}
      />
    </section>
  );
}
