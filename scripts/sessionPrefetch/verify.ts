import assert from "node:assert/strict";
import { analyzeTrial, rendererTime } from "./analyze.ts";
import type { TrialResult } from "./types";

function fixture(): TrialResult {
  const runtime = { sessionId: "runtime-a", pid: 123, workingSetMiB: 160, privateMiB: 130 };
  const sample = (label: string, running: boolean, mainMs = 0) => ({
    mainMs,
    label,
    processes: 5,
    workingSetMiB: 300,
    privateMiB: 200,
    runtimes: running ? [{ ...runtime }] : [],
  });
  const event = (stage: string, ms: number, fields = {}) => ({
    trialId: "fixture",
    stage,
    mainMs: ms + 50000,
    sessionId: "runtime-a",
    ...fields,
  });
  const renderer = (turn: "cold" | "reuse", shift: number) => ({
    turn,
    marks: {
      open: shift,
      inputUsable: shift + 25,
      send: shift + 600,
      sidebarVisible: shift + 700,
      sidebarSelected: shift + 700,
      visibleAnswer: shift + 1300,
      complete: shift + 1500,
    },
    clocks: [
      { rendererMs: shift, offsetMs: 50000, uncertaintyMs: 0.2 },
      { rendererMs: shift + 1500, offsetMs: 50000, uncertaintyMs: 0.3 },
    ],
    assistantId: turn,
    historicalAssistantIds: turn === "cold" ? ["old"] : ["old", "cold"],
    thinkingReason: "collapsed",
    visibleText: `ANSWER_fixture_${turn} fixed regression reply.`,
    frames: { count: 90, maxGapMs: 17 },
    hiddenDuringTrial: false,
  });
  return {
    config: {
      id: "fixture",
      round: 1,
      scenario: "new",
      mode: "plan",
      dwellMs: 5000,
      thinking: "collapsed",
    },
    status: "passed",
    environment: { node: "fixture", electron: "fixture", chromium: "fixture" },
    server: {
      requests: 2,
      historyVerified: false,
      modes: [true, true],
      turns: ["cold", "reuse"],
      timings: {},
    },
    renderer: [renderer("cold", 0), renderer("reuse", 2000)],
    trace: [
      event("start-ipc", 610),
      event("start-ready", 1000),
      event("prompt-ipc", 1010, { planActive: true }),
      event("accepted", 1100, { inputId: "input-1", disposition: "started" }),
      event("prompt-ipc", 2610, { planActive: true }),
      event("accepted", 2700, { inputId: "input-2", disposition: "started" }),
    ],
    resources: [
      ...["initial", "navigation", "opened", "menu", "modes", "dwell", "before-send"].map((stage) =>
        sample(`cold:${stage}`, false),
      ),
      sample("reuse:initial", true, 52000),
      sample("reuse:before-send", true, 52600),
      sample("complete-cold", true, 51500),
      sample("complete-reuse", true, 53500),
    ],
  };
}
const valid = fixture();
analyzeTrial(valid);
assert.equal(valid.metrics?.[0]?.sendToAcceptedMs, 500);
assert.equal(rendererTime(valid.renderer[0], 51000), 1000);
for (const corrupt of [
  (r: TrialResult) => {
    r.renderer[0].assistantId = "old";
  },
  (r: TrialResult) => {
    r.renderer[0].visibleText = "Historical answer or user bubble";
  },
  (r: TrialResult) => {
    r.renderer[0].hiddenDuringTrial = true;
  },
  (r: TrialResult) => {
    delete r.renderer[0].marks.sidebarVisible;
  },
  (r: TrialResult) => {
    delete r.renderer[0].marks.sidebarSelected;
  },
  (r: TrialResult) => {
    r.server.modes[0] = false;
  },
  (r: TrialResult) => {
    r.trace[2].planActive = false;
  },
  (r: TrialResult) => {
    r.trace[0].mainMs = 50001;
  },
  (r: TrialResult) => {
    r.resources[0].runtimes = r.resources.at(-1)?.runtimes ?? [];
  },
  (r: TrialResult) => {
    r.resources.push({
      ...r.resources[0],
      label: "interval",
      mainMs: 50300,
      runtimes: r.resources.at(-1)?.runtimes ?? [],
    });
  },
  (r: TrialResult) => {
    r.resources = r.resources.filter((s) => s.label !== "cold:menu");
  },
  (r: TrialResult) => {
    const last = r.resources.at(-1);
    assert.ok(last);
    last.runtimes[0].pid = 456;
  },
  (r: TrialResult) => {
    r.trace[5].sessionId = "other";
  },
]) {
  const invalid = structuredClone(fixture());
  corrupt(invalid);
  assert.throws(() => analyzeTrial(invalid));
}
console.log("Session startup evidence, negative cases and clock alignment: OK");
