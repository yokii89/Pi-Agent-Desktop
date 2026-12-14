import { describe, expect, it } from "vitest";
import { mapAvailableThinkingLevels, mapModels } from "./piModelOptions";

const basic = { provider: "local", name: "Same", id: "demo:7b" };

describe("pi model projection", () => {
  it("keeps name, label, signed rank and order separate", () => {
    expect(
      mapModels({
        models: [
          { ...basic, label: " hf cache ", rank: 9 },
          { ...basic, id: "demo:8b", label: "preset", rank: -0.5 },
        ],
      }),
    ).toEqual([
      { provider: "local", modelId: "demo:7b", label: "Same", sourceLabel: "hf cache", rank: 9 },
      { provider: "local", modelId: "demo:8b", label: "Same", sourceLabel: "preset", rank: -0.5 },
    ]);
  });
  it("omits missing and invalid fields without substituting source for name", () => {
    const legacy = { provider: "local", modelId: "demo:7b", label: "Same" };
    expect(
      mapModels({
        models: [
          basic,
          { ...basic, label: "  ", rank: Infinity },
          { ...basic, label: 42, rank: "9" },
          { ...basic, name: null, label: "draft", rank: 0 },
        ],
      }),
    ).toEqual([
      legacy,
      legacy,
      legacy,
      { ...legacy, label: "local/demo:7b", sourceLabel: "draft", rank: 0 },
    ]);
  });
  it("derives non-contiguous levels without requiring off or minimal", () => {
    const map = { off: null, minimal: null, xhigh: "xhigh" };
    const levels = mapModels({
      models: [
        { ...basic, reasoning: true, thinkingLevelMap: { ...map, max: "max" } },
        { ...basic, reasoning: true, thinkingLevelMap: { ...map, high: null } },
        { ...basic, reasoning: false },
      ],
    }).map((m) => m.availableThinkingLevels);
    expect(levels).toEqual([
      ["low", "medium", "high", "xhigh", "max"],
      ["low", "medium", "xhigh"],
      ["off"],
    ]);
  });
  it("preserves the live RPC order, discarding duplicate or unknown levels", () => {
    expect(mapAvailableThinkingLevels({ levels: ["low", "other", "xhigh", "low"] })).toEqual([
      "low",
      "xhigh",
    ]);
    expect(mapAvailableThinkingLevels({})).toEqual([]);
  });
});
