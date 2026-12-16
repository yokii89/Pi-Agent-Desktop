import type { PiAgentEvent } from "../../shared/ipc";
import type { SessionAction } from "./sessionTranscript";

function changesMetrics(event: PiAgentEvent): boolean {
  return (
    (event.type === "message_start" && event.message.role === "user") ||
    (event.type === "message_end" && event.message.role === "assistant")
  );
}

/** 用量只依赖请求终值与用户轮次；正文、思考和工具增量复用上次快照。 */
export function changesContextUsageMetrics(action: SessionAction): boolean {
  switch (action.type) {
    case "event":
      return changesMetrics(action.event);
    case "events":
      return action.events.some(changesMetrics);
    case "clear":
    case "loadMessages":
    case "userMessage":
    case "discardOptimisticUser":
      return true;
    default:
      return false;
  }
}
