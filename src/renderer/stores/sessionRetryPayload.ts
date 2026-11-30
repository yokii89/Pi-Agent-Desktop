import type { PiImageContent } from "../../shared/ipc";
import type { BrowserConsoleError, BrowserContextItem } from "../services/browserService";
import { piImageFromDisplay, type UserMessageImage } from "../utils/imageAttach";
import type { SessionEntry } from "./sessionTranscript";

export interface SessionRetryPayload {
  text: string;
  items?: BrowserContextItem[];
  consoleErrors?: BrowserConsoleError[];
  images?: PiImageContent[];
  displayImages?: UserMessageImage[];
}

/** Rebuild a retry from the original user entry, including its captured page and images. */
export function lastUserRetryPayload(entries: readonly SessionEntry[]): SessionRetryPayload | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.kind !== "user") continue;
    const items = entry.items ?? [];
    const displayImages = entry.images ?? [];
    if (!entry.text.trim() && items.length === 0 && displayImages.length === 0) continue;
    return {
      text: entry.text,
      ...(items.length > 0
        ? { items: [...items], consoleErrors: [...(entry.consoleErrors ?? [])] }
        : {}),
      ...(displayImages.length > 0
        ? { images: displayImages.map(piImageFromDisplay), displayImages: [...displayImages] }
        : {}),
    };
  }
  return null;
}
