import { describe, expect, it } from "vitest";
import type { PiModelOption } from "../../shared/ipc";
import { modelDisplayLabel, modelIdentity, searchModels } from "./modelOptions";
import {
  buildModelOverrideRows,
  filterModelOverrideRows,
  reuseModelOverrideRows,
} from "./modelOverrides";

const model: PiModelOption = { provider: "local", modelId: "a/b:high", label: "Same" };
const cached = { ...model, sourceLabel: "hf cache", rank: 9 };
const preset = { ...model, modelId: "a/b:low", sourceLabel: "preset", rank: 1 };

describe("model picker", () => {
  it("selects only the matching provider and full id, regardless of display name", () => {
    const selected = modelIdentity("local", "a/b:high");
    expect(modelIdentity("a/b", "c")).not.toBe(modelIdentity("a", "b/c"));
    const models = [cached, preset, { ...cached, provider: "alt" }];
    expect(models.filter((m) => modelIdentity(m.provider, m.modelId) === selected)).toEqual([
      cached,
    ]);
    expect(modelDisplayLabel(cached)).toBe("Same · hf cache");
    expect(modelDisplayLabel(model)).toBe("Same");
  });
  it("uses rank as a stable tie breaker, missing = 0, leaving original list intact", () => {
    const zero = { ...model, modelId: "z", rank: 0 };
    const models = [cached, model, zero, preset];
    expect(searchModels(models, " ")).toEqual([model, zero, preset, cached]);
    expect(searchModels(models, "SAME")).toEqual([model, zero, preset, cached]);
    expect(models[0]).toBe(cached);
    expect(searchModels([model, { ...model, modelId: "abc" }], "").map((m) => m.modelId)).toEqual([
      "a/b:high",
      "abc",
    ]);
  });
  it("prioritizes exact, prefix then substring and supports source and ID", () => {
    const exact = { ...model, modelId: "cache", rank: 100 };
    const prefix = { ...model, modelId: "cache-2", rank: 90 };
    expect(searchModels([cached, preset, prefix, exact], " CACHE ")).toEqual([
      exact,
      prefix,
      cached,
    ]);
    expect(searchModels([cached, preset], "hf cache")).toEqual([cached]);
    expect(searchModels([cached, preset], "b:low")).toEqual([preset]);
  });
  it("refreshes source and rank in reused override rows and scopes their search", () => {
    const first = buildModelOverrideRows([cached, preset], {}, null);
    const changed = { ...cached, rank: -1, sourceLabel: "draft" };
    const second = reuseModelOverrideRows(
      buildModelOverrideRows([changed, preset], {}, null),
      first,
    );
    expect(second[0]).not.toBe(first[0]);
    expect(second[1]).toBe(first[1]);
    expect(filterModelOverrideRows(second, "draft", "all")).toEqual([second[0]]);
    expect(filterModelOverrideRows(second, "draft", "modified")).toEqual([]);
  });
});
