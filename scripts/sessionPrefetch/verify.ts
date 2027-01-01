import assert from "node:assert/strict";
import { analyzeTrial, rendererTime } from "./analyze.ts";
import { percentile } from "./report.ts";
import type { TrialResult } from "./types";

function fixture(createdBy: string, readyMs: number): TrialResult {
  const offset = 50000;
  const speculative = createdBy.includes("prefetch");
  const spawnMs = speculative ? 355 : 650;
  const event = (stage: string, ms: number, fields = {}) => ({
    trialId: "fixture",
    stage,
    mainMs: ms + offset,
    sessionId: "runtime-a",
    ...fields,
  });
  const runtime = { sessionId: "runtime-a", pid: 123, workingSetMiB: 160, privateMiB: 130 };
  return {
    config: {
      id: "fixture",
      round: 1,
      scenario: "new",
      enabled: true,
      dwellMs: 500,
      thinking: "collapsed",
    },
    status: "passed",
    environment: { node: "fixture", electron: "fixture", chromium: "fixture" },
    server: { requests: 1, historyVerified: false, timings: {} },
    renderer: {
      marks: {
        open: 0,
        inputUsable: 25,
        send: 600,
        thinkingIndicator: 1200,
        visibleAnswer: 1300,
        complete: 1500,
      },
      clocks: [
        { rendererMs: 0, offsetMs: offset, uncertaintyMs: 0.2 },
        { rendererMs: 1500, offsetMs: offset, uncertaintyMs: 0.3 },
      ],
      assistantId: "current",
      historicalAssistantIds: ["old"],
      thinkingReason: "default-collapsed-content-never-displayed",
      visibleText: "ANSWER_fixture",
      frames: { count: 90, maxGapMs: 17 },
      hiddenDuringTrial: false,
    },
    trace: [
      event("notified", 5, { hintId: 1, intent: "open" }),
      event("scheduled", 5, { hintId: 1, delayMs: 350 }),
      ...(speculative
        ? [event("attempt", 355, { hintId: 1 })]
        : [event("skipped", 355, { hintId: 1, reason: "already-running" })]),
      event("runtime-spawn", spawnMs, { createdBy }),
      event("runtime-ready", readyMs, { createdBy }),
      ...(speculative ? [event("ready", readyMs, { hintId: 1 })] : []),
      event("accepted", 1100, { inputId: "real-input-id", disposition: "started" }),
    ],
    resources: [
      {
        label: "open",
        mainMs: offset + 1,
        processes: 5,
        workingSetMiB: 300,
        privateMiB: 200,
        runtimes: [],
      },
      {
        label: "send",
        mainMs: offset + 601,
        processes: 6,
        workingSetMiB: 460,
        privateMiB: 330,
        runtimes: speculative ? [runtime] : [],
      },
      {
        label: "complete",
        mainMs: offset + 1500,
        processes: 6,
        workingSetMiB: 460,
        privateMiB: 330,
        runtimes: [runtime],
      },
    ],
  };
}
const ready = fixture("new-chat-prefetch", 500);
analyzeTrial(ready);
assert.equal(ready.prefetch?.outcome, "hit-ready");
assert.equal(ready.metrics?.sendToRuntimeReadyMs, 0);
assert.equal(ready.metrics?.sendToAcceptedMs, 500);
assert.equal(ready.metrics?.sendToVisibleThinkingMs, null);
assert.ok((ready.prefetch?.idleRuntimePrivateMiBSeconds ?? 0) > 0);
assert.equal(rendererTime(ready.renderer as NonNullable<TrialResult["renderer"]>, 51000), 1000);
const inflight = fixture("speculative-prefetch", 1000);
analyzeTrial(inflight);
assert.equal(inflight.prefetch?.outcome, "waited-inflight");
assert.equal(inflight.metrics?.sendToRuntimeReadyMs, 400);
const enabledCold = fixture("send", 1000);
analyzeTrial(enabledCold);
assert.equal(enabledCold.prefetch?.outcome, "cold");
assert.equal(enabledCold.prefetch?.attempted, false);
const old = fixture("send", 1000);
assert.ok(old.renderer);
old.renderer.assistantId = "old";
assert.throws(() => analyzeTrial(old));
const hidden = fixture("send", 1000);
assert.ok(hidden.renderer);
hidden.renderer.hiddenDuringTrial = true;
assert.throws(() => analyzeTrial(hidden));
const noNotification = fixture("send", 1000);
noNotification.trace = noNotification.trace.filter((event) => event.stage !== "notified");
assert.throws(() => analyzeTrial(noNotification));
const weakNotification = fixture("send", 1000);
for (const event of weakNotification.trace) if (event.stage === "notified") event.intent = "idle";
assert.throws(() => analyzeTrial(weakNotification));
assert.equal(percentile([5, 1, 3, 2, 4], 0.5), 3);
assert.equal(percentile([5, 1, 3, 2, 4], 0.95), 5);
assert.equal(percentile([], 0.5), null);
console.log("Prefetch metric attribution and clock alignment: OK");
