import { MarkdownLogo, TextT } from "@phosphor-icons/react";
import { useT } from "../../hooks/useT";
import type { AssistantBlock } from "../../stores/sessionTranscript";
import { useUiStore } from "../../stores/uiStore";
import { formatMessageTime } from "../../utils/time";
import { CopyButton } from "../ui/CopyButton";
import styles from "./AssistantFooter.module.css";
import { assistantReplyMarkdown, markdownToPlainText } from "./assistantReplyText";

/**
 * 回复页脚：整轮输出结束后出现在文档流末尾。
 * 两种复制都只取正文 text 块，思考与工具调用内容不参与。
 */
export function AssistantFooter({ blocks, at }: { blocks: AssistantBlock[]; at: number | null }) {
  const t = useT();
  const { showToast } = useUiStore();

  const copy = (text: string): Promise<void> => navigator.clipboard.writeText(text);
  const onCopyError = (): void => showToast(t("session.copyFailed"));
  const markdown = assistantReplyMarkdown(blocks);

  return (
    <footer className={styles.footer}>
      <CopyButton
        className={styles.action}
        title={t("session.copyMarkdown")}
        onCopy={() => copy(markdown)}
        onError={onCopyError}
        idleIcon={<MarkdownLogo size={20} weight="regular" />}
        iconSize={20}
      />
      <CopyButton
        className={styles.action}
        title={t("session.copyPlainText")}
        onCopy={() => copy(markdownToPlainText(markdown))}
        onError={onCopyError}
        idleIcon={<TextT size={20} weight="regular" />}
        iconSize={20}
      />
      {at ? (
        <time className={styles.time} dateTime={new Date(at).toISOString()}>
          {formatMessageTime(at)}
        </time>
      ) : null}
    </footer>
  );
}
