import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { locateHistoryMessage, searchHistory } from "../../src/main/session/historySearch";
import type { HistorySearchResult } from "../../src/shared/historySearch";

interface Counters {
  bytes: number;
  opens: number;
  reads: number;
  stats: number;
  realpaths: number;
}
let counters: Counters;
const reset = () => {
  counters = { bytes: 0, opens: 0, reads: 0, stats: 0, realpaths: 0 };
};
reset();
const open = fsp.open.bind(fsp);
fsp.open = async (...args: Parameters<typeof fsp.open>) => {
  counters.opens++;
  const handle = await open(...args);
  const read = handle.read.bind(handle);
  handle.read = (async (...values: Parameters<typeof handle.read>) => {
    const result = await read(...values);
    counters.reads++;
    counters.bytes += result.bytesRead;
    return result;
  }) as typeof handle.read;
  return handle;
};
const stream = fs.createReadStream.bind(fs);
fs.createReadStream = (...args: Parameters<typeof fs.createReadStream>) => {
  counters.opens++;
  const value = stream(...args);
  const iterator = value[Symbol.asyncIterator].bind(value);
  value[Symbol.asyncIterator] = async function* () {
    for await (const chunk of { [Symbol.asyncIterator]: iterator }) {
      counters.reads++;
      counters.bytes += (chunk as Buffer).length;
      yield chunk;
    }
  };
  return value;
};
const stat = fsp.stat.bind(fsp);
fsp.stat = ((...args: Parameters<typeof fsp.stat>) => {
  counters.stats++;
  return stat(...args);
}) as typeof fsp.stat;
const realpath = fsp.realpath.bind(fsp);
fsp.realpath = ((...args: Parameters<typeof fsp.realpath>) => {
  counters.realpaths++;
  return realpath(...args);
}) as typeof fsp.realpath;

syncBuiltinESMExports();

async function measure<T>(name: string, run: () => Promise<T>) {
  global.gc?.();
  reset();
  const before = process.memoryUsage();
  let peakHeap = before.heapUsed;
  let peakRss = before.rss;
  const sampler = setInterval(() => {
    const memory = process.memoryUsage();
    peakHeap = Math.max(peakHeap, memory.heapUsed);
    peakRss = Math.max(peakRss, memory.rss);
  }, 5);
  const delay = monitorEventLoopDelay({ resolution: 1 });
  delay.enable();
  const cpu = process.cpuUsage();
  const start = performance.now();
  const result = await run();
  const elapsedMs = performance.now() - start;
  const used = process.cpuUsage(cpu);
  delay.disable();
  clearInterval(sampler);
  const memory = process.memoryUsage();
  peakHeap = Math.max(peakHeap, memory.heapUsed);
  peakRss = Math.max(peakRss, memory.rss);
  const io = { ...counters };
  global.gc?.();
  const retainedHeapMiB = (process.memoryUsage().heapUsed - before.heapUsed) / 1024 ** 2;
  return {
    result,
    sample: {
      name,
      elapsedMs,
      cpuMs: (used.user + used.system) / 1000,
      ...io,
      peakHeapMiB: peakHeap / 1024 ** 2,
      peakRssMiB: peakRss / 1024 ** 2,
      retainedHeapMiB,
      eventLoopMaxMs: delay.max / 1e6,
    },
  };
}
const samples: unknown[] = [];
const search = async (
  name: string,
  query: string,
  extra: object = {},
): Promise<HistorySearchResult> => {
  const measured = await measure(name, () => searchHistory({ cwd: "C:/bench", query, ...extra }));
  assert.equal(measured.result.skippedFiles, 0);
  assert.ok(measured.result.total > 50);
  samples.push({ ...measured.sample, total: measured.result.total });
  return measured.result;
};
const first = await search("first-search", "needle");
await search("different-query", "evidence");
const repeated = await search("repeat-search", "needle");
const second = await search("next-page", "needle", { offset: 50, snapshot: repeated.snapshot });
assert.equal(second.reset, false);
assert.equal(
  new Set(
    [...repeated.hits, ...second.hits].map(
      (hit) => `${hit.target.sessionId}/${hit.target.entryId}`,
    ),
  ).size,
  100,
);
const target = first.hits[0].target;
for (const name of ["first-locate", "repeat-locate"]) {
  const measured = await measure(name, () => locateHistoryMessage(target));
  assert.ok(measured.result?.messages.some((message) => message.target.entryId === target.entryId));
  samples.push(measured.sample);
}
const corpusRoot = process.env.PIDESK_HISTORY_BENCH_CORPUS;
assert.ok(corpusRoot, "Missing isolated benchmark corpus");
const fixture = path.join(corpusRoot, "sessions/project/session-0000.jsonl");
const original = await fsp.readFile(fixture);
try {
  await fsp.appendFile(
    fixture,
    `${JSON.stringify({ type: "message", id: "appended", parentId: "m-0-0", timestamp: "2026-11-30T00:00:00Z", message: { role: "assistant", content: [{ type: "text", text: "needle evidence appended" }] } })}\n`,
  );
  const updated = await search("after-append", "needle", {
    offset: 50,
    snapshot: repeated.snapshot,
  });
  assert.equal(updated.reset, true);
  assert.equal(updated.total, repeated.total + 1);
} finally {
  await fsp.writeFile(fixture, original);
}
console.log(JSON.stringify({ samples }));
