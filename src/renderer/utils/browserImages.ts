import { t } from "../../shared/i18n";
import type { PiImageContent } from "../../shared/ipc";
import type { BrowserContextItem } from "../services/browserService";
import { loadComposerImage, toPiImageContent, type UserMessageImage } from "./imageAttach";

export type PreparedBrowserImages =
  | {
      ok: true;
      items: BrowserContextItem[];
      images: PiImageContent[];
      displayImages: UserMessageImage[];
    }
  | { ok: false; message: string };

/** Browser captures use the same decoding, size budget and image transport as pasted images. */
export async function prepareBrowserImages(
  items: BrowserContextItem[],
): Promise<PreparedBrowserImages> {
  const prepared: BrowserContextItem[] = [];
  const images: PiImageContent[] = [];
  const displayImages: UserMessageImage[] = [];
  try {
    for (const item of items) {
      if (!item.screenshot) {
        prepared.push(item);
        continue;
      }
      const bytes = Uint8Array.from(atob(item.screenshot.base64), (char) => char.charCodeAt(0));
      const result = await loadComposerImage(
        new Blob([bytes], { type: "image/png" }),
        `${item.label}.png`,
      );
      if (!result.ok) return result;
      const image = result.attachment;
      prepared.push({
        ...item,
        screenshot: { ...item.screenshot, base64: image.data },
      });
      images.push(toPiImageContent(image));
      displayImages.push({ src: image.previewUrl, mimeType: image.mimeType, name: image.name });
    }
    return { ok: true, items: prepared, images, displayImages };
  } catch {
    return { ok: false, message: t("image.decodeFailed") };
  }
}
