import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { cpus, platform, release } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { build, type Plugin } from "vite";

const project = fileURLToPath(new URL("../../", import.meta.url));
const output = path.join(project, "temp/context-usage-benchmark");
const label = process.argv[2] ?? "after";
assert.match(label, /^[\w-]+$/);
const option = (name: string) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const sourceRoot = path.resolve(project, option("--source-root") ?? ".");
const peer = option("--compare-with");
if (peer) assert.match(peer, /^[\w-]+$/);
const runs = Number(process.env.CONTEXT_BENCH_RUNS ?? 5);
assert.ok(Number.isInteger(runs) && runs >= 3 && runs <= 15);
const directory = path.join(output, label);
await mkdir(directory, { recursive: true });
const sources = [
  "src/main/session/sessionIpc.ts",
  "src/renderer/components/SessionArea/ContextUsageChip.tsx",
  "src/renderer/components/SessionArea/ContextUsagePanel.tsx",
  "src/renderer/stores/sessionBuckets.ts",
  "src/renderer/stores/sessionStore.tsx",
  "src/renderer/utils/contextUsageMetrics.ts",
];
const snapshots = new Map(
  await Promise.all(
    sources.map(
      async (file) =>
        [path.resolve(project, file), await readFile(path.join(sourceRoot, file), "utf8")] as const,
    ),
  ),
);

