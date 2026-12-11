import type { BrowserConsoleError, BrowserContextItem } from "../services/browserService";

/**
 * 页面上下文 payload 组装：文本优先，让 AI 用结构化描述唯一定位元素。
 * 截图是显式兜底（kind === "screenshot" 或用户主动附加的元素截图），默认不发。
 */

/** outerHTML 在 payload 中的上限。 */
const PAYLOAD_HTML_LIMIT = 1200;
/** 随上下文发送的最近控制台错误条数。 */
const PAYLOAD_ERROR_LIMIT = 5;

/** payload 首行：历史召回等消费方据此识别「整块是页面上下文，不是用户那句话」。 */
export const PAGE_CONTEXT_PREFIX = "[页面上下文 · 来自 PiDesk 浏览器面板]";
/** 用户原话所在小节的标题（payload 的最后一段）。 */
export const PAGE_CONTEXT_USER_HEADING = "## 用户说明";

function formatConsoleError(error: BrowserConsoleError): string {
  const location = error.source
    ? ` (${error.source.split("/").at(-1) ?? error.source}${error.line !== null ? `:${error.line}` : ""})`
    : "";
  return `- ${error.message.replace(/\s+/g, " ").slice(0, 300)}${location}`;
}

function itemSection(item: BrowserContextItem, index: number): string[] {
  const lines: string[] = [];
  if (item.kind === "screenshot") {
    lines.push(`## 截图 ${index}`);
    lines.push(`- 页面 URL: ${item.url}`);
    if (item.reviewPhase === "verification") {
      lines.push("- 页面已清除临时覆盖并刷新；下列 CSS 为预期目标，尚需核对源码实现");
    }
    if (item.liveCss) {
      lines.push("- 目标 CSS:", "```css", item.liveCss, "```");
    }
    if (item.screenshot) lines.push(`- 截图文件: ${item.screenshot.path}`);
    return lines;
  }
  // 文本优先：用可读身份 + selector + 可见文本唯一定位，而不是靠图像
  lines.push(`## 元素 ${index}: ${item.label}`);
  lines.push(`- 页面 URL: ${item.url}`);
  if (item.reviewPhase === "verification") {
    lines.push("- 元素定位线索来自刷新前，需重新核实；旧 DOM、样式与位置未作为当前结果提供");
  }
  if (item.reviewPhase === "implementation" && item.elementSnapshotAt !== undefined) {
    lines.push(
      "- 元素 HTML、关键样式与位置来自拾取快照；视口与试调 CSS 来自本次导出，需核实当前元素",
    );
    lines.push(`- 元素拾取时间: ${new Date(item.elementSnapshotAt).toLocaleString()}`);
  }
  lines.push(`- tag: ${item.tag}`);
  if (item.selector) lines.push(`- selector: ${item.selector}`);
  if (item.a11y) lines.push(`- 无障碍: ${item.a11y}`);
  if (item.textSummary) lines.push(`- 文本摘要: ${item.textSummary}`);
  if (item.rect) {
    lines.push(
      `- 位置/尺寸: x ${Math.round(item.rect.x)}, y ${Math.round(item.rect.y)}, ${Math.round(item.rect.width)}×${Math.round(item.rect.height)}`,
    );
  }
  lines.push(`- 视口: ${item.viewport.width}×${item.viewport.height}`);
  if (item.styles) lines.push(`- 关键样式: ${item.styles}`);
  if (item.liveCss) {
    const label =
      item.reviewPhase === "verification"
        ? "- 目标 CSS（试调时确定的预期，需核对源码实现）:"
        : "- 临时调整 CSS（仅用于试调，请落实到源码）:";
    lines.push(label, "```css", item.liveCss, "```");
  }
  if (item.outerHTML) {
    lines.push(`- outerHTML: ${item.outerHTML.slice(0, PAYLOAD_HTML_LIMIT)}`);
  }
  if (item.screenshot) {
    const label =
      item.screenshotKind === "verification"
        ? "核对后视口截图"
        : item.screenshotKind === "preview"
          ? "试调后视口截图"
          : "元素截图";
    lines.push(`- ${label}: ${item.screenshot.path}`);
  }
  return lines;
}

export function buildPageContext(input: {
  text: string;
  items: BrowserContextItem[];
  consoleErrors: BrowserConsoleError[];
}): string {
  const { items, consoleErrors } = input;
  const first = items[0];
  const lines: string[] = [];
  lines.push(PAGE_CONTEXT_PREFIX);
  if (first) {
    lines.push(`页面 URL: ${first.url}`);
    lines.push(
      `视口: ${first.viewport.width}×${first.viewport.height} | 采集时间: ${new Date(
        Math.max(...items.map((item) => item.at)),
      ).toLocaleString()}`,
    );
  }
  for (const [offset, item] of items.entries()) {
    lines.push("", ...itemSection(item, offset + 1));
  }
  const errors = consoleErrors.slice(-PAYLOAD_ERROR_LIMIT);
  if (errors.length > 0) {
    lines.push("", "## 控制台最近错误");
    for (const error of errors) lines.push(formatConsoleError(error));
  }
  const text = input.text.trim();
  if (text) {
    lines.push("", PAGE_CONTEXT_USER_HEADING, text);
  }
  return lines.join("\n");
}
