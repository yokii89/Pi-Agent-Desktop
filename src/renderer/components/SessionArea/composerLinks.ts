import { peekFavicon, requestFavicon } from "../../services/faviconService";
import iconStyles from "../../styles/linkIcon.module.css";
import { bookmarkComposerSelection, restoreComposerSelection } from "../../utils/composerCaret";
import { EL_ID_ATTR, FILE_ID_ATTR, LINK_ICON_ATTR, SLASH_CMD_ATTR } from "../../utils/composerDom";
import { splitMessageUrls } from "../../utils/linkify";
import styles from "./Composer.module.css";

/**
 * 输入栏草稿区的 URL 就地装饰：把 http(s) URL 包进「站点图标 + 下划线」的 span，
 * 同时保持逐字节可编辑——这是它与 @ / 斜杠原子芯片的本质区别：
 * - 链接 span 是普通可编辑元素（不设 contentEditable=false），readComposerDom 递归
 *   文本节点时对它完全透明，`text` 与 `root.textContent` 逐字节不变
 *   （历史召回「未编辑」逐字判据、发送读出不受影响的前提）；
 * - 图标壳（favicon img / 兜底 Globe）自挂 contentEditable=false，是唯一的原子点，
 *   同时也是 textBeforeCaret 的 @ token 边界（与芯片同一口径）；
 * - 不做点击导航：草稿区链接只表达「识别到了」，点击仍是光标定位。
 *
 * 重排由 Composer 在输入静默（LINKIFY_DEBOUNCE_MS）后触发，输入法组合期绝不触碰 DOM；
 * 实际改写链接结构时才恢复选区：换行与芯片各占独立位置，保留 anchor / focus 方向；
 * 图标与 URL 包装透明，无结构变化的一趟不触碰选区。
 */

/** 输入静默多久后才重排（每次敲字重置计时）。 */
export const LINKIFY_DEBOUNCE_MS = 120;

const LINK_ATTR = "data-composer-link";
const ICON_FALLBACK_ATTR = "data-link-icon-fallback";
const CHIP_SELECTOR = `[${EL_ID_ATTR}], [${FILE_ID_ATTR}], [${SLASH_CMD_ATTR}]`;

export interface ComposerLinkOptions {
  /** 兜底图标的克隆源（Composer 隐藏图标库里的 Phosphor Globe）。 */
  fallbackIcon?: Node | null;
}

/** 只装饰芯片之外的可编辑文本，重排绝不触碰芯片子树。 */
function insideChip(node: Node): boolean {
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  return Boolean(el?.closest(CHIP_SELECTOR));
}

/** 文档序收集可编辑文本节点，跳过芯片和装饰图标。 */
function collectTextNodes(root: HTMLElement): Text[] {
  const out: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!insideChip(node) && !node.parentElement?.closest(`[${LINK_ICON_ATTR}]`)) {
      out.push(node as Text);
    }
  }
  return out;
}

function buildFaviconImg(dataUrl: string): HTMLImageElement {
  const img = document.createElement("img");
  img.src = dataUrl;
  img.alt = "";
  img.draggable = false;
  return img;
}

/** 图标壳：原子（contentEditable=false）。favicon 已知挂 img；未知先占兜底并异步回填。
 * 盒子尺寸用公共配方（styles/linkIcon.module.css），与气泡、文档流同一格。 */
function buildLinkIcon(url: string, fallbackIcon: Node | null): HTMLElement {
  const shell = document.createElement("span");
  shell.className = iconStyles.linkIcon;
  shell.setAttribute(LINK_ICON_ATTR, "");
  shell.contentEditable = "false";
  shell.setAttribute("aria-hidden", "true");
  const favicon = peekFavicon(url);
  if (favicon) {
    shell.appendChild(buildFaviconImg(favicon));
    return shell;
  }
  shell.setAttribute(ICON_FALLBACK_ATTR, "");
  if (fallbackIcon) shell.appendChild(fallbackIcon.cloneNode(true));
  // favicon 抓到后原地升级；shell 已被用户删掉或已升级则不动（不复活被删的图标）
  void requestFavicon(url).then((dataUrl) => {
    if (!dataUrl || !shell.isConnected || !shell.hasAttribute(ICON_FALLBACK_ATTR)) return;
    shell.replaceChildren(buildFaviconImg(dataUrl));
    shell.removeAttribute(ICON_FALLBACK_ATTR);
  });
  return shell;
}

