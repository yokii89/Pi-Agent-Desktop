import { createContext, type ReactNode, useContext, useMemo } from "react";
import type { SessionBucket } from "../../src/renderer/stores/sessionBuckets";
import type { SessionEntry } from "../../src/renderer/stores/sessionTranscript";
import { stats } from "./fixtures";

const meta = {
  activeSessionId: "bench",
  activeSessionFile: "bench.jsonl",
  phase: "running",
  compacting: false,
  processAlive: true,
  sessionStats: stats,
  contextWindow: 200000,
  refreshContextUsage: async () => {},
};
const ui = { locale: "zh-CN", showToast: () => {} };
const Transcript = createContext<SessionEntry[]>([]);
const Usage = createContext({
  entries: [] as SessionEntry[],
  sessionStats: stats,
  contextWindow: 200000,
});
let renders = 0;

/** 只替换应用的进程/导航外壳；被测浮窗、React、CSS 和会话 reducer 使用真实源码。 */
export function Boundary({ bucket, children }: { bucket: SessionBucket; children: ReactNode }) {
  const entries = bucket.contextUsageEntries ?? bucket.entries;
  const usage = useMemo(() => ({ entries, sessionStats: stats, contextWindow: 200000 }), [entries]);
  return (
    <Transcript.Provider value={bucket.entries}>
      <Usage.Provider value={usage}>{children}</Usage.Provider>
    </Transcript.Provider>
  );
}

export function useSessionMeta() {
  return meta;
}
export function useSessionEntries() {
  renders += 1;
  return useContext(Transcript);
}
export function useSessionContextUsage() {
  renders += 1;
  return useContext(Usage);
}
export function useUiStore() {
  return ui;
}
export const sessionService = { compact: async () => {} };
export function renderCount() {
  return renders;
}
