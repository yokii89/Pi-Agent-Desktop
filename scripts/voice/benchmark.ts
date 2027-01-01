import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { cpus, platform, release } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";

const project = fileURLToPath(new URL("../../", import.meta.url));
const output = path.join(project, "temp/voice-performance");
const label = process.argv[2] ?? "after";
assert.match(label, /^[\w-]+$/);
const compareIndex = process.argv.indexOf("--compare-with");
const peer = compareIndex < 0 ? undefined : process.argv[compareIndex + 1];
if (compareIndex >= 0) assert.ok(peer);
if (peer) assert.match(peer, /^[\w-]+$/);
const runs = Number(process.env.VOICE_BENCH_RUNS ?? 7);
assert.ok(Number.isInteger(runs) && runs >= 3 && runs <= 15);
const directory = path.join(output, label);
const sourceIndex = process.argv.indexOf("--source-root");
const sourceRoot = sourceIndex < 0 ? project : process.argv[sourceIndex + 1];
assert.ok(sourceRoot, "Expected --source-root directory");
await mkdir(directory, { recursive: true });

if (!process.argv.includes("--reuse-bundle")) {
  const sources = new Map<string, string>();
  const snapshot: Plugin = {
    name: "voice-performance-snapshot",
    enforce: "pre",
    async load(id) {
      const file = path.resolve(id);
      if (!file.startsWith(path.join(project, "src") + path.sep) || !file.endsWith(".ts")) return;
      const relative = path.relative(project, file);
      const source = await readFile(path.resolve(sourceRoot, relative), "utf8");
      sources.set(relative, source);
      return source;
    },
  };
  await build({
    configFile: false,
    root: project,
    logLevel: "error",
    plugins: [snapshot],
    build: {
      target: "node24",
      minify: false,
      emptyOutDir: false,
      outDir: directory,
      lib: {
        entry: path.join(project, "scripts/voice/benchmarkWorker.ts"),
        formats: ["es"],
        fileName: () => "worker.mjs",
      },
      rollupOptions: {
        external: (id) => id.startsWith("node:"),
        output: { inlineDynamicImports: true },
      },
    },
  });
  for (const [file, source] of sources) {
    const target = path.join(directory, "source", file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, source);
  }
  await writeFile(
    path.join(directory, "sources.json"),
    `${JSON.stringify(
      [...sources].map(([file, source]) => ({
        file,
        sha256: createHash("sha256").update(source).digest("hex"),
      })),
      null,
      2,
    )}\n`,
  );
}
if (process.argv.includes("--build-only")) {
  console.log(`Saved voice benchmark bundle and sources: ${directory}`);
  process.exit(0);
}

interface Sample {
  scenario: string;
  audioSeconds: number;
  batches: number;
  elapsedMs: number;
  cpuMs: number;
  timers: number;
  promises: number;
  outcome: unknown;
}
interface Measurement {
  samples: Sample[];
}
async function execute(variant: string, allocations = false): Promise<Measurement> {
  const result = await new Promise<string>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--expose-gc", path.join(output, variant, "worker.mjs")],
      {
        cwd: project,
        env: { ...process.env, PIDESK_VOICE_BENCH_ALLOCATIONS: allocations ? "1" : "0" },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => child.kill(), 60_000);
    child.once("error", reject);
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(`Voice benchmark exited ${code}: ${stderr}\n${stdout}`));
    });
  });
  return JSON.parse(result) as Measurement;
}
const variants = peer ? [peer, label] : [label];
const records: Record<string, Measurement[]> = Object.fromEntries(
  variants.map((variant) => [variant, []]),
);
for (let run = 0; run < runs; run++) {
  const order = run % 2 ? [...variants].reverse() : variants;
  for (const variant of order) records[variant].push(await execute(variant));
  console.log(`Paired voice benchmark ${run + 1}/${runs}: ${order.join(", ")}`);
}
const allocations: Record<string, Measurement> = {};
for (const variant of variants) allocations[variant] = await execute(variant, true);
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
const scenarios = records[label][0].samples.map((sample) => sample.scenario);
const summary = Object.fromEntries(
  variants.map((variant) => [
    variant,
    scenarios.map((scenario) => {
      const samples = records[variant].map((run) => {
        const sample = run.samples.find((entry) => entry.scenario === scenario);
        assert.ok(sample);
        const expected = records[label][0].samples.find((entry) => entry.scenario === scenario);
        assert.deepEqual(sample.outcome, expected?.outcome, `${variant}: ${scenario} changed`);
        return sample;
      });
      const counts = allocations[variant].samples.find((entry) => entry.scenario === scenario);
      assert.ok(counts);
      assert.deepEqual(counts.outcome, samples[0].outcome);
      return {
        scenario,
        audioSeconds: samples[0].audioSeconds,
        batches: samples[0].batches,
        elapsedMs: median(samples.map((sample) => sample.elapsedMs)),
        cpuMs: median(samples.map((sample) => sample.cpuMs)),
        timers: counts.timers,
        promises: counts.promises,
        outcome: samples[0].outcome,
      };
    }),
  ]),
);
const report = {
  timestamp: new Date().toISOString(),
  runs,
  environment: {
    node: process.version,
    os: `${platform()} ${release()}`,
    cpu: cpus()[0].model.trim(),
    logicalCpus: cpus().length,
  },
  methodology:
    "Actual controllers; accelerated 16 kHz PCM with deterministic VAD/STT/audio-store boundaries. One warmup per scenario, fresh process per variant/run, alternating order; median elapsed and process CPU. async_hooks allocation counts run separately, outside timing samples. Excludes native inference, disk/IPC latency, microphone hardware and whole-app FPS.",
  records,
  allocations,
  summary,
};
const filename = `${label}${peer ? "-comparison" : ""}.json`;
await writeFile(path.join(output, filename), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