/** 提取实际注册的 handler，保留原分支与错误信封，只替换 RPC 传输。 */
function handlerModule(): string {
  const source = snapshots.get(path.join(project, sources[0]));
  assert.ok(source);
  const parsed = ts.createSourceFile("sessionIpc.ts", source, ts.ScriptTarget.Latest, true);
  let handler = "";
  const helpers: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isFunctionDeclaration(node) &&
      ["requireSessionId", "mapSlashCommands"].includes(node.name?.text ?? "")
    ) {
      helpers.push(node.getText(parsed));
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(parsed) === "ipcMain.handle" &&
      node.arguments[0]?.getText(parsed) === "SESSION_IPC.getStats"
    ) {
      handler = node.arguments[1].getText(parsed);
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  assert.ok(handler, "Missing registered getStats handler");
  const imports = [
    ["envelopeAsync", "src/main/ipc/envelope.ts"],
    ["mapSessionStats", "src/main/session/sessionStats.ts"],
    ["buildContextBreakdown", "src/main/session/contextBreakdown.ts"],
    [
      "fetchSessionStats, fetchSessionMessages, fetchSlashCommands, hasSession",
      "scripts/contextUsage/rpcFixture.ts",
    ],
  ].map(
    ([names, file]) =>
      `import { ${names} } from ${JSON.stringify(path.join(project, file).replaceAll("\\", "/"))};`,
  );
  return ts.transpileModule(
    `${imports.join("\n")}\n${helpers.join("\n")}\nexport const handler = ${handler};`,
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
}
const boundary = path
  .join(project, "scripts/contextUsage/rendererBoundary.tsx")
  .replaceAll("\\", "/");
const plugin: Plugin = {
  name: "context-usage-benchmark",
  enforce: "pre",
  resolveId(id, importer) {
    if (id === "virtual:context-usage-handler") return "\0context-usage-handler";
    if (
      importer &&
      ["/stores/sessionStore", "/stores/uiStore", "/services/sessionService"].some((suffix) =>
        id.endsWith(suffix),
      )
    )
      return boundary;
  },
  load(id) {
    if (id === "\0context-usage-handler") return handlerModule();
    return snapshots.get(path.resolve(id));
  },
};

if (!process.argv.includes("--reuse-bundle")) {
  await build({
    configFile: false,
    root: project,
    logLevel: "error",
    plugins: [plugin],
    build: {
      target: "node24",
      minify: false,
      emptyOutDir: false,
      outDir: directory,
      lib: {
        entry: path.join(project, "scripts/contextUsage/worker.ts"),
        formats: ["es"],
        fileName: () => "worker.mjs",
      },
      rollupOptions: {
        external: (id) => id.startsWith("node:"),
        output: { inlineDynamicImports: true },
      },
    },
  });
  await build({
    configFile: false,
    root: project,
    logLevel: "error",
    plugins: [plugin],
    esbuild: { jsx: "automatic" },
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      target: "chrome140",
      minify: true,
      emptyOutDir: false,
      outDir: directory,
      lib: {
        entry: path.join(project, "scripts/contextUsage/renderer.tsx"),
        formats: ["iife"],
        name: "ContextBenchmark",
        fileName: () => "renderer.js",
        cssFileName: "style",
      },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  await writeFile(
    path.join(directory, "index.html"),
    '<!doctype html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="./style.css"></head><body><script src="./renderer.js"></script></body></html>\n',
  );
  await build({
    configFile: false,
    root: project,
    logLevel: "error",
    build: {
      target: "node24",
      minify: false,
      emptyOutDir: false,
      outDir: directory,
      lib: {
        entry: path.join(project, "scripts/contextUsage/electron.ts"),
        formats: ["es"],
        fileName: () => "electron.mjs",
      },
      rollupOptions: { external: ["electron"], output: { inlineDynamicImports: true } },
    },
  });
  const fingerprints = [...snapshots].map(([file, source]) => ({
    file: path.relative(project, file),
    sha256: createHash("sha256").update(source).digest("hex"),
  }));
  await writeFile(
    path.join(directory, "sources.json"),
    `${JSON.stringify(fingerprints, null, 2)}\n`,
  );
}
if (process.argv.includes("--build-only")) {
  console.log(`Saved benchmark bundles: ${directory}`);
  process.exit(0);
}

type Sample = Record<string, unknown> & { turns: number };
type Measurement = { samples: Sample[] };
const electronBinary = createRequire(import.meta.url)("electron") as string;
async function execute(variant: string, renderer: boolean): Promise<Measurement> {
  const root = path.join(output, variant);
  const stdout = await new Promise<string>((resolve, reject) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PIDESK_CONTEXT_BENCH_HTML: path.join(root, "index.html"),
    };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(
      renderer ? electronBinary : process.execPath,
      [path.join(root, renderer ? "electron.mjs" : "worker.mjs")],
      { cwd: project, env, stdio: ["ignore", "pipe", "pipe"] },
    );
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
  const prefix = "PIDESK_CONTEXT_BENCH:";
  const line = stdout
    .split(/\r?\n/)
    .find((line) => (renderer ? line.startsWith(prefix) : line.startsWith("{")));
  assert.ok(line, `Missing benchmark result: ${stdout}`);
  return JSON.parse(renderer ? line.slice(prefix.length) : line) as Measurement;
}
const variants = peer ? [peer, label] : [label];
const records: Record<string, { node: Measurement[]; renderer: Measurement[] }> =
  Object.fromEntries(variants.map((name) => [name, { node: [], renderer: [] }]));
for (let run = 0; run < runs; run++) {
  const order = run % 2 === 0 ? variants : [...variants].reverse();
  for (const variant of order) {
    records[variant].node.push(await execute(variant, false));
    records[variant].renderer.push(await execute(variant, true));
  }
  console.log(`Paired context benchmark ${run + 1}/${runs}: ${order.join(", ")}`);
}
function summarize(measurements: Measurement[]) {
  return [500, 2500].map((turns) => {
    const samples = measurements.map((run) => run.samples.find((sample) => sample.turns === turns));
    assert.ok(samples.every(Boolean));
    const summary: Record<string, number> = { turns };
    for (const [key, value] of Object.entries(samples[0] ?? {})) {
      if (typeof value !== "number") continue;
      const values = samples.map((sample) => Number(sample?.[key])).sort((a, b) => a - b);
      summary[key] = values[Math.floor(values.length / 2)];
    }
    return summary;
  });
}
if (peer) {
  for (const turns of [500, 2500]) {
    const find = (name: string, renderer: boolean) =>
      records[name][renderer ? "renderer" : "node"][0].samples.find(
        (sample) => sample.turns === turns,
      );
    assert.deepEqual(find(peer, false)?.metrics, find(label, false)?.metrics, "Metrics changed");
    assert.equal(
      find(peer, true)?.visibleText,
      find(label, true)?.visibleText,
      "Visible panel content changed",
    );
  }
}
const summary = Object.fromEntries(
  variants.map((name) => [
    name,
    { node: summarize(records[name].node), renderer: summarize(records[name].renderer) },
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
    "Actual getStats handler with JSON decoding fixture; real ContextUsagePanel in isolated production React/Electron renderer. No live RPC latency or whole-app FPS measured.",
  records,
  summary,
};
await writeFile(
  path.join(output, `${label}${peer ? "-comparison" : ""}.json`),
  `${JSON.stringify(report, null, 2)}\n`,
);
console.log(JSON.stringify(summary, null, 2));
