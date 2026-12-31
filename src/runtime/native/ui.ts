import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
export const GLYPH_SUCCESS = "OK";
export const GLYPH_WARNING = "!";
export const GLYPH_ERROR = "Error";
/** Return only an offered value. Display labels may repeat across providers. */
export async function choose<T>(
  ctx: ExtensionContext,
  title: string,
  items: readonly T[],
  label: (item: T) => string,
): Promise<T | undefined> {
  if (!ctx.hasUI || !items.length) return;
  const labels = items.map((item, i) => String(i + 1) + ". " + label(item));
  const value = await ctx.ui.select(title, labels, { signal: ctx.signal });
  return value === undefined ? undefined : items[labels.indexOf(value)];
}
