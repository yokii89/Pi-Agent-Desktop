import type { BrowserContextItem } from "../services/browserService";

/** Select an element and its CSS together, preserving a saved target only for verification. */
export function selectStyleReviewSource(input: {
  action: "draft" | "implement" | "verify";
  picked: BrowserContextItem | null;
  remembered: BrowserContextItem | null;
  hasAdjustments: boolean;
}): BrowserContextItem | null {
  if (input.hasAdjustments) {
    return input.picked?.kind === "element" && !input.picked.stale ? input.picked : null;
  }
  if (input.action === "verify" && input.remembered?.liveCss) return input.remembered;
  return null;
}
