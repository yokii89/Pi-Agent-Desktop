import { describe, expect, it } from "vitest";
import { mapSessionStats } from "./sessionStats";

describe("get_session_stats", () => {
  it("保留累计值，不把推理、图片或当前上下文另加进总量", () => {
    const tokens = { input: 10, output: 20, cacheRead: 30, cacheWrite: 40, total: 100 };
    const contextUsage = { tokens: 5, contextWindow: 200, percent: 2.5 };
    expect(
      mapSessionStats({
        tokens: { ...tokens, reasoning: 7, imageOutput: 5 },
        cost: 0.25,
        contextUsage,
      }),
    ).toEqual({ tokens, cost: 0.25, contextUsage });
  });

  it("无上下文窗口仍显示全来源统计，累计值互相独立", () => {
    const totals = { tokens: { total: 210, input: 210 }, cost: 2.1 };
    expect(mapSessionStats(totals)).toEqual(totals);
    expect(mapSessionStats({ ...totals, contextUsage: { contextWindow: 0 } })).toEqual(totals);
    expect(mapSessionStats({ tokens: { total: 0, output: -1 }, cost: -2 })).toEqual({
      tokens: { total: 0 },
    });
    expect(mapSessionStats({ tokens: { total: Number.NaN }, cost: 0 })).toEqual({ cost: 0 });
  });

  it("兼容只有上下文的回复及压缩后暂时未知的值", () => {
    const contextUsage = { tokens: null, contextWindow: 4096, percent: null };
    expect(mapSessionStats({ contextUsage })).toEqual({ contextUsage });
    expect(
      mapSessionStats({ tokens: null, contextUsage: { contextWindow: Infinity }, cost: "2" }),
    ).toEqual({});
  });
});
