import { useCallback, useEffect, useRef, useState } from "react";
import type { PiAgentEvent, SessionId } from "../../../../shared/ipc";
import { sessionService } from "../../../services/sessionService";
import { createBuddyActivityTracker } from "./buddyActivity";
import type { BuddyFeedback } from "./buddyFeedback";

type BuddyTracker = ReturnType<typeof createBuddyActivityTracker>;

function startsActivity(event: PiAgentEvent): boolean {
  return (
    event.type === "agent_start" ||
    event.type === "tool_execution_start" ||
    event.type === "auto_retry_start" ||
    (event.type === "message_start" && event.message.role === "user")
  );
}

/**
 * 只订阅运行边界，不订阅逐 token 变化的 entries。
 * 后台会话只保留在途活动，回到该会话时可恢复工具/重试状态，不补播已发生的情绪。
 */
export function useBuddyMood(sessionId: SessionId | null): BuddyFeedback | null {
  const [mood, setMood] = useState<{
    sessionId: SessionId;
    feedback: BuddyFeedback | null;
  } | null>(null);
  const activeId = useRef(sessionId);
  activeId.current = sessionId;
  const trackers = useRef(new Map<SessionId, BuddyTracker>());

  const getTracker = useCallback((id: SessionId): BuddyTracker => {
    const existing = trackers.current.get(id);
    if (existing) return existing;
    const tracker = createBuddyActivityTracker(
      id,
      (feedback) => {
        if (activeId.current === id) setMood({ sessionId: id, feedback });
      },
      false,
    );
    trackers.current.set(id, tracker);
    return tracker;
  }, []);

  useEffect(() => {
    for (const [id, tracker] of trackers.current) {
      if (id === sessionId) continue;
      tracker.setActive(false);
      if (tracker.isIdle()) {
        tracker.dispose();
        trackers.current.delete(id);
      }
    }
    setMood(sessionId ? { sessionId, feedback: getTracker(sessionId).setActive(true) } : null);
  }, [sessionId, getTracker]);

  useEffect(() => {
    const unsubscribe = sessionService.subscribe((message) => {
      const existing = trackers.current.get(message.sessionId);
      // 挂载前已经启动的后台会话可能只剩 delta；不能为每个 token 新建再释放 tracker。
      if (
        !existing &&
        !(message.type === "event" && startsActivity(message.payload)) &&
        !(message.type === "eventBatch" && message.payload.some(startsActivity))
      )
        return;
      const tracker = existing ?? getTracker(message.sessionId);
      const active = message.sessionId === activeId.current;
      tracker.setActive(active);
      tracker.handle(message);
      if (!active && tracker.isIdle()) {
        tracker.dispose();
        trackers.current.delete(message.sessionId);
      }
    });
    return () => {
      unsubscribe();
      for (const tracker of trackers.current.values()) tracker.dispose();
      trackers.current.clear();
    };
  }, [getTracker]);

  return mood && mood.sessionId === sessionId ? mood.feedback : null;
}
