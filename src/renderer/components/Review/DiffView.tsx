import { ChatText } from "@phosphor-icons/react";
import { memo, useEffect, useRef, useState } from "react";
import type { GitDiffHunk, GitDiffLine } from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { useUiStore } from "../../stores/uiStore";
import { copyTextToClipboard } from "../../utils/clipboard";
import { presentDiffLines } from "../../utils/diffLinePresentation";
import { ContextMenu } from "../ui/ContextMenu";
import type { MenuItem } from "../ui/Menu";
import styles from "./DiffView.module.css";

/** 解析 `@@ -a,b +c,d @@` 取旧文件起始行与行数；解析失败返回 null。 */
function parseHunkRange(header: string): { oldStart: number; oldCount: number } | null {
  const match = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(header);
  if (!match) return null;
  return {
    oldStart: Number(match[1]),
    oldCount: match[2] !== undefined ? Number(match[2]) : 1,
  };
}

/** 相邻 hunk 之间（或文件头到首个 hunk）未改动的行数；无法解析时返回 null。 */
function unmodifiedBefore(hunk: GitDiffHunk, prev: GitDiffHunk | null): number | null {
  const range = parseHunkRange(hunk.header);
  if (!range) return null;
  if (!prev) return Math.max(0, range.oldStart - 1);
  const prevRange = parseHunkRange(prev.header);
  if (!prevRange) return null;
  return Math.max(0, range.oldStart - (prevRange.oldStart + prevRange.oldCount));
}

/** 右键菜单的落点与该行文本（行文本用于「复制这一行」）。 */
interface DiffMenuState {
  x: number;
  y: number;
  /** 被右键的那一行原文；空行时为 ""（该条目禁用）。 */
  line: string;
  /** 右键时 diff 内已有选区的话，这里保存选区文本。 */
  selected: string;
  lines: GitDiffLine[];
  hunks: GitDiffHunk[];
}

interface DiffViewProps {
  hunks: GitDiffHunk[];
  /** 相对仓库根的文件路径：提供时右键菜单多一条「复制路径」。 */
  filePath?: string;
  /** 宿主捕获完整 diff 身份，视图只提交原始行快照。 */
  onComment?: (lines: GitDiffLine[]) => void;
}

/** Strict overlap excludes endpoint-only rows while retaining empty lines inside a selection. */
function selectedCodeRange(range: Range, code: HTMLElement): Range | null {
  if (!range.intersectsNode(code)) return null;
  const content = code.ownerDocument.createRange();
  content.selectNodeContents(code);
  const end = range.cloneRange();
  end.collapse(false);
  if (end.compareBoundaryPoints(Range.START_TO_START, content) <= 0) return null;
  const start = range.cloneRange();
  start.collapse(true);
  const contentEnd = content.cloneRange();
  contentEnd.collapse(false);
  if (start.compareBoundaryPoints(Range.START_TO_START, contentEnd) >= 0) return null;
  if (range.compareBoundaryPoints(Range.START_TO_START, content) > 0) {
    content.setStart(range.startContainer, range.startOffset);
  }
  if (range.compareBoundaryPoints(Range.END_TO_END, content) < 0) {
    content.setEnd(range.endContainer, range.endOffset);
  }
  // A span boundary and its text node at offset zero are distinct DOM positions.
  return code.textContent && content.toString().length === 0 ? null : content;
}

/** 选区只按代码正文计行，忽略行号、辅助说明和选区边缘的零长度相交。 */
function selectedDiffLines(root: HTMLElement | null, hunks: GitDiffHunk[]): GitDiffLine[] {
  const selection = root?.ownerDocument.getSelection();
  if (!root || !selection || selection.isCollapsed || selection.rangeCount === 0) return [];
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return [];
  const selected: GitDiffLine[] = [];
  for (const code of root.querySelectorAll<HTMLElement>("[data-diff-code]")) {
    if (!selectedCodeRange(range, code)) continue;
    const line = hunks[Number(code.dataset.hunk)]?.lines[Number(code.dataset.line)];
    if (line) selected.push(line);
  }
  return selected;
}

