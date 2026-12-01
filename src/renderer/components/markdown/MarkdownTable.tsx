import { ImageSquare } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useRef } from "react";
import { useT } from "../../hooks/useT";
import { clipboardService } from "../../services/clipboardService";
import { useUiStore } from "../../stores/uiStore";
import { elementToPng } from "../../utils/elementToPng";
import { type TableHastNode, tableToMarkdown } from "../../utils/tableToMarkdown";
import { CopyButton } from "../ui/CopyButton";
import styles from "./markdown.module.css";

interface MarkdownTableProps {
  /** react-markdown 传入的 hast 表格节点：「复制 Markdown」从 AST 还原，不读 DOM。 */
  node?: TableHastNode;
  /** 右上角工具条开关（会话区开，文件面板 / ExtensionView 只保留表格本体）。 */
  tools: boolean;
  children?: ReactNode;
}

/**
 * GFM 表格外壳（docs/design/135）：圆角卡片 + 横向滚动容器 + 会话区右上角工具条。
 * 圆角与裁剪归滚动容器（`overflow-x: auto` 自带裁剪），表格本身只画内部网格线，
 * 这样表头底色能跟着卡片一起被裁成圆角。
 */
export function MarkdownTable({ node, tools, children }: MarkdownTableProps) {
  const t = useT();
  const { showToast } = useUiStore();
  const scrollRef = useRef<HTMLDivElement>(null);

  const markdown = tools && node ? tableToMarkdown(node) : "";
  const copyMarkdown = async (): Promise<void> => {
    if (markdown === "") throw new Error("Table Markdown is empty");
    await navigator.clipboard.writeText(markdown);
  };

  const copyImage = async (): Promise<void> => {
    const el = scrollRef.current;
    if (!el) throw new Error("Table is no longer available");
    const png = await elementToPng(el);
    await clipboardService.writeImageDataUrl(png.dataUrl);
  };
  const copyFailed = (): void => showToast(t("common.copyFailed"));

  return (
    <div className={styles.tableWrap}>
      <div className={styles.tableScroll} ref={scrollRef}>
        <table>{children}</table>
      </div>
      {tools && (
        <div className={styles.tableTools}>
          <CopyButton
            className={styles.tableTool}
            title={t("common.copyTableImage")}
            successLabel={t("common.tableImageCopied")}
            resetKey={markdown}
            onCopy={copyImage}
            onError={copyFailed}
            idleIcon={<ImageSquare size={16} weight="regular" />}
          />
          <CopyButton
            className={styles.tableTool}
            title={t("common.copyTableMarkdown")}
            resetKey={markdown}
            onCopy={copyMarkdown}
            onError={copyFailed}
          />
        </div>
      )}
    </div>
  );
}
