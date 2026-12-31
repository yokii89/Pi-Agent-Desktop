export const DEFAULT_NATIVE_FEATURES = {
  images: true,
  newapi: true,
  retry: true,
  jobs: true,
  questions: true,
  plan: true,
  skills: true,
  agents: true,
  workflows: false,
  telegram: false,
};
export type NativeFeatures = typeof DEFAULT_NATIVE_FEATURES;
export type NativeFeature = keyof NativeFeatures;
export const nativeFeatureKeys = Object.keys(DEFAULT_NATIVE_FEATURES) as NativeFeature[];

/** Reject non-boolean options, especially truthy strings on opt-in bridges. */
export function nativeFeatures(value: unknown): NativeFeatures {
  const result = { ...DEFAULT_NATIVE_FEATURES };
  if (value && typeof value === "object")
    for (const key of nativeFeatureKeys) {
      const flag: unknown = Reflect.get(value, key);
      if (typeof flag === "boolean") result[key] = flag;
    }
  return result;
}
