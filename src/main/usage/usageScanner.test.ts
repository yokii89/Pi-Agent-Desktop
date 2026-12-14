import { describe, expect, it, vi } from "vitest";
import { resolveUsageProject } from "../../shared/usage";
import { aggregateUsage } from "./usageAggregate";
import { parseUsageRecord } from "./usageScanner";

vi.mock("../session/sessionHistory", () => ({ collectSessionFiles: async () => [] }));

const usage = {
  input: 1,
  output: 2,
  cacheRead: 3,
  cacheWrite: 4,
  totalTokens: 10,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 },
};

describe("usage source scan and aggregation", () => {
  it("counts each persisted Pi usage record once and keeps assistant output as a subset", () => {
    const now = new Date(2026, 0, 2, 12).getTime();
    const records: unknown[] = [
      {
        type: "message",
        message: {
          role: "assistant",
          timestamp: now,
          provider: "anthropic",
          model: "sonnet",
          usage,
        },
      },
      { type: "message", message: { role: "toolResult", timestamp: now, usage } },
      {
        type: "usage",
        timestamp: new Date(now + 1).toISOString(),
        kind: "cache_warm",
        provider: "anthropic",
        model: "sonnet",
        usage,
      },
      { type: "usage", timestamp: new Date(now + 2).toISOString(), kind: "extension-task", usage },
      { type: "compaction", timestamp: new Date(now + 3).toISOString(), usage },
      { type: "branch_summary", timestamp: new Date(now + 4).toISOString(), usage },
      {
        type: "message",
        message: {
          role: "assistant",
          timestamp: now + 5,
          provider: "unknown",
          model: "unknown",
          usage,
        },
      },
      { type: "compaction", timestamp: new Date(now + 6).toISOString() },
      { type: "message", message: { role: "user", timestamp: now, usage } },
    ];
    const entries = records
      .map((record) => parseUsageRecord(record, now))
      .filter((entry) => entry !== null);
    const report = aggregateUsage(
      [
        {
          file: "session.jsonl",
          project: resolveUsageProject("C:/project", "--C--project--"),
          entries,
        },
      ],
      null,
      now + 10,
      { scope: "all", granularity: "day" },
    );

    expect(report.totals).toMatchObject({
      records: 7,
      assistantMessages: 2,
      sessions: 1,
      input: 7,
      output: 14,
      totalTokens: 70,
      cost: 0.07,
    });
    expect(report.byDay[0]).toMatchObject({ output: 14, assistantOutput: 4 });
    expect(report.bySource.map(({ source, records: count }) => [source, count])).toEqual([
      ["assistant", 2],
      ["tool", 1],
      ["cache_warm", 1],
      ["other_usage", 1],
      ["compaction", 1],
      ["branch_summary", 1],
    ]);
    expect(report.byModel.find((row) => row.unknownModel)?.totalTokens).toBe(40);
    expect(
      report.byModel.find((row) => row.provider === "unknown" && !row.unknownModel),
    ).toMatchObject({
      modelId: "unknown",
      totalTokens: 10,
    });

    const assistantOnly = aggregateUsage(
      [
        {
          file: "session.jsonl",
          project: resolveUsageProject("C:/project", "--C--project--"),
          entries,
        },
      ],
      null,
      now + 10,
      { scope: "assistant", granularity: "day" },
    );
    expect(assistantOnly.totals.records).toBe(2);
    expect(assistantOnly.totals.totalTokens).toBe(20);
    expect(assistantOnly.byDay[0].assistantOutput).toBe(4);
  });
});
