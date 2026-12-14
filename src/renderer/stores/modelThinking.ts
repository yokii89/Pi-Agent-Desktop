import {
  clampThinkingLevel,
  type PiChatMessage,
  type PiModelOption,
  type PiModelState,
  type ThinkingLevelId,
} from "../../shared/ipc";

export interface ModelRefreshOptions {
  /** 已按激活厂商筛选的目录，避免冷切模型再短连。 */
  catalog?: readonly PiModelOption[];
  /** 只在用户主动打开思考控件时补查缺失的目录。 */
  probe?: boolean;
}

/** 冷态沿用用户偏好；存活会话的档位与当前值始终优先取 RPC。 */
export function resolveModelThinking(
  state: PiModelState | null,
  option: PiModelOption | undefined,
  preferred: ThinkingLevelId,
  fallback: ThinkingLevelId[],
) {
  if (state?.availableThinkingLevels.length) {
    const levels = state.availableThinkingLevels;
    return { level: clampThinkingLevel(state.thinkingLevel, levels), levels };
  }
  const levels = option?.availableThinkingLevels;
  if (levels?.length) return { level: clampThinkingLevel(preferred, levels), levels };
  return { level: preferred, levels: fallback };
}

/** 本地模板可能在第一次实际生成后才提供能力。失败不消费刷新机会，重复消息不发 RPC。 */
export function shouldRefreshLoadedModel(
  previous: Map<string, string>,
  sessionId: string,
  message: PiChatMessage,
): boolean {
  if (
    message.role !== "assistant" ||
    message.stopReason === "error" ||
    message.stopReason === "aborted"
  )
    return false;
  const key = JSON.stringify([message.provider, message.model]);
  if (!message.provider || !message.model || previous.get(sessionId) === key) return false;
  previous.set(sessionId, key);
  return true;
}
