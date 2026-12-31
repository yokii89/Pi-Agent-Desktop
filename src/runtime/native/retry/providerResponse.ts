import type { SimpleStreamOptions } from "@earendil-works/pi-ai";

/** Retry-After is in seconds or HTTP-date format. Some gateways also return milliseconds. */
export function parseRetryAfterHeaderMs(headers: unknown, now = Date.now()): number | undefined {
  if (!headers || typeof headers !== "object") return undefined;
  const read = (name: string): string => {
    if (headers instanceof Headers) return headers.get(name)?.trim() ?? "";
    const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
    return typeof entry?.[1] === "string" ? entry[1].trim() : "";
  };
  function duration(value: string, scale: number): number | undefined {
    if (!/^\d+(?:\.\d+)?$/.test(value)) return undefined;
    const ms = Math.ceil(Number(value) * scale);
    return Number.isFinite(ms) && ms > 0 ? ms : undefined;
  }
  const ms = duration(read("retry-after-ms"), 1);
  if (ms !== undefined) return ms;
  const value = read("retry-after");
  if (!/^[a-z]{3},/i.test(value)) return duration(value, 1000);
  const delta = Date.parse(value) - now;
  return delta > 0 ? delta : undefined;
}

/** Keep only the status and delay of the last response for this one provider attempt. */
export function observeProviderResponse(options: SimpleStreamOptions | undefined, newApi: boolean) {
  let status: number | undefined;
  let retryAfterMs: number | undefined;
  function observe(code: number, headers: unknown) {
    status = code >= 400 ? code : undefined;
    // A 200 SSE response can still carry a terminal queue rejection.
    retryAfterMs = parseRetryAfterHeaderMs(headers);
  }
  const request: SimpleStreamOptions = {
    ...options,
    onResponse(response, model) {
      observe(response.status, response.headers);
      return options?.onResponse?.(response, model);
    },
  };
  // Pi 1.4's OpenAI adapters only invoke onResponse on success. Observe the original
  // fetch response without consuming its body or firing the caller's hooks a second time.
  const fetch = options?.fetch ?? (newApi ? globalThis.fetch : undefined);
  if (fetch) {
    request.fetch = async (...args) => {
      status = undefined;
      retryAfterMs = undefined;
      const response = await fetch(...args);
      observe(response.status, response.headers);
      return response;
    };
  }
  return {
    options: request,
    get status() {
      return status;
    },
    get retryAfterMs() {
      return retryAfterMs;
    },
    onThrow(error: unknown) {
      if (!error || typeof error !== "object") return;
      const code =
        "status" in error ? error.status : "statusCode" in error ? error.statusCode : undefined;
      if (typeof code === "number" && code >= 400) status = code;
      if ("headers" in error) retryAfterMs = parseRetryAfterHeaderMs(error.headers) ?? retryAfterMs;
    },
  };
}
