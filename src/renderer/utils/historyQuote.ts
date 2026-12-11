import {
  formatSessionMessageLink,
  parseSessionMessageLink,
  type SessionMessageTarget,
} from "../../shared/historySearch";

/** A plain-text source URL survives the existing composer, JSONL and user-message quote format. */
export function historyQuoteText(
  sourceLabel: string,
  target: SessionMessageTarget,
  text: string,
): string {
  return `${sourceLabel.replace(/[\r\n]+/g, " ")}\n${formatSessionMessageLink(target)}\n\n${text}`;
}

/** Separate only the reserved source scheme; ordinary URLs retain their existing rendering. */
export function splitHistorySourceLinks(text: string): Array<{ text: string; source: boolean }> {
  const parts: Array<{ text: string; source: boolean }> = [];
  const expression =
    /pidesk-history:\/\/message\?[^\s<>"）)\]，。！？；、…“”‘’「」『』【】《》]+/gi;
  let cursor = 0;
  for (const match of text.matchAll(expression)) {
    if (match.index > cursor) parts.push({ text: text.slice(cursor, match.index), source: false });
    const link = match[0].replace(/[.,!?;:'}]+$/, "");
    parts.push({ text: link, source: parseSessionMessageLink(link) !== null });
    if (link.length < match[0].length)
      parts.push({ text: match[0].slice(link.length), source: false });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), source: false });
  return parts;
}
