import { modelFailure } from "../../shared/modelFailure";
import { HISTORY_TEXT_LIMIT } from "../../shared/remote/history";

const WINDOWS_PATH = /\b[A-Za-z]:[\\/](?:[^\s"<>|]+[\\/])*[^\s"<>|]*/g;
const UNC_PATH = /\\\\[^\s\\/"'<>|]+[\\/][^\s"'<>|]+/g;
const POSIX_PATH =
  /(?<![\w:/])\/(?:Users|home|tmp|private|var|mnt|Volumes|root|workspace|opt|etc|usr)\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]+/g;
/** Prevent desktop filesystem locations from leaving the computer in summaries or transcripts. */
export function sanitizeRemoteText(value: string): string {
  return value
    .replace(UNC_PATH, "[local path]")
    .replace(WINDOWS_PATH, "[local path]")
    .replace(POSIX_PATH, "[local path]");
}

// Provider errors can echo request headers, URL parameters or the invalid key itself.
const PRIVATE_DETAIL = [
  /\b(?:bearer|basic)\s+\S+|\bsk-[\w-]+|\bAIza[\w-]{30,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/i,
  /(?:authorization|api[ _-]?key|token|password|secret|cookie|signature|credential|[?&]key)["']?\s*[:=]/i,
  /\b(?:api[ _-]?key|access[ _-]?token)\s+(?:provided|is|was)\s*:?\s*["']?\S{8,}/i,
  /:\/\/[^/\s]+@|-----BEGIN [^\n]*PRIVATE KEY-----/i,
];

/** Keep metadata revisions and history pages on the same bounded public detail. */
export function remoteModelFailure(
  message: Parameters<typeof modelFailure>[0],
): string | undefined {
  const detail = modelFailure(message);
  if (!detail) return detail;
  if (PRIVATE_DETAIL.some((pattern) => pattern.test(detail))) return "";
  const text = sanitizeRemoteText(detail);
  if (text.length <= HISTORY_TEXT_LIMIT) return text;
  return `${text.slice(0, HISTORY_TEXT_LIMIT - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}
