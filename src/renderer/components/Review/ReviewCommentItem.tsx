import { Trash, Warning } from "@phosphor-icons/react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../hooks/useT";
import { reviewCommentDrafts } from "../../stores/reviewCommentDrafts";
import {
  REVIEW_COMMENT_TEXT_LIMIT,
  type ReviewComment,
  reviewCommentLocation,
} from "../../utils/reviewComments";
import { IconButton } from "../ui/IconButton";
import styles from "./ReviewCommentItem.module.css";

interface ReviewCommentItemProps {
  scope: string | null;
  comment: ReviewComment;
  index: number;
  disabled: boolean;
  status: ReviewComment["status"];
}

function lineRange(start: number, end: number | null): string {
  return end !== null && start !== end ? `${String(start)}–${end}` : String(start);
}

/** Editing writes through to the shared draft so collapsing or switching hosts keeps every change. */
export function ReviewCommentItem({
  scope,
  comment,
  index,
  disabled,
  status,
}: ReviewCommentItemProps) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const textId = useId();
  const location = reviewCommentLocation(comment.lines);
  const layer = comment.source.change.snapshot
    ? t("ui.review.comments.snapshot")
    : t(`panels.review.layer.${comment.source.change.layer}`);
  const ranges = [
    location.oldStart !== null
      ? t("ui.review.comments.oldLines", {
          range: lineRange(location.oldStart, location.oldEnd),
        })
      : null,
    location.newStart !== null
      ? t("ui.review.comments.newLines", {
          range: lineRange(location.newStart, location.newEnd),
        })
      : null,
  ].filter(Boolean);

  useLayoutEffect(() => {
    if (editing) inputRef.current?.focus();
    else if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      bodyRef.current?.focus();
    }
  }, [editing]);

  return (
    <div className={styles.item}>
      <div className={styles.header}>
        <div className={styles.metadata}>
          <span className={styles.path} title={comment.source.change.path}>
            {comment.source.change.path}
          </span>
          <span className={styles.location}>{ranges.join(" · ")}</span>
          <span className={styles.layer}>{layer}</span>
        </div>
        <IconButton
          className={styles.remove}
          disabled={disabled}
          title={t("ui.review.comments.removeItem", { index: index + 1 })}
          onClick={() => reviewCommentDrafts.remove(scope, comment.id)}
        >
          <Trash size={16} weight="regular" />
        </IconButton>
      </div>
      {editing ? (
        <textarea
          ref={inputRef}
          className={styles.input}
          value={comment.text}
          maxLength={REVIEW_COMMENT_TEXT_LIMIT}
          rows={2}
          disabled={disabled}
          aria-label={t("ui.review.comments.editItem", { index: index + 1 })}
          onChange={(event) => reviewCommentDrafts.update(scope, comment.id, event.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.ctrlKey || event.metaKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              restoreFocusRef.current = true;
              setEditing(false);
            }
          }}
        />
      ) : (
        <button
          ref={bodyRef}
          type="button"
          className={styles.body}
          disabled={disabled}
          title={t("ui.review.comments.editItem", { index: index + 1 })}
          aria-label={t("ui.review.comments.editItem", { index: index + 1 })}
          aria-describedby={textId}
          data-selectable-text=""
          onClick={(event) => {
            // Dragging to copy the note should keep its readable text in place.
            const selection = event.currentTarget.ownerDocument.getSelection();
            if (
              selection &&
              !selection.isCollapsed &&
              selection.anchorNode &&
              event.currentTarget.contains(selection.anchorNode)
            )
              return;
            setEditing(true);
          }}
        >
          <span id={textId}>
            {comment.text.trim() ? comment.text : t("ui.review.comments.emptyText")}
          </span>
        </button>
      )}
      {editing && !comment.text.trim() && (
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
}
