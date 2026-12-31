/** Native defaults only. Never read or write the third-party extension's global configuration. */
export const DEFAULT_CONFIG = {
  wakeOnExit: "followUp" as "followUp" | "steer" | "off",
  keepOnSessionEnd: true,
  replaceBuiltinBash: true,
  finishSoftBudgetSec: 600,
  longGraceSec: 180,
  idleWarnSec: 300,
  idleDetachSec: 420,
  orphanTtlHours: 24,
  wakeCoalesceMs: 5000,
  maxWakePerHour: 24,
  inspectTailLines: 80,
  inspectMaxTailLines: 1000,
  inspectWaitMaxMs: 120_000,
  resultMaxBytes: 51_200,
  resultMaxLines: 2_000,
  output: { tee: true, maxBytes: 262_144, maxLines: 4_000, teeMaxBytes: 8_388_608 },
};
export type BashJobsConfig = typeof DEFAULT_CONFIG;
