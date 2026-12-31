import { t } from "../../../shared/i18n";
import { requestText } from "./network";

const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  copy: "©",
  laquo: "«",
  raquo: "»",
};
const hidden = new Set(["script", "style", "noscript", "template", "svg"]);
const lineBreak =
  /^(?:h[1-6]|br|hr|p|div|li|tr|blockquote|pre|section|article|header|footer|nav|details|summary|main)$/;

function decode(text: string): string {
  return text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,10});/gi, (match, entity: string) => {
    if (!entity.startsWith("#")) return entities[entity.toLowerCase()] ?? match;
    const point =
      entity[1].toLowerCase() === "x"
        ? Number.parseInt(entity.slice(2), 16)
        : Number(entity.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point)
      : "�";
  });
}

// 在标签内跳过引号包裹的 >，对损坏的长标签也只扫描一遍。
function endOfTag(html: string, offset: number) {
  for (let i = offset; i < html.length; i++) {
    const c = html[i];
    if (c === ">") return i + 1;
    if (c === '"' || c === "'") {
      i = html.indexOf(c, i + 1);
      if (i < 0) break;
    }
  }
  return html.length;
}

/** 离线提取静态网页正文，不构造 DOM、不执行脚本，也不读取任何子资源。 */
export function extractHtml(html: string) {
  const tags = /<!--|<(\/?)([a-z][\w:-]*|!doctype)(?=[\s/>])/gi;
  const parts: string[] = [];
  let title: string | undefined;
  let offset = 0;
  let inHead = false;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    if (!inHead && tag.index > offset) parts.push(html.slice(offset, tag.index));
    const name = tag[2]?.toLowerCase();
    const closing = tag[1] === "/";
    if (!name) {
      const end = html.indexOf("-->", tags.lastIndex);
      offset = end < 0 ? html.length : end + 3;
    } else {
      offset = endOfTag(html, tags.lastIndex);
      if (name === "head") inHead = !closing;
      if (name === "body") inHead = false;
      if (!closing && (hidden.has(name) || name === "title")) {
        const close = new RegExp(`</${name}\\s*>`, "gi");
        close.lastIndex = offset;
        const end = close.exec(html);
        if (name === "title" && end && !title) {
          title =
            decode(html.slice(offset, end.index)).replace(/\s+/g, " ").trim().slice(0, 300) ||
            undefined;
        }
        offset = end ? close.lastIndex : html.length;
      } else if (!inHead) {
        if (lineBreak.test(name)) parts.push("\n");
        if (name === "td" || name === "th") parts.push(" ");
      }
    }
    tags.lastIndex = offset;
  }
  if (!inHead) parts.push(html.slice(offset));
  const text = decode(parts.join(""))
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text };
}

/** 只将有界正文放入会话，不将完整响应写入临时文件。 */
export function limitContent(text: string) {
  const maxBytes = 50 * 1024;
  const lines = text.slice(0, maxBytes).split("\n", 2000).join("\n");
  const bytes = Buffer.from(lines);
  const body =
    bytes.length > maxBytes ? bytes.subarray(0, maxBytes).toString().replace(/�$/, "") : lines;
  return { body, truncated: body.length !== text.length };
}

/** 所有搜索服务均使用相同的本地提取路径，避免第三方再次解析、重定向或保存目标 URL。 */
export async function fetchPage(url: string, raw: boolean, signal: AbortSignal) {
  const { text, contentType, contentLength } = await requestText(url, signal);
  const html = contentType === "text/html" || contentType === "application/xhtml+xml";
  const page = html && !raw ? extractHtml(text) : { text, title: undefined };
  const { body, truncated } = limitContent(page.text);
  const output = [url, page.title, body, truncated ? t("nativeWeb.truncated") : undefined]
    .filter(Boolean)
    .join("\n\n");
  return { output, details: { url, title: page.title, contentType, contentLength, truncated } };
}
