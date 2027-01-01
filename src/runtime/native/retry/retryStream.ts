/**
 * The provider-level retry loop.
 *
 * Wrapping `streamSimple` rather than reacting to Pi's own retry is the only way to own
 * the wait: extensions read settings but cannot write them, so `retry.baseDelayMs` stays
 * out of reach, and a failed provider call is not something a later event can un-fail.
 *
 * Consumers (pi-agent-core's loop) push a partial assistant message at `start` and
 * replace it at the terminal event, so a retried request must look like exactly one
 * response: each attempt's `start` is held back until that attempt produces content, and
 * a swallowed `error` is never forwarded. That is also why only a failure with no output
 * at all can be retried — once content is on the wire the response is already committed.
 *
 * The *timing* is not decided here: every retryable rejection is read for what it said
 * (`busyError.ts`) and handed to the planner (`policy.ts`), which re-plans from the newest
 * wait or falls back to exponential backoff. This loop only owns forwarding and sleep.
 */

import type { AssistantMessage, AssistantMessageEvent } from "@earendil-works/pi-ai";
import type { ProviderConfig } from "@earendil-works/pi-coding-agent";
import { ai } from "../sdk";
import { isRetryableModelError, parseBusyQueueHint } from "./busyError.js";
import type { BusyRetryDecision, BusyRetryPlanner } from "./policy.js";
import { observeProviderResponse } from "./providerResponse.js";

type StartEvent = Extract<AssistantMessageEvent, { type: "start" }>;
type ErrorEvent = Extract<AssistantMessageEvent, { type: "error" }>;

/** A provider's streaming entrypoint, as Pi's extension-facing `ProviderConfig` declares it. */
export type ProviderStreamSimple = NonNullable<ProviderConfig["streamSimple"]>;

export interface BusyRetryStreamDeps {
  /** The provider implementation being wrapped. */
  readonly delegate: ProviderStreamSimple;
  /** Same contract as `BusyRetryPlanner.plan`. */
  readonly plan: BusyRetryPlanner["plan"];
  /** Resolves after `ms`, or early once `signal` is aborted. Never rejects. */
  readonly wait: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly onWait?: (decision: BusyRetryDecision) => void;
}

/** Sleep that resolves instead of throwing when the request is aborted. */
export function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function createBusyRetryStreamFn(deps: BusyRetryStreamDeps): ProviderStreamSimple {
  return (model, context, options) => {
    // Isolated requests can explicitly opt out of both client and busy retries.
    if (options?.disableContinuation === true && options.maxRetries === 0)
      return deps.delegate(model, context, options);
    return ai.lazyStream(model, async () => replayAttempts(deps, model, context, options));
  };
}

/** Exceptions and cancellations can occur before the provider creates a message. */
function failureEvent(
  model: Parameters<ProviderStreamSimple>[0],
  reason: ErrorEvent["reason"],
  errorMessage: string,
  partial?: AssistantMessage,
): ErrorEvent {
  const base = partial ?? {
    role: "assistant" as const,
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    timestamp: Date.now(),
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
  return { type: "error", reason, error: { ...base, stopReason: reason, errorMessage } };
}

async function* replayAttempts(
  deps: BusyRetryStreamDeps,
  ...params: Parameters<ProviderStreamSimple>
): AsyncGenerator<AssistantMessageEvent, void, undefined> {
  const [model, context, options] = params;
  const request = {};
  let attempt = 0;
  for (;;) {
    if (options?.signal?.aborted) {
      yield failureEvent(model, "aborted", "Aborted");
      return;
    }

    const response = observeProviderResponse(options, model.provider === "newapi");
    let pendingStart: StartEvent | undefined;
    let committed: AssistantMessage | undefined;
    let failure: ErrorEvent | undefined;
    try {
      const inner = deps.delegate(model, context, response.options);
      for await (const event of inner) {
        if (event.type === "start") {
          pendingStart = event;
          continue;
        }
        if (event.type === "error") {
          failure = event;
          break;
        }
        if (pendingStart) {
          yield pendingStart;
          pendingStart = undefined;
        }
        if (event.type === "done") {
          yield event;
          return;
        }
        committed = event.partial;
        yield event;
      }
    } catch (error) {
      response.onThrow(error);
      const cause = error && typeof error === "object" ? error : undefined;
      const reason = cause && "name" in cause && cause.name === "AbortError" ? "aborted" : "error";
      const text = cause && "message" in cause ? String(cause.message) : String(error);
      failure = failureEvent(model, reason, text, committed ?? pendingStart?.partial);
    }
    // A stream that closes without a terminal event would leave result() pending forever.
    failure ??= failureEvent(
      model,
      "error",
      "Stream ended before a terminal response event",
      committed ?? pendingStart?.partial,
    );
    if (options?.signal?.aborted && failure.reason !== "aborted") {
      failure = failureEvent(model, "aborted", "Aborted", committed ?? failure.error);
    }

    const retryable =
      !committed &&
      failure.reason === "error" &&
      failure.error.content.length === 0 &&
      isRetryableModelError(failure.error, response.status);
    const decision = retryable
      ? deps.plan(
          attempt + 1,
          parseBusyQueueHint(failure.error.errorMessage, response.retryAfterMs),
          request,
        )
      : undefined;
    if (!decision) {
      // Nothing to hide any more: hand the caller the response it was always going to see.
      if (pendingStart) yield pendingStart;
      yield failure;
      return;
    }
    attempt += 1;
    deps.onWait?.(decision);
    await deps.wait(decision.delayMs, options?.signal);
  }
}
