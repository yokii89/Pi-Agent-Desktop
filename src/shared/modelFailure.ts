// Older pi versions can persist a user cancellation with stopReason "error".
const cancellations = new Set([
  "this operation was aborted",
  "the operation was aborted",
  "request was aborted",
  "operation aborted",
  "request aborted",
  "aborted",
  "retry cancelled",
  "retry canceled",
  "已中断",
  "请求已中断",
]);

/** Match only known cancellation phrases, independent of the current UI locale. */
export function isAbortErrorMessage(value: unknown): boolean {
  return (
    typeof value === "string" &&
    cancellations.has(
      value
        .trim()
        .toLowerCase()
        .replace(/[.。]$/, ""),
    )
  );
}

/** An empty detail still represents a visible failure. */
export function modelFailure(message: {
  role?: unknown;
  stopReason?: unknown;
  errorMessage?: unknown;
}): string | undefined {
  if (message.role !== "assistant" || message.stopReason !== "error") return undefined;
  const detail = typeof message.errorMessage === "string" ? message.errorMessage.trim() : "";
  return isAbortErrorMessage(detail) ? undefined : detail;
}
