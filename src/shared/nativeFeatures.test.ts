import { expect, it } from "vitest";
import { DEFAULT_NATIVE_FEATURES, nativeFeatures } from "./nativeFeatures";

it.each([true, false])(
  "ignores the retired skill manager preference (%s) and keeps other choices",
  (skills) => {
    expect(nativeFeatures({ skills, plan: false, newapi: false, telegram: true })).toEqual({
      ...DEFAULT_NATIVE_FEATURES,
      plan: false,
      newapi: false,
      telegram: true,
    });
  },
);
