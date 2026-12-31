/** Only native project-relative plan artifacts can be offered to a fresh desktop session. */
export function nativePlanPath(path: unknown): string | undefined {
  return typeof path === "string" &&
    /^\.pi\/yoki\/artifacts\/plans\/[a-z0-9_-]{1,120}\.md$/.test(path)
    ? path
    : undefined;
}
