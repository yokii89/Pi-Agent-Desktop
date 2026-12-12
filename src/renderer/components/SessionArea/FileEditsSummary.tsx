import { ArrowCounterClockwise, CaretDown, NotePencil } from "@phosphor-icons/react";
import { useState } from "react";
import { FileIcon } from "../../fileIcons";
import { useT } from "../../hooks/useT";
import { useReviewStore } from "../../stores/reviewStore";
import { useSessionMeta } from "../../stores/sessionStore";
import type { EditsSummaryEntry } from "../../stores/sessionTranscript";
import { useUiStore } from "../../stores/uiStore";
import { type DisplayEditsFile, resolveDisplayFiles } from "../../utils/editsFilePaths";
import { type ChangeFocusHit, findChangeFocus } from "../../utils/reviewFocus";
import { ROLLBACK_BLOCK_REASON_TEXT } from "../../utils/rollbackLastRound";
import styles from "./FileEditsSummary.module.css";
import { FileLink } from "./FileLink";

/** 默认只露前 3 个文件，其余收进「再显示 N 个文件」。 */
const VISIBLE_FILES = 3;

interface FileEditsSummaryProps {
  entry: EditsSummaryEntry;
  /** 是否属于当前用户轮；动作还必须核对审阅范围的轮次锚点。 */
  isLatest: boolean;
}

/**
 * 本轮文件编辑汇总卡：run 收口后出现在文档流末尾。
 * 展示路径相对来源目录缩短，打开目标始终保留解析前的来源语义。
 * 卡片保存自身的轮次结果；撤销/审阅资格单独核对当前 live 快照。
 * 文件行点开 = 右侧栏审阅里这个条目的 diff（工作区已无此改动时回落文件面板预览）。
 */
