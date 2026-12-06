import { ChatText, CircleNotch, GitDiff, GitMerge } from "@phosphor-icons/react";
import { type RefObject, useCallback, useEffect, useState } from "react";
import type { GitChange, GitDiffLine, GitFileDiff } from "../../../shared/ipc";
import { useReviewCommentTarget } from "../../hooks/useReviewComments";
import { useT } from "../../hooks/useT";
import { gitService } from "../../services/gitService";
import { reviewCommentDrafts } from "../../stores/reviewCommentDrafts";
import { reviewCommentEditors } from "../../stores/reviewCommentEditors";
import { useReviewStore } from "../../stores/reviewStore";
import { useUiStore } from "../../stores/uiStore";
import {
  createReviewCommentSource,
  REVIEW_COMMENT_EXCERPT_LIMIT,
  REVIEW_COMMENT_LIMIT,
  REVIEW_COMMENT_LINE_LIMIT,
  reviewDiffFingerprint,
} from "../../utils/reviewComments";
import { type ReviewDiffCache, reviewDiffKey } from "../../utils/reviewDiffCache";
import { DiffView } from "./DiffView";
import styles from "./FileDiffInline.module.css";

interface DiffState {
  key: string;
  loading: boolean;
  diff: GitFileDiff | null;
  error: string | null;
}

/** 无变化的轮询保留正文身份，避免每次保鲜都撤掉正在操作的选区菜单。 */
function loadedDiffState(current: DiffState, key: string, diff: GitFileDiff): DiffState {
  if (
    current.key === key &&
    current.diff &&
    !current.loading &&
    !current.error &&
    reviewDiffFingerprint(current.diff) === reviewDiffFingerprint(diff)
  )
    return current;
  return { key, loading: false, diff, error: null };
}

function fileName(repoPath: string): string {
  return repoPath.split("/").at(-1) ?? repoPath;
}

/**
 * 按需拉取并渲染单文件 Diff（docs/审查页面ui 图 3）。
 * 缓存由调用方（审查浮窗 ChangesPane）持有；刷新时保留已读 Diff 并在后台对账文件内容。
 */
export function FileDiffInline({
  change,
  cache,
}: {
  change: GitChange;
  cache: RefObject<ReviewDiffCache>;
}) {
  const t = useT();
  const { cwd, repoRoot } = useReviewStore();
  const { scope } = useReviewCommentTarget();
  const { showToast } = useUiStore();
  const [state, setState] = useState<DiffState>({
    key: "",
    loading: false,
    diff: null,
    error: null,
  });
  const currentKey = cwd ? reviewDiffKey(repoRoot ?? cwd, change) : "";
  useEffect(() => {
    if (!cwd) {
      setState({ key: "", loading: false, diff: null, error: null });
      return;
    }
    // 普通文件轮询复用同一个键；请求令牌保证缓存和界面都只接收有效结果。
    const key = reviewDiffKey(repoRoot ?? cwd, change);
    const diffCache = cache.current;
    const request = diffCache.begin(key);
    const cached = diffCache.get(key);
    if (cached) {
      if (cached.ok) setState((current) => loadedDiffState(current, key, cached.diff));
      else setState({ key, loading: false, diff: null, error: cached.error });
    } else {
      setState({ key, loading: true, diff: null, error: null });
    }
    gitService
      .diff({
        cwd,
        path: change.path,
        oldPath: change.oldPath,
        layer: change.layer,
        snapshot: change.snapshot,
      })
      .then((diff) => {
        if (request.settle({ ok: true, diff })) {
          setState((current) => loadedDiffState(current, key, diff));
        }
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        if (request.settle({ ok: false, error: message })) {
          setState({ key, loading: false, diff: null, error: message });
        }
      });
    return request.cancel;
  }, [change, cwd, cache, repoRoot]);

  const addComment = useCallback(
    (lines: GitDiffLine[]): void => {
      if (!scope || !cwd || !repoRoot || !state.diff || state.key !== currentKey) return;
      const currentLines = new Set(state.diff.hunks.flatMap((hunk) => hunk.lines));
      if (lines.some((line) => !currentLines.has(line))) {
        showToast(t("ui.review.comments.selectionChanged"));
        return;
      }
      if (reviewCommentDrafts.get(scope).length >= REVIEW_COMMENT_LIMIT) {
        showToast(t("ui.review.comments.limit", { count: REVIEW_COMMENT_LIMIT }));
        return;
      }
      if (
        lines.length === 0 ||
        lines.length > REVIEW_COMMENT_LINE_LIMIT ||
        lines.reduce((size, line) => size + line.text.length + 2, 0) > REVIEW_COMMENT_EXCERPT_LIMIT
      ) {
        showToast(t("ui.review.comments.selectionTooLarge", { count: REVIEW_COMMENT_LINE_LIMIT }));
        return;
      }
      reviewCommentEditors.open(
        scope,
        createReviewCommentSource(cwd, repoRoot, change, state.diff),
        lines,
      );
    },
    [scope, cwd, repoRoot, state, currentKey, change, showToast, t],
  );

  if (state.loading || state.key !== currentKey) {
    return (
      <div className={styles.wrap}>
        <div className={styles.notice}>
          <CircleNotch size={16} weight="regular" className={styles.spin} />
          <span>{t("ui.review.loadingDiff")}</span>
        </div>
      </div>
    );
  }

  if (state.error) {
    return (
      <div className={styles.wrap}>
        <div className={styles.notice}>
          <span>{t("ui.review.diffFailed")}</span>
          <span className={styles.noticeHint}>{state.error}</span>
        </div>
      </div>
    );
  }

  if (state.diff?.binary) {
    return (
      <div className={styles.wrap}>
        <div className={styles.notice}>
          <GitDiff size={16} weight="regular" />
          <span>{t("ui.review.binaryChanged")}</span>
          <span className={styles.noticeHint}>{fileName(change.path)}</span>
        </div>
      </div>
    );
  }

  if (state.diff?.conflicted) {
    return (
      <div className={styles.wrap}>
        <div className={styles.notice}>
          <GitMerge size={16} weight="regular" />
          <span>{t("ui.review.hasConflicts")}</span>
          <span className={styles.noticeHint}>{t("ui.review.resolveInTerminal")}</span>
        </div>
      </div>
    );
  }

  if (state.diff && state.diff.hunks.length > 0) {
    return (
      <div className={styles.wrap}>
        <div className={styles.commentHint}>
          <ChatText size={16} weight="regular" />
          <span>{t("ui.review.comments.selectionHint")}</span>
        </div>
        <div className={styles.scroll}>
          <DiffView
            hunks={state.diff.hunks}
            filePath={change.path}
            onComment={scope ? addComment : undefined}
          />
        </div>
        {state.diff.truncated && <p className={styles.truncated}>{t("ui.review.truncated")}</p>}
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.notice}>
        <span>{t("ui.review.noContentDiff")}</span>
        <span className={styles.noticeHint}>
          {change.oldPath ? t("ui.review.pathOnly") : t("ui.review.noChangeInLayer")}
        </span>
      </div>
    </div>
  );
}
