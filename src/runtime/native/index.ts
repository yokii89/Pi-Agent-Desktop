import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { setI18nLocale } from "../../shared/i18n";
import { type NativeFeature, nativeFeatures } from "../../shared/nativeFeatures";
import type { PiSdk } from "../runtimeSettings";
import { initializeSdk } from "./sdk";

/** Factory registration is scoped to a full session. Worker and catalog probes never import these modules. */
export async function sessionFeatures(sdk: PiSdk, shellPath?: string) {
  setI18nLocale(process.env.PIDESK_LOCALE === "en-US" ? "en-US" : "zh-CN");
  const features = nativeFeatures(JSON.parse(process.env.PIDESK_NATIVE_FEATURES ?? "{}"));
  await initializeSdk(sdk);
  const entries: { name: string; builtin: true; replaceable: true; factory: ExtensionFactory }[] =
    [];
  function add(key: NativeFeature, factory: ExtensionFactory) {
    if (features[key])
      entries.push({ name: "pidesk-" + key, builtin: true, replaceable: true, factory });
  }
  add("images", async (pi) => (await import("./images/index.js")).register(pi));
  add("newapi", async (pi) => (await import("./newapi/index.js")).register(pi));
  add("retry", async (pi) => (await import("./retry/index.js")).register(pi));
  add("jobs", async (pi) => (await import("./jobs/index.js")).register(pi, shellPath));
  add("questions", async (pi) => (await import("./questions/index.js")).register(pi));
  add("plan", async (pi) => (await import("./plan/index.js")).register(pi));
  add("skills", async (pi) => (await import("./skills/index.js")).register(pi));
  add("agents", async (pi) => (await import("./agents/index.js")).agents(pi, features.workflows));
  add("telegram", async (pi) => (await import("./telegram/index.js")).register(pi));
  return entries;
}
