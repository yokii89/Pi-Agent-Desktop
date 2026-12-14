import { describe, expect, it } from "vitest";
import type { PiModelOption, PiModelState, ThinkingLevelId } from "../../shared/ipc";
import { resolveModelThinking, shouldRefreshLoadedModel } from "./modelThinking";

const option: PiModelOption = {
  provider: "local",
  modelId: "demo",
  label: "demo",
  availableThinkingLevels: ["low", "medium", "xhigh"],
};
const fallback: ThinkingLevelId[] = ["low", "medium", "high", "xhigh", "max"];
const state: PiModelState = {
  modelLabel: "demo",
  modelId: "demo",
  modelProvider: "local",
  thinkingLevel: "low",
  availableThinkingLevels: [],
};

describe("model thinking refresh", () => {
  it("preserves cold preference when valid, clamping unsupported levels from a cached catalog", () => {
    expect(resolveModelThinking(null, option, "medium", fallback)).toEqual({
      level: "medium",
      levels: option.availableThinkingLevels,
    });
    expect(resolveModelThinking(state, option, "high", fallback)).toEqual({
      level: "xhigh",
      levels: option.availableThinkingLevels,
    });
    expect(resolveModelThinking(null, undefined, "high", fallback)).toEqual({
      level: "high",
      levels: fallback,
    });
  });
  it("live RPC wins over catalog before and after first load", () => {
    expect(
      resolveModelThinking(
        { ...state, availableThinkingLevels: ["off"], thinkingLevel: "off" },
        option,
        "high",
        fallback,
      ),
    ).toEqual({ level: "off", levels: ["off"] });
    expect(
      resolveModelThinking(
        { ...state, availableThinkingLevels: ["low", "high"] },
        option,
        "high",
        fallback,
      ),
    ).toEqual({ level: "low", levels: ["low", "high"] });
  });
  it("refreshes on first success and after model changes, separately per instance", () => {
    const seen = new Map<string, string>();
    const message = {
      role: "assistant",
      provider: "local",
      model: "demo",
      content: [],
      stopReason: "toolUse",
    };
    for (const stopReason of ["error", "aborted"])
      expect(shouldRefreshLoadedModel(seen, "one", { ...message, stopReason })).toBe(false);
    expect(shouldRefreshLoadedModel(seen, "one", message)).toBe(true);
    expect(shouldRefreshLoadedModel(seen, "one", message)).toBe(false);
    expect(shouldRefreshLoadedModel(seen, "two", message)).toBe(true);
    expect(shouldRefreshLoadedModel(seen, "one", { ...message, model: "other" })).toBe(true);
    expect(shouldRefreshLoadedModel(seen, "one", message)).toBe(true);
  });
});