export function FileEditsSummary({ entry, isLatest }: FileEditsSummaryProps) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const {
    lastRound,
    lastRoundAnchor,
    changes,
    repoRoot,
    canRollback,
    rollingBack,
    rollbackBlockReason,
    requestRollbackPrompt,
    setFilterMode,
    focusChange,
  } = useReviewStore();
  const { sessionWorkingDir } = useSessionMeta();
  const { openReview, openReviewDocked, dispatch } = useUiStore();

  const files = resolveDisplayFiles(entry, sessionWorkingDir, repoRoot);
  const usingGitRound = entry.git?.status === "ready";
  const matchesReviewRound =
    isLatest && entry.anchor !== undefined && entry.anchor === lastRoundAnchor;
  const totalAdditions = files.reduce((sum, file) => sum + file.additions, 0);
  const totalDeletions = files.reduce((sum, file) => sum + file.deletions, 0);
  // 无 git / 无 diff 时统计可能是 0：不展示 +0 -0，避免假精确
  const hasAnyStat = totalAdditions > 0 || totalDeletions > 0;
  const hidden = files.length - VISIBLE_FILES;
  const visible = expanded ? files : files.slice(0, VISIBLE_FILES);
  // 每行点开去哪，取决于工作区里还有没有这个条目：悬停文案与点击共用同一次匹配，
  // 否则会出现「说进审阅、实际回落文件预览」的谎话。
  const rows = visible.map((file) => ({
    file,
    hit: findChangeFocus(
      file.openPath,
      matchesReviewRound ? lastRound : [],
      changes,
      repoRoot,
      sessionWorkingDir,
      file.origin,
    ),
  }));
  const title = usingGitRound
    ? t("session.fileEdits.many", { count: files.length })
    : files.length > 0
      ? t("session.fileEdits.agent", { count: files.length })
      : t("session.fileEdits.incompleteTitle");
  const hint = usingGitRound
    ? t("session.fileEdits.snapshotHint")
    : entry.git?.reason === "overlap"
      ? t("session.fileEdits.overlapHint")
      : entry.git?.reason === "lateBaseline"
        ? t("session.fileEdits.baselineHint")
        : t("session.fileEdits.partialHint");
  const undoTitle = canRollback
    ? ROLLBACK_BLOCK_REASON_TEXT.ready
    : ROLLBACK_BLOCK_REASON_TEXT[rollbackBlockReason];

  const handleOpenReview = () => {
    setFilterMode("lastRound");
    openReview();
  };

  /**
   * 点开列表里的文件：在右侧栏「审阅」里定位到这个文件的 diff（而不是只预览内容）。
   * 条目已不在当前工作区（已提交 / 非 Git 工作区 / 快照路径对不上）时回到原有行为：
   * 在「工作区文件」面板预览，至少让点击有去处。
   */
  const openFile = (file: DisplayEditsFile, hit: ChangeFocusHit | null) => {
    if (hit) {
      focusChange(hit);
      openReviewDocked();
      return;
    }
    dispatch({ type: "openFileInPanel", path: file.openPath });
  };

  // 确认弹窗由 reviewStore 驱动、全局宿主渲染（快捷键与按钮共用同一确认流）
  const handleUndo = () => {
    requestRollbackPrompt();
  };

  return (
    <aside className={styles.card} aria-label={t("session.fileEdits.aria")} data-selectable-text>
      <div className={styles.head}>
        <span className={styles.iconBox} aria-hidden="true">
          <NotePencil size={18} weight="regular" />
        </span>
        <div className={styles.titleCol}>
          <span className={styles.title}>{title}</span>
          <div className={styles.metaRow}>
            {usingGitRound && (
              <span className={styles.sourceHint}>
                {t("session.fileEdits.breakdown", {
                  added: files.filter(
                    (file) => file.status === "added" || file.status === "untracked",
                  ).length,
                  deleted: files.filter((file) => file.status === "deleted").length,
                  modified: files.filter(
                    (file) =>
                      file.status !== "added" &&
                      file.status !== "untracked" &&
                      file.status !== "deleted",
                  ).length,
                })}
              </span>
            )}
            {hasAnyStat && (
              <span className={styles.totals}>
                {totalAdditions > 0 && <span className={styles.add}>+{totalAdditions}</span>}
                {totalDeletions > 0 && <span className={styles.del}>-{totalDeletions}</span>}
              </span>
            )}
          </div>
        </div>
        {matchesReviewRound && (
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.undo}
              disabled={!canRollback || rollingBack}
              title={undoTitle}
              onClick={handleUndo}
            >
              {rollingBack ? (
                t("session.fileEdits.undoing")
              ) : (
                <>
                  {t("session.fileEdits.undo")}
                  <ArrowCounterClockwise size={14} weight="regular" />
                </>
              )}
            </button>
            <button type="button" className={styles.review} onClick={handleOpenReview}>
              {t("session.fileEdits.review")}
            </button>
          </div>
        )}
      </div>
      <p className={styles.hint}>{hint}</p>
      {files.length > 0 && (
        <ul className={styles.list}>
          {rows.map(({ file, hit }) => (
            <li key={file.openPath} className={styles.item}>
              <FileIcon fileName={baseName(file.path)} className={styles.fileIcon} />
              <FileLink
                path={file.openPath}
                label={file.path}
                className={styles.filePath}
                title={
                  hit ? t("session.fileEdits.openReviewTitle", { path: file.openPath }) : undefined
                }
                onOpen={() => openFile(file, hit)}
              />
              {file.status && (
                <span className={styles.sourceHint}>
                  {t(
                    file.status === "added" || file.status === "untracked"
                      ? "session.fileEdits.added"
                      : file.status === "deleted"
                        ? "session.fileEdits.deleted"
                        : "session.fileEdits.modified",
                  )}
                </span>
              )}
              <span className={styles.stats}>
                {file.additions > 0 && <span className={styles.add}>+{file.additions}</span>}
                {file.deletions > 0 && <span className={styles.del}>-{file.deletions}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!expanded && hidden > 0 && (
        <button type="button" className={styles.more} onClick={() => setExpanded(true)}>
          {t("session.fileEdits.showMore", { count: hidden })}
          <CaretDown size={16} weight="regular" />
        </button>
      )}
      {expanded && hidden > 0 && (
        <button type="button" className={styles.more} onClick={() => setExpanded(false)}>
          {t("session.fileEdits.collapse")}
        </button>
      )}
    </aside>
  );
}

/** 文件类型图标按末段文件名（含后缀）命中。 */
function baseName(raw: string): string {
  const segments = raw.split(/[\\/]/);
  return segments[segments.length - 1] ?? raw;
}
