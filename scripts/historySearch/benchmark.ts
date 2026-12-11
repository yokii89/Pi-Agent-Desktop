import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { cpus, platform, release, totalmem } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const project = fileURLToPath(new URL("../../", import.meta.url));
const root = path.join(project, "temp/history-search-benchmark");
const label = process.argv[2] ?? "current";
assert.match(label, /^[a-zA-Z0-9-]+$/);
const runs = Number(process.env.HISTORY_BENCH_RUNS ?? 5);
assert.ok(Number.isInteger(runs) && runs >= 3 && runs <= 15);
const bundle = path.join(root, `${label}.mjs`);
await mkdir(root, { recursive: true });
const boundary = fileURLToPath(new URL("./boundaries.ts", import.meta.url));
const reused = process.argv.includes("--reuse-bundle");
if (!reused)
  await build({
    configFile: false,
    logLevel: "error",
    root: project,
    resolve: {
      alias: [
        { find: /^.*\/settings\/settings$/, replacement: boundary },
        { find: /^.*\/piInfo$/, replacement: boundary },
        { find: "electron", replacement: boundary },
      ],
    },
    build: {
      target: "node24",
      minify: false,
      emptyOutDir: false,
      outDir: root,
      lib: {
        entry: fileURLToPath(new URL("./worker.ts", import.meta.url)),
        formats: ["es"],
        fileName: () => `${label}.mjs`,
      },
      rollupOptions: {
        external: (id) => id.startsWith("node:"),
        output: { inlineDynamicImports: true },
      },
    },
  });
