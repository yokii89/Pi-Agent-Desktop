import { afterEach, describe, expect, it, vi } from "vitest";
import type { PiAgentEvent, PiChatMessage, PiUsage } from "../../shared/ipc";
import { deriveContextUsageMetrics } from "../utils/contextUsageMetrics";
import {
  applyEntries,
  createBucketsState,
  emptyBucket,
  loadMessagesIntoBucket,
  patchBucket,
  setActiveKey,
} from "./sessionBuckets";

const usage: PiUsage = {
  input: 500,
  output: 200,
  cacheRead: 9000,
  cacheWrite: 500,
  totalTokens: 10200,
};
const history: PiChatMessage[] = [
  { role: "user", content: [{ type: "text", text: "old question" }] },
  { role: "assistant", content: [{ type: "text", text: "old answer" }], usage },
];

afterEach(() => vi.restoreAllMocks());

describe("context usage snapshots", () => {
  it("keeps statistics stable through text, thinking and tool updates, then publishes final usage", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    let state = loadMessagesIntoBucket(createBucketsState(), "a", history);
    state = applyEntries(state, "a", { type: "userMessage", text: "next" });
    const snapshot = state.buckets.get("a")?.contextUsageEntries;
    const events: PiAgentEvent[] = [
      { type: "agent_start" },
      { type: "message_start", message: { role: "assistant", content: [], timestamp: 1000 } },
      {
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "answer" },
      },
      {
        type: "message_update",
        assistantMessageEvent: { type: "thinking_delta", contentIndex: 1, delta: "thinking" },
      },
      { type: "tool_execution_start", toolCallId: "read", toolName: "read", args: {} },
      {
        type: "tool_execution_update",
        toolCallId: "read",
        partialResult: { content: [{ type: "text", text: "partial" }] },
      },
      {
        type: "tool_execution_end",
        toolCallId: "read",
        result: { content: [{ type: "text", text: "done" }] },
      },
    ];
    for (const event of events) {
      clock.mockReturnValue(1200);
      state = applyEntries(state, "a", { type: "event", event });
      const bucket = state.buckets.get("a");
      expect(bucket?.contextUsageEntries).toBe(snapshot);
      expect(deriveContextUsageMetrics(bucket?.contextUsageEntries ?? [])).toEqual(
        deriveContextUsageMetrics(bucket?.entries ?? []),
      );
    }
    clock.mockReturnValue(2200);
    state = applyEntries(state, "a", {
      type: "event",
      event: {
        type: "message_end",
        message: { role: "assistant", content: [{ type: "text", text: "answer" }], usage },
      },
    });
    const bucket = state.buckets.get("a");
    expect(bucket?.contextUsageEntries).toBe(bucket?.entries);
    expect(deriveContextUsageMetrics(bucket?.contextUsageEntries ?? [])).toMatchObject({
      latestUsage: usage,
      latest: { firstTokenMs: 200, tokensPerSecond: 200000 / 1200 },
      turnSpeed: 200000 / 1200,
    });
  });

  it("resets a new user turn, preserves queued continuations, and handles a mixed event batch", () => {
    const measured = {
      kind: "assistant" as const,
      id: "measured",
      blocks: [],
      startedAt: 1000,
      firstTokenAt: 1200,
      at: 2200,
      usage,
    };
    let state = patchBucket(createBucketsState(), "a", { entries: [measured] });
    state = applyEntries(state, "a", { type: "userMessage", text: "steer", continuesTurn: true });
    expect(
      deriveContextUsageMetrics(state.buckets.get("a")?.contextUsageEntries ?? []).turnSpeed,
    ).toBe(200000 / 1200);
    state = applyEntries(state, "a", {
      type: "events",
      events: [
        { type: "agent_settled" },
        {
          type: "message_start",
          message: {
            role: "user",
            content: [{ type: "text", text: "remote next" }],
            timestamp: 3000,
          },
        },
        { type: "message_start", message: { role: "assistant", content: [] } },
        {
          type: "message_update",
          assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "partial" },
        },
      ],
    });
    expect(
      deriveContextUsageMetrics(state.buckets.get("a")?.contextUsageEntries ?? []),
    ).toMatchObject({ turnSpeed: null, sessionSpeed: 200000 / 1200 });
  });

  it("publishes disk reconciliation, optimistic rollback and clear without crossing sessions", () => {
    let state = loadMessagesIntoBucket(createBucketsState(), "a", history);
    state = loadMessagesIntoBucket(state, "b", history);
    const background = state.buckets.get("b")?.contextUsageEntries;
    state = setActiveKey(state, "b");
    state = applyEntries(state, "a", {
      type: "userMessage",
      text: "new question",
      optimistic: true,
      id: "pending",
    });
    const pending = state.buckets.get("a")?.contextUsageEntries;
    state = applyEntries(state, "a", { type: "discardOptimisticUser", id: "pending" });
    expect(state.buckets.get("a")?.contextUsageEntries).not.toBe(pending);
    state = loadMessagesIntoBucket(state, "a", [
      ...history,
      { role: "user", content: [{ type: "text", text: "disk next" }] },
    ]);
    const bucket = state.buckets.get("a");
    expect(bucket?.contextUsageEntries).toBe(bucket?.entries);
    expect(deriveContextUsageMetrics(bucket?.contextUsageEntries ?? [])).toEqual(
      deriveContextUsageMetrics(bucket?.entries ?? []),
    );
    const migrated = emptyBucket("authoritative", {
      entries: bucket?.entries,
      contextUsageEntries: bucket?.contextUsageEntries,
    });
    expect(migrated.contextUsageEntries).toBe(bucket?.contextUsageEntries);
    state = applyEntries(state, "a", { type: "clear" });
    expect(
      deriveContextUsageMetrics(state.buckets.get("a")?.contextUsageEntries ?? []),
    ).toMatchObject({ latest: null, latestUsage: null, sessionSpeed: null });
    expect(state.buckets.get("b")?.contextUsageEntries).toBe(background);
  });
});
