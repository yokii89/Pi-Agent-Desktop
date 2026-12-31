/**
 * Recognition of "the model is busy, your request was queued" provider failures.
 *
 * The retry loop also backs off on ordinary transient failures (HTTP 503/502/504,
 * overload, upstream disconnects, ...), so the classifier below combines the queue-specific
 * match with Pi's general assistant-error classifier.
 *
 * Qoder answers a saturated model with code `10605` carried *inside* the SSE body, and
 * `pi-provider-qoder` turns it into an error whose text names the wait it was told to
 * keep (`retry-after-ms`, `retryAfterSeconds`, `~30s wait`). The provider cannot honor
 * that wait itself — its own busy loop is hard-capped at 5s — so the failure surfaces
 * immediately and Pi's agent-level retry (2s base) re-enters the same queue too early.
 */

import type { AssistantMessage } from "@earendil-works/pi-ai";
import { ai } from "../sdk";

/** Qoder's saturated-model rejection code. */
export const MODEL_BUSY_CODE = "10605";

// NewAPI request IDs can contain a whole 10605 segment. Only accept a leading code,
// a parenthesized provider code, or an explicit code field (including JSON).
const BUSY_CODE_PATTERN = new RegExp(
  String.raw`(?:^|\(|\bcode["']?(?:\s*[:=]|\s))\s*["']?${MODEL_BUSY_CODE}(?=$|[\s,):"'}])`,
  "i",
);
const BUSY_TEXT_PATTERN = /(?:model is busy|request queued|isQueued)/i;

// NewAPI gateways sometimes relay account errors with a transient HTTP status.
const ACCOUNT_ERROR =
  /invalid[ _-]api[ _-]?key|insufficient[ _-](?:user[ _-])?(?:balance|quota)|balance is too low|(?:余额|额度|配额)(?:不足|已用尽)|无效的?令牌/i;

/**
 * Hints in the order they should win: an explicit millisecond value is more precise than
 * the human-readable seconds the provider also prints.
 */
function waitKeyHint(
  key: RegExp,
  scale: number,
): { readonly pattern: RegExp; readonly scale: number } {
  return {
    pattern: new RegExp(`["']?${key.source}["']?\\s*[=:]\\s*["']?(\\d+(?:\\.\\d+)?)`, "i"),
    scale,
  };
}

const RETRY_AFTER_HINTS: ReadonlyArray<{ readonly pattern: RegExp; readonly scale: number }> = [
  waitKeyHint(/retry[-_]?after[-_]?ms/, 1),
  { pattern: /requested delay (\d+(?:\.\d+)?)\s*ms/i, scale: 1 },
  waitKeyHint(/retry[-_]?after[-_]?seconds?/, 1000),
  waitKeyHint(/retry[-_]?after/, 1000),
  waitKeyHint(/wait[-_]?time/, 1000),
  { pattern: /~\s*(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?\s*wait/i, scale: 1000 },
  { pattern: /\b(\d+(?:\.\d+)?)\s+seconds?\s+between\s+(?:messages|requests)\b/i, scale: 1000 },
];

/**
 * Milliseconds the provider asked us to keep before retrying, read from the first hint
 * present in the message. Undefined when the failure carries no wait at all.
 */
export function parseRetryAfterMs(errorMessage: string | undefined): number | undefined {
  if (!errorMessage) return undefined;
  // A rejection lifted out of a nested JSON body keeps its escapes (`\"waitTime\":12.5`),
  // which are noise for a text scan.
  const text = errorMessage.replace(/\\/g, "");
  for (const { pattern, scale } of RETRY_AFTER_HINTS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0) continue;
    return Math.round(value * scale);
  }
  return undefined;
}

/**
 * Whether the failure means "the model is saturated, ask again later" rather than
 * something a retry would not fix (bad request, auth, quota spent).
 *
 * A known busy code is enough on its own; a busy sentence needs a wait hint, so generic
 * gateway copy that merely mentions a queue does not turn into an open-ended backoff.
 */
export function isModelBusyError(errorMessage: string | undefined): boolean {
  if (!errorMessage) return false;
  // Gateways may embed the provider's JSON as an escaped string.
  const hasCode = BUSY_CODE_PATTERN.test(errorMessage.replace(/\\"/g, '"'));
  const hasText = BUSY_TEXT_PATTERN.test(errorMessage);
  if (!hasCode && !hasText) return false;
  return hasCode || parseRetryAfterMs(errorMessage) !== undefined;
}

/** NewAPI returns 403 for temporary throttling as well as permanent access failures. */
export function isThrottled403(message: AssistantMessage): boolean {
  const text = message.errorMessage;
  if (message.stopReason !== "error" || !text || !/\b403\b/.test(text)) return false;
  // Normalize the concurrency variant so Pi still applies its quota and billing exclusions.
  const errorMessage = text.replace(/too many concurrent requests/i, "too many requests");
  return (
    /\b(?:rate[ _-]?limit(?:ed|ing)?|too many requests)\b/i.test(errorMessage) &&
    ai.isRetryableAssistantError({ ...message, errorMessage })
  );
}

// Only match status positions. A queue position or retry-after-ms value can also be 400–403.
const CLIENT_ERROR_STATUS = /(?:^|\b(?:HTTP|status|error|failed):?\s+|\()(400|401|403)\b/i;

/** All wrapped providers use the same queue, throttling and transient failure rules. */
export function isRetryableModelError(message: AssistantMessage, status?: number): boolean {
  if (message.stopReason !== "error" || ai.isContextOverflow(message)) return false;
  // Use the transport status for classification only. Preserve the original terminal message.
  const failure =
    status === undefined
      ? message
      : { ...message, errorMessage: `HTTP ${status}: ${message.errorMessage ?? ""}` };
  const text = failure.errorMessage;
  if (!text || ACCOUNT_ERROR.test(text)) return false;

  // A gateway can include transient wording such as "Upstream request failed" in a denial.
  const denied = CLIENT_ERROR_STATUS.exec(text)?.[1];
  if (denied) return denied === "403" && isThrottled403(failure);

  // Check for a leading Qoder code before the synthetic HTTP prefix.
  return isModelBusyError(message.errorMessage) || ai.isRetryableAssistantError(failure);
}

/** Everything a saturated model said about the queue behind the rejection. */
export interface BusyQueueHint {
  /** Milliseconds until the queue says this request gets a slot. */
  readonly waitMs?: number;
  /** An HTTP minimum takes precedence over the queue's estimated wait. */
  readonly fromHeader?: boolean;
  /** Requests ahead of this one, when the provider reported a position. */
  readonly ahead?: number;
}

/**
 * Queue position as the provider prints it: `…, 15254 ahead, ~205s wait, …`.
 *
 * The wait says when the queue *thinks* we are served; the position says how much work is
 * ahead, so a position that does not shrink is proof that re-asking early only moved us to
 * the back. Both feed the planner; the position is optional because only Qoder's queued
 * rejection reports it.
 */
const AHEAD_PATTERN = /([\d,]{1,15})\s+ahead\b/i;

/** Read the announced wait and the queue position out of a busy failure. */
export function parseBusyQueueHint(
  errorMessage: string | undefined,
  headerWaitMs?: number,
): BusyQueueHint {
  const match = AHEAD_PATTERN.exec(errorMessage ?? "");
  const ahead = match ? Number(match[1].replace(/,/g, "")) : undefined;
  const position = Number.isFinite(ahead) ? ahead : undefined;
  if (headerWaitMs !== undefined)
    return { waitMs: headerWaitMs, ahead: position, fromHeader: true };
  return { waitMs: parseRetryAfterMs(errorMessage), ahead: position };
}
