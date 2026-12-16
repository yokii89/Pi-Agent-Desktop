import type { PiAgentEvent, SessionId, SessionPushMessage } from "../../../../shared/ipc";
import { classifyTool } from "../../../stores/toolPayload";
import { createSessionRunSignalTracker } from "../../../utils/sessionRunSignals";
import { BUDDY_FEEDBACK_MS, type BuddyFeedback } from "./buddyFeedback";

const READING: BuddyFeedback = { pose: "eating", status: "reading" };
const EDITING: BuddyFeedback = { pose: "happy", status: "editing" };
const WORKING: BuddyFeedback = { pose: "thinking", status: "working" };
const RETRYING: BuddyFeedback = { pose: "tilt", status: "retrying" };

function toolFeedback(name: string): BuddyFeedback {
  const kind = classifyTool(name);
  if (kind === "read" || kind === "search" || kind === "diff") return READING;
  if (kind === "write" || kind === "edit") return EDITING;
  if (name === "web_search" || name === "web_fetch") return READING;
  return WORKING;
}

/**
 * 当前会话的低频运行反馈：只在工具边界、重试与运行收口时发布变化。
 * 工具以调用 id 登记，嵌套或并行调用结束后回到仍在执行的工具，delta 不触发表情更新。
 */
export function createBuddyActivityTracker(
  sessionId: SessionId,
  emit: (feedback: BuddyFeedback | null) => void,
  initiallyActive = true,
) {
  const tools = new Map<string, BuddyFeedback>();
  let active = initiallyActive;
  let running = false;
  let retrying = false;
  let mood: BuddyFeedback | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let published: BuddyFeedback | null = null;
  let disposed = false;

  const currentFeedback = (): BuddyFeedback | null =>
    retrying ? RETRYING : (mood ?? [...tools.values()].at(-1) ?? null);
  const publish = (): void => {
    if (disposed || !active) return;
    const feedback = currentFeedback();
    if (feedback?.pose === published?.pose && feedback?.status === published?.status) return;
    published = feedback;
    emit(feedback);
  };
  const clearMood = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    mood = null;
  };
  const show = (feedback: BuddyFeedback, ms: number): void => {
    clearMood();
    if (!active) return;
    mood = feedback;
    timer = setTimeout(() => {
      timer = null;
      mood = null;
      publish();
    }, ms);
  };
  const trackRun = createSessionRunSignalTracker((_, signal) => {
    if (signal.kind === "started") {
      tools.clear();
      retrying = false;
      // pi 的投喂与 agent_start 顺序均可成立；新运行不能沿用上一轮终态。
      if (mood?.status !== "feeding") clearMood();
      return;
    }
    tools.clear();
    retrying = false;
    switch (signal.kind) {
      case "completed":
        show({ pose: "celebration", status: "success" }, BUDDY_FEEDBACK_MS.celebration);
        return;
      case "failed":
      case "crashed":
        show({ pose: "dizzy", status: "error" }, BUDDY_FEEDBACK_MS.error);
        return;
      case "interrupted":
      case "truncated":
        show({ pose: "sad", status: "interrupted" }, BUDDY_FEEDBACK_MS.interrupted);
        return;
    }
  });

  const applyEvent = (event: PiAgentEvent): boolean => {
    if (event.type === "message_update" || event.type === "tool_execution_update") return false;
    switch (event.type) {
      case "agent_start":
        running = true;
        break;
      case "message_start":
        if (event.message.role === "user") {
          show({ pose: "eating", status: "feeding" }, BUDDY_FEEDBACK_MS.feeding);
        }
        break;
      case "tool_execution_start":
        clearMood();
        tools.set(event.toolCallId, toolFeedback(event.toolName));
        break;
      case "tool_execution_end": {
        const known = tools.delete(event.toolCallId);
        if (event.isError && known) {
          show({ pose: "angry", status: "toolError" }, BUDDY_FEEDBACK_MS.toolError);
        }
        break;
      }
      case "auto_retry_start":
        clearMood();
        tools.clear();
        retrying = true;
        break;
      case "auto_retry_end":
        retrying = false;
        break;
      case "compaction_start":
        clearMood();
        tools.clear();
        break;
      case "agent_end":
        tools.clear();
        if (!event.willRetry) {
          running = false;
          retrying = false;
        }
        break;
      case "agent_settled":
        running = false;
        tools.clear();
        retrying = false;
        break;
    }
    trackRun({ sessionId, type: "event", payload: event });
    return true;
  };

  return {
    /** 换会话时只恢复仍在执行的活动；离开期间的投喂、完成和失败情绪不补播。 */
    setActive(next: boolean): BuddyFeedback | null {
      if (disposed) return null;
      if (active !== next) {
        clearMood();
        active = next;
        published = active ? currentFeedback() : null;
      }
      return active ? currentFeedback() : null;
    },
    /** 后台无运行/工具/重试时即可释放该实例的装饰状态。 */
    isIdle(): boolean {
      return !running && !retrying && tools.size === 0;
    },
    /** 订阅者先按会话隔离，再按批次发布最终表情，后台事件与逐字增量均不引起更新。 */
    handle(message: SessionPushMessage): void {
      if (disposed || message.sessionId !== sessionId) return;
      if (message.type === "event") {
        if (!applyEvent(message.payload)) return;
      } else if (message.type === "eventBatch") {
        let changed = false;
        for (const event of message.payload) {
          if (applyEvent(event)) changed = true;
        }
        if (!changed) return;
      } else {
        if (message.type === "exit") {
          running = false;
          tools.clear();
          retrying = false;
          clearMood();
        }
        trackRun(message);
      }
      publish();
    },
    /** 卸载或切换会话后，旧计时器和迟到事件都不得再发布表情。 */
    dispose(): void {
      disposed = true;
      tools.clear();
      clearMood();
    },
  };
}
