import { CircleNotch, GitDiff, GitMerge } from "@phosphor-icons/react";
import { type RefObject, useEffect, useState } from "react";
import type { GitChange, GitFileDiff } from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { gitService } from "../../services/gitService";
import { useReviewStore } from "../../stores/reviewStore";
import { type ReviewDiffCache, reviewDiffKey } from "../../utils/reviewDiffCache";
import { DiffView } from "./DiffView";
import styles from "./FileDiffInline.module.css";

interface DiffState {
  loading: boolean;
  diff: GitFileDiff | null;
  error: string | null;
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
  const [state, setState] = useState<DiffState>({ loading: false, diff: null, error: null });
  useEffect(() => {
    if (!cwd) {
      setState({ loading: false, diff: null, error: null });
      return;
    }
    // 普通文件轮询复用同一个键；请求令牌保证缓存和界面都只接收有效结果。
    const key = reviewDiffKey(repoRoot ?? cwd, change);
    const diffCache = cache.current;
    const request = diffCache.begin(key);
    const cached = diffCache.get(key);
    if (cached) {
      setState(
        cached.ok
          ? { loading: false, diff: cached.diff, error: null }
          : { loading: false, diff: null, error: cached.error },
      );
    } else {
      setState({ loading: true, diff: null, error: null });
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
          setState({ loading: false, diff, error: null });
        }
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        if (request.settle({ ok: false, error: message })) {
          setState({ loading: false, diff: null, error: message });
        }
      });
    return request.cancel;
  }, [change, cwd, cache, repoRoot]);

  if (state.loading) {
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
        <div className={styles.scroll}>
          <DiffView hunks={state.diff.hunks} filePath={change.path} />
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
