import type { SessionSummary } from "./ipc";

/** Saved JSONL identity; sessionId is the header ID, never a live process ID. */
export interface SessionMessageTarget {
  sessionId: string;
  entryId: string;
  /** UTF-16 page start in the saved body; does not change message identity. */
  textOffset?: number;
  /** Saved branch anchor retained when paging across a shared ancestor. */
  branchId?: string;
}

/** Searches saved original bodies, including alternate branches, not model context. */
export interface HistorySearchRequest {
  cwd: string;
  query: string;
  includeArchived?: boolean;
  offset?: number;
  /** Dataset signature returned by the preceding page; a change restarts pagination. */
  snapshot?: string;
}

export interface HistorySearchHit {
  target: SessionMessageTarget;
  session: SessionSummary;
  role: "user" | "assistant";
  timestamp: number | null;
  snippet: string;
  /** UTF-16 offsets into snippet for the first literal, case-insensitive phrase match. */
  matchStart: number;
  matchLength: number;
  archived: boolean;
}

export interface HistorySearchResult {
  hits: HistorySearchHit[];
  total: number;
  nextOffset: number | null;
  skippedFiles: number;
  /** Signature of the ordered, successfully scanned history files for this request. */
  snapshot: string;
  /** A stale or missing pagination signature caused this response to restart at page one. */
  reset: boolean;
}

export interface HistoryBodyMessage {
  target: SessionMessageTarget;
  role: "user" | "assistant";
  text: string;
  /** Actual UTF-16 page start and full saved body length. */
  textOffset: number;
  textLength: number;
  earlierText: SessionMessageTarget | null;
  laterText: SessionMessageTarget | null;
  timestamp: number | null;
  truncated: boolean;
}

export interface HistoryMessageLocation {
  session: SessionSummary;
  archived: boolean;
  messages: HistoryBodyMessage[];
  target: SessionMessageTarget;
  /** Nearest body outside the returned window, suitable for another locate request. */
  earlier: SessionMessageTarget | null;
  later: SessionMessageTarget | null;
}

export const HISTORY_SEARCH_PAGE_SIZE = 50;
export const HISTORY_SEARCH_QUERY_LIMIT = 512;
export const HISTORY_TEXT_OFFSET_LIMIT = 64 * 1024 * 1024;
const TARGET_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/;

/** Opaque IDs only: a history link cannot carry a file path. */
export function isSessionMessageTarget(value: unknown): value is SessionMessageTarget {
  if (!value || typeof value !== "object") return false;
  const target = value as Partial<SessionMessageTarget>;
  return (
    typeof target.sessionId === "string" &&
    TARGET_ID.test(target.sessionId) &&
    typeof target.entryId === "string" &&
    TARGET_ID.test(target.entryId) &&
    (target.branchId === undefined ||
      (typeof target.branchId === "string" && TARGET_ID.test(target.branchId))) &&
    (target.textOffset === undefined ||
      (Number.isSafeInteger(target.textOffset) &&
        target.textOffset >= 0 &&
        target.textOffset <= HISTORY_TEXT_OFFSET_LIMIT))
  );
}

/** Formats a portable saved-message link; rejects paths and oversized identities. */
export function formatSessionMessageLink(target: SessionMessageTarget): string {
  if (!isSessionMessageTarget(target)) throw new Error("Invalid history message target");
  const offset = target.textOffset === undefined ? "" : `&offset=${target.textOffset}`;
  const branch =
    target.branchId === undefined ? "" : `&branch=${encodeURIComponent(target.branchId)}`;
  return `pidesk-history://message?session=${encodeURIComponent(target.sessionId)}&entry=${encodeURIComponent(target.entryId)}${offset}${branch}`;
}

/** Accepts one session and entry each, plus an optional UTF-16 offset and branch anchor. */
export function parseSessionMessageLink(value: string): SessionMessageTarget | null {
  if (typeof value !== "string" || value.length > 2048 || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "pidesk-history:" ||
      url.host !== "message" ||
      url.pathname !== "" ||
      url.username ||
      url.password ||
      url.hash
    )
      return null;
    const keys = [...url.searchParams.keys()];
    if (
      keys.length < 2 ||
      keys.length > 4 ||
      new Set(keys).size !== keys.length ||
      !keys.includes("session") ||
      !keys.includes("entry") ||
      keys.some(
        (key) => key !== "session" && key !== "entry" && key !== "offset" && key !== "branch",
      )
    )
      return null;
    const offset = url.searchParams.get("offset");
    if (offset !== null && !/^(0|[1-9][0-9]*)$/.test(offset)) return null;
    const target = {
      sessionId: url.searchParams.get("session"),
      entryId: url.searchParams.get("entry"),
      ...(offset === null ? {} : { textOffset: Number(offset) }),
      ...(url.searchParams.has("branch") ? { branchId: url.searchParams.get("branch") } : {}),
    };
    return isSessionMessageTarget(target) ? target : null;
  } catch {
    return null;
  }
}

/** Literal phrase matching, with original UTF-16 offsets even for Unicode case folds. */
export function findHistoryLiteral(
  text: string,
  query: string,
): { start: number; length: number } | null {
  const phrase = query.trim();
  if (!phrase) return null;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(escaped, "iu").exec(text);
  return match ? { start: match.index, length: match[0].length } : null;
}

/** Builds a bounded excerpt without changing whitespace or match coordinates. */
export function historySearchSnippet(
  text: string,
  query: string,
  matched?: { start: number; length: number },
): {
  snippet: string;
  matchStart: number;
  matchLength: number;
} | null {
  const match = matched ?? findHistoryLiteral(text, query);
  if (!match) return null;
  const start = Math.max(0, match.start - 100);
  const end = Math.min(text.length, match.start + match.length + 180);
  const prefix = start > 0 ? "…" : "";
  return {
    snippet: prefix + text.slice(start, end) + (end < text.length ? "…" : ""),
    matchStart: prefix.length + match.start - start,
    matchLength: match.length,
  };
}
