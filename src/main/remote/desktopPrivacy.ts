import type { RemoteMessage } from "./readOnlyBridge";

/** Desktop context can influence later replies. Existing mobile grants cannot read that context. */
export function containsDesktopContext(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  // Raw SDK contexts may have already discarded the summary's original source messages.
  if (item.role === "branchSummary" || item.role === "compactionSummary") return true;
  if (typeof item.toolName === "string" && item.toolName.startsWith("computer_")) return true;
  if (
    item.details &&
    typeof item.details === "object" &&
    "desktopPrivate" in item.details &&
    item.details.desktopPrivate === true
  )
    return true;
  return (
    Array.isArray(item.content) &&
    item.content.some(
      (part: unknown) =>
        !!part &&
        typeof part === "object" &&
        "type" in part &&
        part.type === "toolCall" &&
        "name" in part &&
        typeof part.name === "string" &&
        part.name.startsWith("computer_"),
    )
  );
}

/** Once a branch has desktop context, later assistant/tool text remains local to this computer. */
export function desktopStatusOnly<T extends RemoteMessage>(message: T): T {
  if (message.role === "user") return message;
  return {
    ...message,
    text: "Desktop activity is available on this computer.",
    images: undefined,
    toolKind: undefined,
    isError: undefined,
    modelError: undefined,
  };
}
