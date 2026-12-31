import type { SettingsManager } from "@earendil-works/pi-coding-agent";

export type PiSdk = typeof import("@earendil-works/pi-coding-agent");

/** 默认不读项目配置；显式拒绝始终优先于全局的默认信任策略。 */
export function runtimeSettings(sdk: PiSdk, cwd: string, agentDir: string): SettingsManager {
  const settings = sdk.SettingsManager.create(cwd, agentDir, { projectTrusted: false });
  const decision = new sdk.ProjectTrustStore(agentDir).get(cwd);
  settings.setProjectTrusted(decision ?? settings.getDefaultProjectTrust() === "always");
  return settings;
}
