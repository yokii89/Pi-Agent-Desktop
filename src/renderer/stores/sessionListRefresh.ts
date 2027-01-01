import type { SessionSummary } from "../../shared/ipc";

/** 串行合并历史读取；读取期间的新刷新必须补读，旧快照不能覆盖新会话。 */
export function createSessionListRefresh(
  read: () => Promise<SessionSummary[]>,
  apply: (sessions: SessionSummary[]) => void,
): () => Promise<SessionSummary[]> {
  let task: Promise<SessionSummary[]> | null = null;
  let dirty = false;
  // 同步抛错也先完成在途登记，再由 finally 解锁。
  const readSessions = async () => read();

  return () => {
    dirty = true;
    if (!task) {
      task = (async () => {
        try {
          let sessions: SessionSummary[];
          do {
            dirty = false;
            sessions = await readSessions();
          } while (dirty);
          apply(sessions);
          return sessions;
        } finally {
          task = null;
        }
      })();
    }
    return task;
  };
}