/** 只序列化正文节点，保留空白行；浏览器会跳过没有可选文本的空行。 */
function selectedDiffText(root: HTMLElement | null): string | null {
  const selection = root?.ownerDocument.getSelection();
  if (!root || !selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const selected = selection.getRangeAt(0);
  if (!root.contains(selected.commonAncestorContainer)) return null;
  const parts: string[] = [];
  for (const code of root.querySelectorAll<HTMLElement>("[data-diff-code]")) {
    const content = selectedCodeRange(selected, code);
    if (content) parts.push(content.toString());
  }
  return parts.length > 0 ? parts.join("\n") : null;
}

/**
 * 统一 diff 视图（侧栏内联展开用）：hunks 间折叠为「N unmodified lines」，
 * 行号单列 + 左侧色条标识增删（参照 docs/审查页面ui）。
 * key 由行号/行内容组合推导（diff 行无稳定 id，且只做追加渲染）。
 *
 * 代码正文可鼠标选取（行号槽仍为 none），右键给「复制选中 / 复制这一行 / 复制路径」：
 * 审阅时把一行扔进输入栏或外部工具是最常见动作，只读视图不该只让人看。
 */
export const DiffView = memo(function DiffView({ hunks, filePath, onComment }: DiffViewProps) {
  const t = useT();
  const { showToast } = useUiStore();
  const rootRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<DiffMenuState | null>(null);
  useEffect(() => setMenu((current) => (current?.hunks === hunks ? current : null)), [hunks]);

  const copy = (text: string): void => {
    void copyTextToClipboard(text).then((ok) =>
      showToast(ok ? t("toast.copied") : t("toast.copyFailed")),
    );
  };

  const linesFor = (line: GitDiffLine): GitDiffLine[] => {
    const selected = selectedDiffLines(rootRef.current, hunks);
    return selected.includes(line) ? selected : [line];
  };

  const openMenu = (event: React.MouseEvent, line: GitDiffLine): void => {
    event.preventDefault();
    setMenu({
      x: event.clientX,
      y: event.clientY,
      line: line.text,
      selected: selectedDiffText(rootRef.current) ?? "",
      lines: linesFor(line),
      hunks,
    });
  };

  const menuItems: MenuItem[] =
    menu && menu.hunks === hunks
      ? [
          ...(onComment
            ? [
                {
                  key: "comment",
                  label: t("ui.review.comments.add"),
                  icon: <ChatText size={16} weight="regular" />,
                  onSelect: () => onComment(menu.lines),
                },
              ]
            : []),
          {
            key: "selection",
            label: t("ui.review.copySelection"),
            disabled: menu.selected.length === 0,
            onSelect: () => copy(menu.selected),
          },
          {
            key: "line",
            label: t("ui.review.copyLine"),
            disabled: menu.line.length === 0,
            onSelect: () => copy(menu.line),
          },
          ...(filePath
            ? [
                {
                  key: "path",
                  label: t("panels.files.copyPath"),
                  dividerBefore: true,
                  onSelect: () => copy(filePath),
                },
              ]
            : []),
        ]
      : [];

  return (
    <div
      ref={rootRef}
      className={styles.diff}
      data-selectable-text=""
      onCopy={(event) => {
        const text = selectedDiffText(rootRef.current);
        if (text === null) return;
        event.preventDefault();
        event.clipboardData.setData("text/plain", text);
      }}
    >
      {hunks.map((hunk, index) => {
        const first = hunk.lines[0];
        const hunkKey = `${hunk.header}#${first ? `${first.oldLine ?? "x"}:${first.newLine ?? "x"}` : "empty"}`;
        const gap = unmodifiedBefore(hunk, index > 0 ? hunks[index - 1] : null);
        const presentations = presentDiffLines(hunk.lines);
        return (
          <div key={hunkKey}>
            {gap !== null && gap > 0 && (
              <div className={styles.gap}>
                <span className={styles.gapCaret} aria-hidden="true">
                  ⌄
                </span>
                {gap === 1
                  ? t("ui.review.unmodifiedOne", { count: gap })
                  : t("ui.review.unmodifiedMany", { count: gap })}
              </div>
            )}
            {hunk.lines.map((line, lineIndex) => {
              const lineNo = line.kind === "del" ? line.oldLine : line.newLine;
              const presentation = presentations[lineIndex];
              const location =
                line.kind === "context"
                  ? t("ui.review.bothLines", {
                      oldLine: line.oldLine ?? "",
                      newLine: line.newLine ?? "",
                    })
                  : t(line.kind === "del" ? "ui.review.oldLine" : "ui.review.newLine", {
                      line: lineNo ?? "",
                    });
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: diff 行是只读文本，右键只用来开复制菜单
                <div
                  key={`${line.kind}:${line.oldLine ?? "x"}:${line.newLine ?? "x"}`}
                  className={[
                    styles.row,
                    line.kind === "add" ? styles.rowAdd : line.kind === "del" ? styles.rowDel : "",
                  ].join(" ")}
                  onContextMenu={(event) => openMenu(event, line)}
                >
                  {onComment && (
                    <button
                      type="button"
                      className={styles.commentButton}
                      title={[
                        t("ui.review.comments.addAtLine", { location }),
                        t("ui.review.comments.selectionHint"),
                      ].join("\n")}
                      aria-label={t("ui.review.comments.addAtLine", { location })}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => onComment(linesFor(line))}
                    >
                      <ChatText size={16} weight="regular" />
                    </button>
                  )}
                  <span className={styles.num} aria-hidden="true">
                    {lineNo ?? ""}
                  </span>
                  <span className={styles.sign} aria-hidden="true">
                    {presentation.sign}
                  </span>
                  <span className={styles.srOnly}>
                    {line.kind === "context"
                      ? location
                      : t(line.kind === "del" ? "ui.review.deletedLine" : "ui.review.addedLine", {
                          line: lineNo ?? "",
                        })}
                    {": "}
                  </span>
                  <span
                    className={styles.code}
                    data-diff-code=""
                    data-hunk={index}
                    data-line={lineIndex}
                  >
                    {line.text}
                  </span>
                  {presentation.noNewline && (
                    <span className={styles.lineHint}>
                      {t("ui.review.noNewline", { location })}
                    </span>
                  )}
                  {presentation.lineEnding && (
                    <span className={styles.lineHint}>
                      {t("ui.review.lineEnding", {
                        location,
                        ending: presentation.lineEnding === "crlf" ? "CRLF" : "LF",
                      })}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
      {menu && menu.hunks === hunks && (
        <ContextMenu
          position={{ x: menu.x, y: menu.y }}
          items={menuItems}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
});
