import { t } from "./i18n";
import type { PiImageContent } from "./ipc";
import { HISTORY_IMAGE_BYTES, parsePromptImages } from "./remote/images";

/** 输入栏与主进程共用的单条消息图片数量上限。 */
export const MAX_PROMPT_IMAGES = 8;

/** 读取合法图片载荷；超限必须拒绝整次发送，不能截断后当作全部发送成功。 */
export function readPromptImages(value: unknown): PiImageContent[] {
  if (value === undefined || (Array.isArray(value) && value.length === 0)) return [];
  if (Array.isArray(value) && value.length > MAX_PROMPT_IMAGES) {
    throw new Error(t("session.input.tooManyImages", { count: MAX_PROMPT_IMAGES }));
  }
  try {
    return parsePromptImages(value, HISTORY_IMAGE_BYTES, MAX_PROMPT_IMAGES * HISTORY_IMAGE_BYTES);
  } catch {
    throw new Error(t("image.decodeOrFormat"));
  }
}
