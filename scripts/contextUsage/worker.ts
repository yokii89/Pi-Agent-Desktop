import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
// @ts-expect-error The benchmark build extracts the actual registered handler into a virtual module.
import { handler } from "virtual:context-usage-handler";
import {
  applyEntries,
  createBucketsState,
  patchBucket,
} from "../../src/renderer/stores/sessionBuckets";
import { deriveContextUsageMetrics } from "../../src/renderer/utils/contextUsageMetrics";
import { corpus, endEvent, startEvent, stats, streamEvents } from "./fixtures";
import { configureRpc, traffic } from "./rpcFixture";

const samples = [];
for (const turns of [500, 2500]) {
  const iterations = 12;
  configureRpc(turns);
  const warm = await handler(null, { sessionId: "bench" });
  assert.equal(warm.ok, true);
  assert.deepEqual(warm.data.tokens, stats.tokens);
  assert.deepEqual(warm.data.contextUsage, stats.contextUsage);
  assert.equal(warm.data.cost, stats.cost);
  traffic.calls = 0;
  traffic.bytes = 0;
  const rpcStart = performance.now();
  for (let i = 0; i < iterations; i++) {
    await handler(null, { sessionId: "bench" });
  }
  const refreshMs = (performance.now() - rpcStart) / iterations;
  const { entries } = corpus(turns);
  const expected = deriveContextUsageMetrics(entries);
  const deriveStart = performance.now();
  for (let i = 0; i < 200; i++) deriveContextUsageMetrics(entries);
  const deriveMs = (performance.now() - deriveStart) / 200;
  let state = patchBucket(createBucketsState(), "bench", { entries });
  state = applyEntries(state, "bench", { type: "event", event: startEvent });
  const select = () => {
    const bucket = state.buckets.get("bench");
    assert.ok(bucket);
    return bucket.contextUsageEntries ?? bucket.entries;
  };
  let selected = select();
  deriveContextUsageMetrics(selected);
  let derivations = 0;
  const streamStart = performance.now();
  for (const event of [...streamEvents, endEvent]) {
    state = applyEntries(state, "bench", { type: "event", event });
    const next = select();
    if (next !== selected) {
      selected = next;
      deriveContextUsageMetrics(selected);
      derivations += 1;
    }
  }
  const streamMs = performance.now() - streamStart;
  assert.deepEqual(
    deriveContextUsageMetrics(selected),
    deriveContextUsageMetrics(state.buckets.get("bench")?.entries ?? []),
  );
  samples.push({
    turns,
    entries: entries.length,
    refreshMs,
    rpcCallsPerRefresh: traffic.calls / iterations,
    rpcPayloadBytesPerRefresh: traffic.bytes / iterations,
    deriveMs,
    streamMs,
    streamUpdates: streamEvents.length + 1,
    derivations,
    metrics: expected,
  });
}
console.log(JSON.stringify({ samples }));
