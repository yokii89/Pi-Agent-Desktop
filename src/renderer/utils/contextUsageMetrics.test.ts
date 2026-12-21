import { afterEach, describe, expect, it, vi } from "vitest";
import type { PiUsage } from "../../shared/ipc";
import { type AssistantEntry, sessionEntriesReducer } from "../stores/sessionTranscript";
import { deriveContextUsageMetrics, measureRequest } from "./contextUsageMetrics";

const usage: PiUsage = {
  input: 500,
  output: 200,
  cacheRead: 9000,
  cacheWrite: 500,
  totalTokens: 10200,
};
const response = (id: string, output = 200, durationMs = 1000): AssistantEntry => ({
  kind: "assistant",
  id,
  blocks: [],
  usage: { ...usage, output },
  startedAt: 1000,
  firstTokenAt: 1200,
  at: 1000 + durationMs,
});

afterEach(() => vi.restoreAllMocks());

describe("context usage metrics", () => {
  it("includes cache writes in the latest prompt denominator without using cumulative totals", () => {
    const metrics = deriveContextUsageMetrics([
      response("one"),
      { ...response("two"), usage: { ...usage, input: 1000, cacheRead: 8000, cacheWrite: 1000 } },
    ]);
    expect(metrics.promptTokens).toBe(10000);
    expect(metrics.cacheHitPercent).toBe(80);
    expect(metrics.lastRequestAt).toBe(1000);
  });

  it("does not infer speed or first token latency from restored history or incomplete streams", () => {
    expect(
      measureRequest({ ...response("history"), startedAt: undefined, firstTokenAt: undefined }),
    ).toBeNull();
    expect(measureRequest({ ...response("incomplete"), at: null })).toBeNull();
    expect(measureRequest({ ...response("zero"), at: 1000 })).toBeNull();
    expect(
      deriveContextUsageMetrics([
        { ...response("history"), startedAt: undefined, firstTokenAt: undefined },
      ]).sessionSpeed,
    ).toBeNull();
    expect(deriveContextUsageMetrics([]).cacheHitPercent).toBeNull();
  });

  it("weights request speed by full request time and resets turn metrics at a new user message", () => {
    const metrics = deriveContextUsageMetrics([
      response("one", 100, 1000),
      { kind: "user", id: "user", text: "next" },
      response("two", 900, 3000),
    ]);
    expect(metrics.sessionSpeed).toBe(250);
    expect(metrics.turnSpeed).toBe(300);
    expect(metrics.latest?.firstTokenMs).toBe(200);
    expect(metrics.recent).toHaveLength(2);
    expect(
      deriveContextUsageMetrics(
        Array.from({ length: 15 }, (_, i) => response(String(i))),
      ).recent.map((x) => x.id),
    ).toEqual(Array.from({ length: 12 }, (_, i) => String(i + 3)));
  });

  it("includes the wait for response headers in first-token latency and request speed", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(6000);
    let entries = sessionEntriesReducer([], {
      type: "event",
      event: {
        type: "message_start",
        message: { role: "assistant", content: [], timestamp: 1000 },
      },
    });
    clock.mockReturnValue(6100);
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "answer", contentIndex: 0 },
      },
    });
    clock.mockReturnValue(7100);
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "message_end",
        message: { role: "assistant", content: [{ type: "text", text: "answer" }], usage },
      },
    });
    const metrics = deriveContextUsageMetrics(entries);
    expect(metrics.lastRequestAt).toBe(1000);
    expect(metrics.latest).toMatchObject({ firstTokenMs: 5100, durationMs: 6100 });
    expect(metrics.latest?.tokensPerSecond).toBeCloseTo(200 / 6.1);
  });

  it.each([undefined, -1, Number.NaN, Number.POSITIVE_INFINITY, 8000])(
    "falls back to receipt time for an unusable request timestamp: %s",
    (timestamp) => {
      vi.spyOn(Date, "now").mockReturnValue(6000);
      const entries = sessionEntriesReducer([], {
        type: "event",
        event: {
          type: "message_start",
          message: { role: "assistant", content: [], timestamp },
        },
      });
      expect(entries.at(-1)).toMatchObject({ kind: "assistant", startedAt: 6000 });
    },
  );

  it("records the first actual delta once and preserves authoritative usage at message end", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    let entries = sessionEntriesReducer([], {
      type: "event",
      event: { type: "message_start", message: { role: "assistant", content: [] } },
    });
    clock.mockReturnValue(1100);
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "message_update",
        assistantMessageEvent: { type: "text_start", contentIndex: 0 },
      },
    });
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "", contentIndex: 0 },
      },
    });
    clock.mockReturnValue(1200);
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "message_update",
        assistantMessageEvent: { type: "thinking_delta", delta: "thinking", contentIndex: 1 },
      },
    });
    clock.mockReturnValue(1500);
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "answer", contentIndex: 0 },
      },
    });
    clock.mockReturnValue(2200);
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "message_end",
        message: { role: "assistant", content: [{ type: "text", text: "answer" }], usage },
      },
    });
    expect(deriveContextUsageMetrics(entries).latest).toMatchObject({
      firstTokenMs: 200,
      durationMs: 1200,
      tokensPerSecond: 200000 / 1200,
    });
    const restored = sessionEntriesReducer([], {
      type: "loadMessages",
      messages: [
        { role: "assistant", content: [{ type: "text", text: "saved" }], usage, timestamp: 2200 },
      ],
    });
    expect(deriveContextUsageMetrics(restored)).toMatchObject({
      latestUsage: usage,
      cacheHitPercent: 90,
      latest: null,
    });
  });
});
