import path from "node:path";

/** Benchmark-only boundaries: no Electron profile or real user settings are loaded. */
export function getSettings() {
  return { projects: [{ dir: "C:/bench" }], archivedSessions: {} as Record<string, number> };
}
export function updateSettings() {}
export function getPiAgentDir(): string {
  const root = process.env.PIDESK_HISTORY_BENCH_CORPUS;
  if (!root) throw new Error("Missing isolated benchmark corpus");
  return path.resolve(root);
}
export const shell = {};
