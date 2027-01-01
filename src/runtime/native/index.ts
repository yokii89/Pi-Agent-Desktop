import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { setI18nLocale } from "../../shared/i18n";
import { type NativeFeature, nativeFeatures } from "../../shared/nativeFeatures";
import type { PiSdk } from "../runtimeSettings";
import type { SessionTaskScope } from "../taskServices/scope";
import { initializeSdk } from "./sdk";

/** 模型短连只加载供应商，沿用会话的开关和同名扩展替换规则。设置 Worker 不走此入口。 */
export async function nativeExtensions(
  sdk: PiSdk,
  scope: "models" | "session",
  shellPath?: string,
  tasks?: SessionTaskScope,
) {
  const features = nativeFeatures(JSON.parse(process.env.PIDESK_NATIVE_FEATURES ?? "{}"));
  const entries: { name: string; builtin: true; replaceable: true; factory: ExtensionFactory }[] =
    [];
  function add(key: NativeFeature, factory: ExtensionFactory) {
    if (features[key] && (scope === "session" || key === "newapi"))
      entries.push({ name: `pidesk-${key}`, builtin: true, replaceable: true, factory });
  }
  function taskScope() {
    if (!tasks) throw new Error("Session task scope unavailable");
    return tasks;
  }
  add("computer", async (pi) => {
    const { ComputerTaskService } = await import("../taskServices/computer.js");
    (await import("./computer/index.js")).register(
      pi,
      taskScope().get("computer", () => new ComputerTaskService()),
    );
  });
  add("newapi", async (pi) => (await import("./newapi/index.js")).register(pi));
  add("retry", async (pi) => (await import("./retry/index.js")).register(pi));
  add("jobs", async (pi) => {
    const { createBashTaskService } = await import("../taskServices/bash.js");
    (await import("./jobs/index.js")).register(
      pi,
      shellPath,
      taskScope().get("jobs", createBashTaskService),
    );
  });
  add("questions", async (pi) => (await import("./questions/index.js")).register(pi));
  add("plan", async (pi) => {
    const { PlanFileService } = await import("../taskServices/plans.js");
    (await import("./plan/index.js")).register(
      pi,
      taskScope().get("plans", () => new PlanFileService()),
    );
  });
  add("skills", async (pi) => (await import("./skills/index.js")).register(pi));
  add("agents", async (pi) => {
    const { AgentTaskService } = await import("../taskServices/agents/service.js");
    (await import("./agents/index.js")).agents(
      pi,
      features.workflows,
      taskScope().get("agents", () => new AgentTaskService(sdk)),
    );
  });
  add("telegram", async (pi) => (await import("./telegram/index.js")).register(pi));
  if (entries.length) {
    setI18nLocale(process.env.PIDESK_LOCALE === "en-US" ? "en-US" : "zh-CN");
    await initializeSdk(sdk);
  }
  return entries;
}
