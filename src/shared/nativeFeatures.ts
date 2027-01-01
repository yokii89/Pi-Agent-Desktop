export const DEFAULT_NATIVE_FEATURES = {
  computer: false,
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

/** Capability ownership is independent of its SDK adapter and user-facing switch. */
export const NATIVE_CAPABILITY_TIERS = ["application", "sessionTasks", "runtime"] as const;
export type NativeCapabilityTier = (typeof NATIVE_CAPABILITY_TIERS)[number];
export const NATIVE_CAPABILITIES = {
  computer: { tier: "application", feature: "computer" },
  telegram: { tier: "application", feature: "telegram" },
  skills: { tier: "application", feature: "skills" },
  newapi: { tier: "application", feature: "newapi" },
  voice: { tier: "application", feature: null },
  jobs: { tier: "sessionTasks", feature: "jobs" },
  agents: { tier: "sessionTasks", feature: "agents" },
  planFiles: { tier: "sessionTasks", feature: "plan" },
  tools: { tier: "runtime", feature: null },
  retry: { tier: "runtime", feature: "retry" },
  questions: { tier: "runtime", feature: "questions" },
  plan: { tier: "runtime", feature: "plan" },
  workflows: { tier: "runtime", feature: "workflows" },
} as const satisfies Record<string, { tier: NativeCapabilityTier; feature: NativeFeature | null }>;
export type NativeCapability = keyof typeof NATIVE_CAPABILITIES;

/** 仅声明会在 session_start 注册的常驻侧栏面板，供静态目录和 Runtime 共用。 */
export const NATIVE_PANEL_IDS = {
  jobs: "bash-jobs",
  agents: "subagents",
  telegram: "telegram-bridge",
} as const satisfies Partial<Record<NativeFeature, string>>;
export type NativePanelFeature = keyof typeof NATIVE_PANEL_IDS;
export const nativeCatalogFeatures = [
  ...(Object.keys(NATIVE_PANEL_IDS) as NativePanelFeature[]),
  "plan",
] as const;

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
