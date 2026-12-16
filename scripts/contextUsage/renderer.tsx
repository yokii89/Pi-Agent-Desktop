import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { ContextUsagePanel } from "../../src/renderer/components/SessionArea/ContextUsagePanel";
import {
  applyEntries,
  createBucketsState,
  patchBucket,
} from "../../src/renderer/stores/sessionBuckets";
import "../../src/renderer/styles/tokens.css";
import { corpus, endEvent, startEvent, streamEvents } from "./fixtures";
import { Boundary, renderCount } from "./rendererBoundary";

async function run() {
  document.documentElement.dataset.theme = "dark";
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const panel = <ContextUsagePanel />;
  const samples = [];
  const now = Date.now;
  try {
    for (const turns of [500, 2500]) {
      const { entries } = corpus(turns);
      let state = patchBucket(createBucketsState(), "bench", { entries });
      let clock = 1000200;
      Date.now = () => clock;
      state = applyEntries(state, "bench", { type: "event", event: startEvent });
      const draw = () => {
        const bucket = state.buckets.get("bench");
        if (!bucket) throw new Error("Missing benchmark bucket");
        flushSync(() => root.render(<Boundary bucket={bucket}>{panel}</Boundary>));
      };
      draw();
      if (renderCount() === 0 || !host.textContent) {
        throw new Error("The benchmark panel is not subscribed to the fixture boundary");
      }
      await document.fonts.ready;
      const before = renderCount();
      const started = performance.now();
      for (const event of [...streamEvents, endEvent]) {
        clock += 32;
        state = applyEntries(state, "bench", { type: "event", event });
        draw();
      }
      const renders = renderCount() - before;
      if (renders === 0)
        throw new Error("The completed request did not update the benchmark panel");
      samples.push({
        turns,
        entries: entries.length,
        streamMs: performance.now() - started,
        panelRenders: renders,
        streamUpdates: streamEvents.length + 1,
        visibleText: host.textContent,
      });
    }
  } finally {
    Date.now = now;
    flushSync(() => root.unmount());
    host.remove();
  }
  return { samples };
}

Object.assign(window, { runContextUsageBenchmark: run });
