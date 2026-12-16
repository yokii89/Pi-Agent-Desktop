import type { SessionEntry } from "../../src/renderer/stores/sessionTranscript";
import type { PiAgentEvent, PiSessionStats, PiUsage } from "../../src/shared/ipc";

export const usage: PiUsage = {
  input: 500,
  output: 200,
  cacheRead: 9000,
  cacheWrite: 500,
  totalTokens: 10200,
};
export const stats: PiSessionStats = {
  tokens: { total: 1000000, input: 50000, output: 20000, cacheRead: 900000, cacheWrite: 30000 },
  cost: 1.25,
  contextUsage: { tokens: 100000, contextWindow: 200000, percent: 50 },
};

/** 确定性混合语料，同时覆盖长正文、CJK、工具结果和已测量请求。 */
export function corpus(turns: number) {
  const entries: SessionEntry[] = [];
  const messages: unknown[] = [];
  const question = "检查上下文与缓存，preserve request timing and tools. ".repeat(6);
  const answer = "已完成处理，the model response contains ordinary Markdown.\n".repeat(12);
  const output = "tool output: 日志行与文件内容，0123456789abcdef\n".repeat(32);
  for (let i = 0; i < turns; i++) {
    const startedAt = 1000000 + i * 10000;
    entries.push(
      { kind: "user", id: `user-${i}`, text: question },
      {
        kind: "assistant",
        id: `assistant-${i}`,
        blocks: [{ kind: "text", text: answer, contentIndex: 0 }],
        usage,
        startedAt,
        firstTokenAt: startedAt + 200,
        at: startedAt + 1200,
      },
    );
    messages.push(
      { role: "user", content: [{ type: "text", text: question }] },
      { role: "assistant", content: [{ type: "text", text: answer }], usage },
      { role: "toolResult", content: [{ type: "text", text: output }] },
    );
  }
  const commands = Array.from({ length: 40 }, (_, i) => ({
    name: `skill-${i}`,
    description: "Skill metadata for a repeatable context benchmark.",
    source: "skill",
  }));
  return { entries, messages, commands };
}

export const streamEvents: PiAgentEvent[] = Array.from({ length: 300 }, (_, index) => ({
  type: "message_update",
  assistantMessageEvent: {
    type: index % 3 === 0 ? "thinking_delta" : "text_delta",
    contentIndex: index % 3 === 0 ? 1 : 0,
    delta: "streamed output ",
  },
}));
export const startEvent: PiAgentEvent = {
  type: "message_start",
  message: { role: "assistant", content: [], timestamp: 1000000 },
};
export const endEvent: PiAgentEvent = {
  type: "message_end",
  message: { role: "assistant", content: [{ type: "text", text: "completed response" }], usage },
};
