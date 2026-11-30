import type { UserMessageImage } from "./imageAttach";
import {
  readableUserMessage,
  readableUserMessageWithImages,
  type UserMessageSegment,
} from "./userMessageSegments";

const MESSAGE_SELECTOR = '[data-pidesk-user-message="1"]';
const TEXT_SELECTOR = "[data-pidesk-message-text]";
const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|gif|webp));base64,([a-z0-9+/=\s]+)$/i;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[char];
  });
}

/** 富文本承载全部原图；同一剪贴板项还提供文字和首图 PNG，供不同粘贴目标选择。 */
export function userMessageClipboardHtml(text: string, images: UserMessageImage[]): string {
  const pictures = images.map((image) => {
    if (!IMAGE_DATA_URL.test(image.src)) throw new Error("INVALID_MESSAGE_IMAGE");
    return `<img src="${escapeHtml(image.src)}" alt="${escapeHtml(image.name ?? "")}">`;
  });
  return `<div data-pidesk-user-message="1">${pictures.join("")}<div data-pidesk-message-text style="white-space: pre-wrap">${escapeHtml(text)}</div></div>`;
}

/** 只解码消息内嵌的图片数据，不读取剪贴板 HTML 中的外部 URL 或本机路径。 */
export function messageImageFile(src: string, name: string): File {
  const match = IMAGE_DATA_URL.exec(src);
  if (!match) throw new Error("INVALID_MESSAGE_IMAGE");
  const binary = atob(match[2]);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new File([bytes], name, { type: match[1].toLowerCase() });
}

async function clipboardPng(image: UserMessageImage): Promise<Blob> {
  const file = messageImageFile(image.src, image.name ?? "");
  if (file.type === "image/png") return file;
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("IMAGE_CANVAS_UNAVAILABLE");
    context.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("IMAGE_PNG_ENCODING_FAILED"));
      }, "image/png");
    });
  } finally {
    bitmap.close();
  }
}

/** 复制完整用户消息；图片写入失败时由调用方报错，不能把仅复制文字当作成功。 */
export async function copyUserMessage(
  segments: UserMessageSegment[],
  images: UserMessageImage[] = [],
): Promise<void> {
  const plainText = readableUserMessageWithImages(segments, images.length);
  if (images.length === 0) {
    await navigator.clipboard.writeText(plainText);
    return;
  }
  const html = userMessageClipboardHtml(readableUserMessage(segments).trim(), images);
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/plain": new Blob([plainText], { type: "text/plain" }),
      "text/html": new Blob([html], { type: "text/html" }),
      "image/png": clipboardPng(images[0]),
    }),
  ]);
}

export interface UserMessageClipboard {
  text: string;
  images: File[];
}

/** 识别本应用复制的图文消息，恢复全部原图，避免原生首图与 HTML 图片重复添加。 */
export function readUserMessageClipboard(html: string): UserMessageClipboard | null {
  if (!html.includes("data-pidesk-user-message")) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const message = doc.querySelector(MESSAGE_SELECTOR);
  const text = message?.querySelector(TEXT_SELECTOR);
  const pictures = message?.querySelectorAll("img");
  if (!text || !pictures?.length) return null;
  try {
    return {
      text: text.textContent ?? "",
      images: Array.from(pictures, (image) =>
        messageImageFile(image.getAttribute("src") ?? "", image.getAttribute("alt") || "image"),
      ),
    };
  } catch {
    // 外部程序可能改写富文本；损坏的内容仍可走普通文件/文字粘贴。
    return null;
  }
}
