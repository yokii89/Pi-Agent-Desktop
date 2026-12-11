import { defaultUrlTransform } from "react-markdown";
import { parseSessionMessageLink } from "../../shared/historySearch";
import { resolveMarkdownRef } from "./markdownRefs";

export type MarkdownImageSource = { kind: "local"; path: string } | { kind: "url"; url: string };

const IMAGE_DATA_URL =
  /^data:image\/(?:png|jpe?g|gif|webp|bmp|x-icon|vnd\.microsoft\.icon|avif|svg\+xml)(?:;[^,]*)?,/i;

/** 图片引用只允许可展示的图片 URL 或本地文件；相对路径必须有明确的文件/会话目录。 */
export function resolveMarkdownImageSource(
  src: string,
  sourcePath?: string | null,
  baseDir?: string | null,
): MarkdownImageSource | null {
  const value = src.trim();
  if (/^https?:\/\//i.test(value)) {
    try {
      return { kind: "url", url: new URL(value).href };
    } catch {
      return null;
    }
  }
  if (IMAGE_DATA_URL.test(value)) return { kind: "url", url: value };
  const path = resolveMarkdownRef(value, sourcePath, baseDir);
  return path ? { kind: "local", path } : null;
}

/** 本地链接交受控点击处理器；data URL 仅允许作为图片来源。 */
export function markdownUrlTransform(url: string, key: string): string {
  if (key === "src" && resolveMarkdownImageSource(url, null, "/")) return url;
  if (key === "href" && parseSessionMessageLink(url)) return url;
  if (key === "href" && resolveMarkdownRef(url)) return url;
  return defaultUrlTransform(url);
}
