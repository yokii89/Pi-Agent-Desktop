import type { PiSdk } from "../runtimeSettings";

// Only initialized inside session and model catalog utility processes. Both SDK packages are import-only ESM.
export let sdk: PiSdk;
export let ai: typeof import("@earendil-works/pi-ai");
export async function initializeSdk(mod: PiSdk) {
  sdk = mod;
  ai = await import("@earendil-works/pi-ai");
}