if (process.argv.includes("--build-only")) {
  console.log(bundle);
  process.exit(0);
}
const corpora = [];
for (const [name, files, messages] of [
  ["medium", 96, 100],
  ["large", 256, 160],
] as const) {
  const corpus = path.join(root, name);
  const directory = path.join(corpus, "sessions/project");
  await mkdir(directory, { recursive: true });
  let bytes = 0;
  const hash = createHash("sha256");
  const text = "保存的历史讨论正文，with Unicode İ and symbols [a].*；".repeat(14);
  const tool = "tool output and diagnostics that are excluded from body search\n".repeat(48);
  for (let file = 0; file < files; file++) {
    const id = `session-${String(file).padStart(4, "0")}`;
    const records: string[] = [
      JSON.stringify({
        type: "session",
        version: 3,
        id,
        cwd: "C:/bench",
        timestamp: "2026-10-01T00:00:00Z",
      }),
    ];
    let parentId: string | null = null;
    for (let index = 0; index < messages; index++) {
      const entry = `m-${file}-${index}`;
      const marked = index % 12 === 0 ? "needle evidence" : "ordinary discussion";
      records.push(
        JSON.stringify({
          type: "message",
          id: entry,
          parentId,
          timestamp: new Date(Date.UTC(2026, 9, 1, 0, file, index)).toISOString(),
          message: {
            role: index % 3 === 0 ? "user" : "assistant",
            content: [{ type: "text", text: `${text}${marked}` }],
          },
        }),
      );
      parentId = entry;
      if (index % 2 === 0) {
        const toolId = `t-${file}-${index}`;
        records.push(
          JSON.stringify({
            type: "message",
            id: toolId,
            parentId,
            timestamp: "2026-10-01T00:00:00Z",
            message: {
              role: "toolResult",
              toolCallId: "call",
              content: [{ type: "text", text: tool }],
            },
          }),
        );
        parentId = toolId;
      }
    }
    const content = `${records.join("\n")}\n`;
    bytes += Buffer.byteLength(content);
    hash.update(content);
    await writeFile(path.join(directory, `${id}.jsonl`), content);
  }
  corpora.push({
    name,
    corpus,
    files,
    messages: files * messages,
    bytes,
    sha256: hash.digest("hex"),
  });
}
const peerIndex = process.argv.indexOf("--compare-with");
const peerLabel = peerIndex >= 0 ? process.argv[peerIndex + 1] : null;
if (peerLabel) assert.match(peerLabel, /^[a-zA-Z0-9-]+$/);
const comparisonLabel = `${label}-comparison`;
async function execute(
  corpus: string,
  sourceBundle = bundle,
): Promise<{ samples: Array<Record<string, number | string>> }> {
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(process.execPath, ["--expose-gc", sourceBundle], {
      env: { ...process.env, PIDESK_HISTORY_BENCH_CORPUS: corpus },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve(stdout) : reject(new Error(`${stderr}\n${stdout}`)),
    );
  });
  return JSON.parse(output);
}
const results = [];
const peerResults = [];
function summarize(repetitions: Array<{ samples: Array<Record<string, number | string>> }>) {
  const names = repetitions[0].samples.map((sample) => String(sample.name));
  return names.map((name) => {
    const samples = repetitions.map((repetition) => {
      const found = repetition.samples.find((sample) => sample.name === name);
      assert.ok(found, `Missing measured operation ${name}`);
      return found;
    });
    const metrics: Record<string, number | string> = { name };
    for (const key of Object.keys(samples[0]).filter((key) => key !== "name")) {
      const values = samples.map((sample) => Number(sample[key])).sort((a, b) => a - b);
      metrics[key] = values[Math.floor(values.length / 2)];
      if (key === "elapsedMs") metrics.p95Ms = values[Math.ceil(values.length * 0.95) - 1];
    }
    return metrics;
  });
}
for (const corpus of corpora) {
  const repetitions = [];
  const peerRepetitions = [];
  for (let index = 0; index < runs; index++) {
    if (peerLabel && index % 2 === 0)
      peerRepetitions.push(await execute(corpus.corpus, path.join(root, `${peerLabel}.mjs`)));
    repetitions.push(await execute(corpus.corpus));
    if (peerLabel && index % 2 !== 0)
      peerRepetitions.push(await execute(corpus.corpus, path.join(root, `${peerLabel}.mjs`)));
    console.log(
      `${label}: ${corpus.name} ${index + 1}/${runs}${peerLabel ? ` paired with ${peerLabel}` : ""}`,
    );
  }
  results.push({ ...corpus, repetitions, summary: summarize(repetitions) });
  if (peerLabel)
    peerResults.push({
      ...corpus,
      repetitions: peerRepetitions,
      summary: summarize(peerRepetitions),
    });
}
const sources = [
  "src/main/session/historySearch.ts",
  "src/main/session/sessionMeta.ts",
  "src/shared/historySearch.ts",
];
const fingerprints = await Promise.all(
  sources.map(async (file) => ({
    file,
    sha256: createHash("sha256")
      .update(await readFile(path.join(project, file)))
      .digest("hex"),
  })),
);
const report = {
  label,
  runs,
  timestamp: new Date().toISOString(),
  environment: {
    node: process.version,
    os: `${platform()} ${release()}`,
    arch: process.arch,
    cpu: cpus()[0].model.trim(),
    logicalCpus: cpus().length,
    memoryGiB: totalmem() / 1024 ** 3,
  },
  fingerprints,
  bundleSha256: createHash("sha256")
    .update(await readFile(bundle))
    .digest("hex"),
  reused,
  results,
};
await writeFile(path.join(root, `${label}.json`), `${JSON.stringify(report, null, 2)}\n`);
if (peerLabel) {
  await writeFile(
    path.join(root, `${comparisonLabel}.json`),
    `${JSON.stringify(
      {
        ...report,
        label: peerLabel,
        fingerprints: [],
        bundleSha256: createHash("sha256")
          .update(await readFile(path.join(root, `${peerLabel}.mjs`)))
          .digest("hex"),
        reused: true,
        results: peerResults,
      },
      null,
      2,
    )}\n`,
  );
}
for (const corpus of results)
  console.log(
    JSON.stringify({ corpus: corpus.name, MiB: corpus.bytes / 1024 ** 2, summary: corpus.summary }),
  );
