import assert from "node:assert/strict";
import type { RendererResult, TrialResult } from "./types";

/** Map main monotonic time using measured IPC midpoint offsets, never raw cross-process subtraction. */
export function rendererTime(renderer: RendererResult, mainMs: number): number {
  const [first, last] = [renderer.clocks[0], renderer.clocks.at(-1)];
  assert.ok(first && last);
  const start = first.rendererMs + first.offsetMs;
  const end = last.rendererMs + last.offsetMs;
  const position = end === start ? 0 : Math.max(0, Math.min(1, (mainMs - start) / (end - start)));
  return mainMs - (first.offsetMs + (last.offsetMs - first.offsetMs) * position);
}

/** Per-trial attribution uses the consumed process, not the enabled flag or aggregate hit counter. */
export function analyzeTrial(result: TrialResult): void {
  const renderer = result.renderer;
  assert.ok(renderer);
  const { marks } = renderer;
  assert.equal(
    renderer.hiddenDuringTrial,
    false,
    "Window hidden during a visible-latency measurement",
  );
  assert.ok(!renderer.historicalAssistantIds.includes(renderer.assistantId));
  assert.equal(result.server.requests, 1);
  assert.equal(result.server.historyVerified, result.config.scenario === "history");
  const accepted = result.trace.find((event) => event.stage === "accepted");
  assert.ok(accepted?.sessionId && accepted.inputId && accepted.disposition === "started");
  const sid = accepted.sessionId;
  const spawns = result.trace.filter((event) => event.stage === "runtime-spawn");
  assert.equal(spawns.length, 1, "A fresh trial must create exactly one session Runtime");
  const spawn = spawns[0];
  assert.equal(spawn.sessionId, sid);
  const ready = result.trace.find(
    (event) => event.stage === "runtime-ready" && event.sessionId === sid,
  );
  assert.ok(ready);
  const readyMs = rendererTime(renderer, ready.mainMs);
  const spawnedMs = rendererTime(renderer, spawn.mainMs);
  const createdForPrefetch =
    spawn.createdBy === "speculative-prefetch" || spawn.createdBy === "new-chat-prefetch";
  const outcome = !createdForPrefetch
    ? "cold"
    : readyMs <= marks.send
      ? "hit-ready"
      : "waited-inflight";
  const openHint = result.trace.find(
    (event) =>
      event.stage === "notified" &&
      event.intent === "open" &&
      rendererTime(renderer, event.mainMs) >= marks.open - 2,
  );
  assert.ok(openHint?.sessionId, "No real page prefetch notification");
  const hintEvents = result.trace.filter((event) => event.hintId === openHint.hintId);
  const attempt = hintEvents.find((event) => event.stage === "attempt");
  const prefetchReady = hintEvents.find((event) => event.stage === "ready");
  const skipReasons = hintEvents
    .filter((event) => event.stage === "skipped" || event.stage === "cancelled")
    .map((event) => event.reason ?? "unknown");
  const before = result.resources.find((sample) => sample.label === "send");
  const baseline = result.resources.find((sample) => sample.label === "open");
  assert.ok(before && baseline);
  assert.equal(baseline.runtimes.length, 0, "Scenario started with a running Runtime");
  const privateSum = (sample: (typeof result.resources)[number]) =>
    sample.runtimes.reduce((sum, row) => sum + row.privateMiB, 0);
  const workingSum = (sample: (typeof result.resources)[number]) =>
    sample.runtimes.reduce((sum, row) => sum + row.workingSetMiB, 0);
  let idlePrivateSeconds = 0;
  // The synchronous marker samples arrive a little after the renderer click. Use them as
  // boundary estimates, so the last sampling interval is not silently omitted.
  const idleSamples = [
    { sample: baseline, rendererMs: marks.open },
    ...result.resources
      .filter((sample) => sample.label === "interval")
      .map((sample) => ({ sample, rendererMs: rendererTime(renderer, sample.mainMs) }))
      .filter((point) => point.rendererMs > marks.open && point.rendererMs < marks.send),
    { sample: before, rendererMs: marks.send },
  ];
  for (let i = 1; i < idleSamples.length; i++) {
    const prev = idleSamples[i - 1];
    const current = idleSamples[i];
    idlePrivateSeconds +=
      (((privateSum(prev.sample) + privateSum(current.sample)) / 2) *
        (current.rendererMs - prev.rendererMs)) /
      1000;
  }
  const uncertainty = Math.max(...renderer.clocks.map((sample) => sample.uncertaintyMs));
  const drift = Math.abs(renderer.clocks[0].offsetMs - (renderer.clocks.at(-1)?.offsetMs ?? 0));
  assert.ok(uncertainty + drift < 10, "Clock alignment is too uncertain; rerun the trial");
  const sinceSend = (stage: string) =>
    marks[stage] === undefined ? null : marks[stage] - marks.send;
  result.metrics = {
    inputUsableMs: marks.inputUsable - marks.open,
    actualDwellMs: marks.send - marks.open,
    sendToRuntimeReadyMs: Math.max(0, readyMs - marks.send),
    sendToAcceptedMs: rendererTime(renderer, accepted.mainMs) - marks.send,
    sendToThinkingIndicatorMs: sinceSend("thinkingIndicator"),
    sendToVisibleThinkingMs: sinceSend("visibleThinking"),
    sendToVisibleAnswerMs: marks.visibleAnswer - marks.send,
    sendToCompleteMs: marks.complete - marks.send,
    openToCompleteMs: marks.complete - marks.open,
    clockUncertaintyMs: uncertainty,
    clockDriftMs: drift,
  };
  result.prefetch = {
    outcome,
    reason:
      outcome === "cold"
        ? !result.config.enabled
          ? "disabled"
          : (skipReasons.find(
              (reason) => reason !== "already-running" && reason !== "superseded",
            ) ?? "send-before-open-dwell")
        : outcome === "hit-ready"
          ? "consumed-ready-prefetch-runtime"
          : "consumed-prefetch-runtime-before-ready",
    attempted: !!attempt,
    skipped: skipReasons.length > 0,
    skipReasons,
    runtimeAtClick:
      spawnedMs > marks.send ? "absent" : readyMs <= marks.send ? "ready" : "starting",
    startupMs: ready.mainMs - spawn.mainMs,
    prefetchStartupMs: attempt && prefetchReady ? prefetchReady.mainMs - attempt.mainMs : null,
    runtimeCountBeforeSend: before.runtimes.length,
    runtimeWorkingSetBeforeSendMiB: workingSum(before),
    runtimePrivateBeforeSendMiB: privateSum(before),
    peakRuntimeWorkingSetMiB: Math.max(...result.resources.map(workingSum)),
    peakRuntimePrivateMiB: Math.max(...result.resources.map(privateSum)),
    idleRuntimePrivateMiBSeconds: idlePrivateSeconds,
    extraProcessSecondsBeforeSend: createdForPrefetch
      ? Math.max(0, (marks.send - spawnedMs) / 1000)
      : 0,
  };
  for (const [key, value] of Object.entries(result.metrics))
    if (value !== null) assert.ok(Number.isFinite(value) && value >= 0, `Invalid metric: ${key}`);
}
