import fs from "node:fs/promises";
import path from "node:path";
import type { TrialResult } from "./types";

/** Persist every trial, including failures; never mix these regressions with the historical benchmark. */
export async function writeReport(directory: string, trials: TrialResult[], metadata: object) {
  await fs.writeFile(
    path.join(directory, "results.json"),
    `${JSON.stringify({ metadata, trials }, null, 2)}\n`,
  );
  const lines = [
    "# Session startup regression after prefetch removal",
    "",
    "Real production App, isolated profile and local SDK model fixture. Each case checks browsing, mode changes and the command menu before a cold send, then navigates away and back and sends again through the same Runtime.",
    "",
    "| Case | Result | Cold answer ms | Reused answer ms | Cleanup |",
    "|---|---|---:|---:|---|",
    ...trials.map(
      (trial) =>
        "| " +
        trial.config.id +
        " | " +
        trial.status +
        " | " +
        (trial.metrics?.[0]?.sendToVisibleAnswerMs.toFixed(1) ?? "N/A") +
        " | " +
        (trial.metrics?.[1]?.sendToVisibleAnswerMs.toFixed(1) ?? "N/A") +
        " | " +
        (trial.cleanup?.completed ? "passed" : "failed") +
        " |",
    ),
    "",
    "Timings use a fixed loopback model and are regression evidence, not supplier latency estimates. Each complete screenshot and raw trace is stored beside this report. The historical on/off measurements remain in scripts/sessionPrefetch/RESULTS.md.",
    ...trials.filter((t) => t.error).map((t) => `\n${t.config.id}: ${t.error}`),
  ];
  await fs.writeFile(path.join(directory, "report.md"), `${lines.join("\n")}\n`);
}
