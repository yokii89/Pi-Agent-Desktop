import assert from "node:assert/strict";
import type { RendererResult, TrialResult } from "./types";

/** Align the main monotonic clock with measured renderer midpoint offsets. */
export function rendererTime(renderer: RendererResult, mainMs: number): number {
  const [first, last] = [renderer.clocks[0], renderer.clocks.at(-1)];
  assert.ok(first && last);
  const start = first.rendererMs + first.offsetMs;
  const end = last.rendererMs + last.offsetMs;
  const position = end === start ? 0 : Math.max(0, Math.min(1, (mainMs - start) / (end - start)));
  return mainMs - (first.offsetMs + (last.offsetMs - first.offsetMs) * position);
}

/** Require two fresh visible assistant replies, one cold start and reuse of its exact session/PID. */
export function analyzeTrial(result: TrialResult): void {
  assert.equal(result.server.error, undefined);
  assert.equal(result.server.requests, 2);
  assert.deepEqual(result.server.turns, ["cold", "reuse"]);
  assert.deepEqual(result.server.modes, [
    result.config.mode === "plan",
    result.config.mode === "plan",
  ]);
  assert.equal(result.server.historyVerified, result.config.scenario === "history");
  assert.equal(result.renderer.length, 2);
  const starts = result.trace.filter((e) => e.stage === "start-ipc");
  const ready = result.trace.filter((e) => e.stage === "start-ready");
  const accepted = result.trace.filter((e) => e.stage === "accepted");
  const prompts = result.trace.filter((e) => e.stage === "prompt-ipc");
  assert.equal(starts.length, 1, "Browsing/reuse must not call start");
  assert.equal(ready.length, 1);
  assert.equal(accepted.length, 2);
  assert.equal(prompts.length, 2);
  assert.ok(accepted[0].sessionId && accepted[0].inputId && accepted[1].inputId);
  assert.notEqual(accepted[0].inputId, accepted[1].inputId);
  const sessionId = accepted[0].sessionId;
  for (const event of [...accepted, ...ready, ...prompts]) assert.equal(event.sessionId, sessionId);
  for (const event of accepted) assert.equal(event.disposition, "started");
  for (const event of prompts) assert.equal(event.planActive, result.config.mode === "plan");
  const coldSamples = result.resources.filter((s) => s.label.startsWith("cold:"));
  for (const stage of ["initial", "navigation", "opened", "menu", "modes", "dwell", "before-send"])
    assert.ok(
      coldSamples.some((s) => s.label === `cold:${stage}`),
      `Missing browsing check: ${stage}`,
    );
  for (const sample of coldSamples)
    assert.deepEqual(sample.runtimes, [], "Browsing started a Runtime");
  const coldRenderer = result.renderer[0];
  for (const sample of result.resources) {
    if (rendererTime(coldRenderer, sample.mainMs) < coldRenderer.marks.send)
      assert.deepEqual(sample.runtimes, [], "Sampling found a Runtime before the cold send");
  }
  const reuseSamples = result.resources.filter((s) => s.label.startsWith("reuse:"));
  assert.ok(reuseSamples.some((s) => s.label === "reuse:before-send"));
  const completed = ["complete-cold", "complete-reuse"].map((label) => {
    const sample = result.resources.find((s) => s.label === label);
    assert.ok(sample, `Missing completion sample: ${label}`);
    return sample;
  });
  const runningSamples = [...completed, ...reuseSamples];
  const pids = new Set(runningSamples.flatMap((s) => s.runtimes.map((r) => r.pid)));
  assert.equal(pids.size, 1, "Reuse must retain the same OS process");
  for (const sample of runningSamples) {
    assert.equal(sample.runtimes.length, 1);
    assert.equal(sample.runtimes[0].sessionId, sessionId);
  }
  result.metrics = result.renderer.map((renderer, index) => {
    assert.equal(renderer.turn, index === 0 ? "cold" : "reuse");
    assert.equal(renderer.hiddenDuringTrial, false);
    assert.ok(renderer.assistantId);
    assert.ok(!renderer.historicalAssistantIds.includes(renderer.assistantId));
    const marker = `ANSWER_${result.config.id}_${renderer.turn}`;
    assert.ok(renderer.visibleText.includes(marker), "Only history/user/status text was displayed");
    assert.ok(renderer.visibleText.includes("fixed regression reply."));
    const { marks } = renderer;
    assert.ok(marks.visibleAnswer > marks.send && marks.complete >= marks.visibleAnswer);
    assert.ok(marks.sidebarVisible >= marks.send, "Session row was never visibly rendered");
    assert.ok(marks.sidebarSelected >= marks.sidebarVisible, "Session row was never selected");
    if (index === 0) assert.ok(rendererTime(renderer, starts[0].mainMs) >= marks.send - 2);
    const uncertainty = Math.max(...renderer.clocks.map((c) => c.uncertaintyMs));
    const drift = Math.abs(renderer.clocks[0].offsetMs - (renderer.clocks.at(-1)?.offsetMs ?? 0));
    assert.ok(uncertainty + drift < 10);
    return {
      turn: renderer.turn,
      sendToAcceptedMs: rendererTime(renderer, accepted[index].mainMs) - marks.send,
      sendToVisibleAnswerMs: marks.visibleAnswer - marks.send,
      sendToCompleteMs: marks.complete - marks.send,
    };
  });
  assert.notEqual(result.renderer[0].assistantId, result.renderer[1].assistantId);
  assert.ok(result.renderer[1].historicalAssistantIds.includes(result.renderer[0].assistantId));
  for (const metrics of result.metrics)
    for (const value of [
      metrics.sendToAcceptedMs,
      metrics.sendToVisibleAnswerMs,
      metrics.sendToCompleteMs,
    ])
      assert.ok(Number.isFinite(value) && value >= 0);
}