function buildLinkSpan(url: string, fallbackIcon: Node | null): HTMLElement {
  const span = document.createElement("span");
  span.className = styles.composerLink;
  span.setAttribute(LINK_ATTR, "");
  span.append(buildLinkIcon(url, fallbackIcon), document.createTextNode(url));
  return span;
}

/** 文本是否恰好是一个完整 URL（被修剪的尾部标点会归入其后 text 片段，则不算整体 URL）。 */
function isWholeUrl(text: string): boolean {
  if (!text) return false;
  const parts = splitMessageUrls(text);
  return parts.length === 1 && parts[0].kind === "url" && parts[0].value === text;
}

/**
 * 对编辑器做一次幂等重排：非法链接 span 摊平、纯文本里的 URL 包 span、
 * favicon 到位的兜底图标原地升级。只改写命中的节点，其余 DOM 一律不碰。
 */
export function relayoutComposerLinks(root: HTMLElement, options: ComposerLinkOptions = {}): void {
  if (!root.isContentEditable) return;

  const selection = window.getSelection();
  const bookmark = selection ? bookmarkComposerSelection(root, selection) : null;
  // 一端在编辑器内、另一端在芯片或编辑器外时，不改写不能完整恢复的选区。
  if (
    selection &&
    (root.contains(selection.anchorNode) || root.contains(selection.focusNode)) &&
    !bookmark
  ) {
    return;
  }
  let structureChanged = false;

  // 1) 既有链接 span：结构碎裂 / 混进芯片或换行 / 文本不再是完整 URL → 摊平
  //    （文本节点本体保留、字符一个不动）；合法但文本节点被编辑拆碎 → 合并回一个
  for (const span of Array.from(root.querySelectorAll<HTMLElement>(`[${LINK_ATTR}]`))) {
    if (!span.isConnected) continue;
    const parent = span.parentNode;
    if (!parent) continue;
    const icon = span.querySelector<HTMLElement>(`[${LINK_ICON_ATTR}]`);
    const broken = span.querySelector(CHIP_SELECTOR) || span.querySelector("br");
    const textParts = Array.from(span.childNodes).filter(
      (child): child is Text => child instanceof Text && child.data.length > 0,
    );
    const structural =
      !broken &&
      Array.from(span.childNodes).every((child) => child instanceof Text || child === icon);
    const joined = textParts.map((part) => part.data).join("");
    if (structural && isWholeUrl(joined)) {
      if (textParts.length > 1) {
        structureChanged = true;
        textParts[0].data = joined;
        for (const part of textParts.slice(1)) part.remove();
      }
      continue;
    }
    for (const child of Array.from(span.childNodes)) {
      if (child === icon) continue;
      parent.insertBefore(child, span);
    }
    span.remove();
    structureChanged = true;
  }

  // 2) 纯文本节点里的 URL：拆段包 span。切片按 splitMessageUrls（尾部标点留在 span 外）；
  //    每次只处理单个文本节点——文本节点天然不跨芯片，span 不可能吞掉相邻芯片
  for (const text of collectTextNodes(root)) {
    if (text.parentElement?.closest(`[${LINK_ATTR}]`)) continue;
    const parts = splitMessageUrls(text.data);
    if (!parts.some((part) => part.kind === "url")) continue;
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      if (part.kind === "text") {
        frag.appendChild(document.createTextNode(part.value));
      } else {
        frag.appendChild(buildLinkSpan(part.value, options.fallbackIcon ?? null));
      }
    }
    text.replaceWith(frag);
    structureChanged = true;
  }

  // 3) 兜底图标升级：favicon 已到位的壳原地换 img（只升级兜底壳，不复活被删的图标）
  for (const shell of Array.from(root.querySelectorAll<HTMLElement>(`[${ICON_FALLBACK_ATTR}]`))) {
    const span = shell.closest<HTMLElement>(`[${LINK_ATTR}]`);
    if (!span) continue;
    const favicon = peekFavicon(span.textContent ?? "");
    if (!favicon) continue;
    shell.replaceChildren(buildFaviconImg(favicon));
    shell.removeAttribute(ICON_FALLBACK_ATTR);
  }

  // 图标升级和无 URL 的静默输入都不需要重设选区。
  if (structureChanged && selection && bookmark) {
    restoreComposerSelection(root, selection, bookmark);
  }
}
