import { X } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { useT } from "../../hooks/useT";
import { reviewCommentDrafts } from "../../stores/reviewCommentDrafts";
import {
  type ReviewCommentEditorDraft,
  reviewCommentEditors,
} from "../../stores/reviewCommentEditors";
import { REVIEW_COMMENT_TEXT_LIMIT, reviewCommentLocation } from "../../utils/reviewComments";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { Modal } from "../ui/Modal";
import styles from "./DiffCommentEditor.module.css";

interface DiffCommentEditorProps {
  scope: string;
  draft: ReviewCommentEditorDraft;
  onClose: () => void;
}

/** 新建时保留采集到的原始片段，后台刷新不得把批注悄悄移到新代码上。 */
export function DiffCommentEditor({ scope, draft, onClose }: DiffCommentEditorProps) {
  const t = useT();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const { source, lines, text } = draft;
  const [error, setError] = useState(false);
  const location = reviewCommentLocation(lines);
  const excerpt = lines
    .map((line) => `${line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}${line.text}`)
    .join("\n");

  const save = (): void => {
    if (!text.trim()) return;
    try {
      reviewCommentDrafts.add(scope, source, lines, text);
      onClose();
    } catch {
      setError(true);
    }
  };

  return (
    <Modal
      open
      nested
      ariaLabel={t("ui.review.comments.add")}
      panelClassName={styles.panel}
      initialFocusRef={inputRef}
      onClose={onClose}
    >
      <div className={styles.body}>
        <div className={styles.header}>
          <h2 className={styles.title}>{t("ui.review.comments.add")}</h2>
          <IconButton title={t("common.close")} onClick={onClose}>
            <X size={20} weight="regular" />
          </IconButton>
        </div>
        <p className={styles.path} data-selectable-text="">
          {source.change.path}
        </p>
        <p className={styles.location}>
          {location.oldStart !== null &&
            t("ui.review.comments.oldRange", {
              start: location.oldStart,
              end: location.oldEnd ?? location.oldStart,
            })}
          {location.oldStart !== null && location.newStart !== null && " · "}
          {location.newStart !== null &&
            t("ui.review.comments.newRange", {
              start: location.newStart,
              end: location.newEnd ?? location.newStart,
            })}
        </p>
        <pre className={styles.excerpt} data-selectable-text="">
          <code>{excerpt}</code>
        </pre>
        <textarea
          ref={inputRef}
          aria-label={t("ui.review.comments.editorLabel")}
          className={styles.input}
          rows={4}
          maxLength={REVIEW_COMMENT_TEXT_LIMIT}
          value={text}
          placeholder={t("ui.review.comments.placeholder")}
          onChange={(event) => {
            reviewCommentEditors.update(scope, event.target.value);
            setError(false);
          }}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.ctrlKey || event.metaKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              save();
            }
          }}
        />
        {error && (
          <p className={styles.error} role="alert">
            {t("ui.review.comments.saveFailed")}
          </p>
        )}
        <div className={styles.actions}>
          <kbd className={styles.shortcut}>Ctrl+Enter</kbd>
          <Button variant="primary" disabled={!text.trim()} onClick={save}>
            {t("ui.review.comments.save")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
