import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import ts from "typescript";
import { writeReport } from "./report.ts";
import type { TrialConfig, TrialResult } from "./types";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../", import.meta.url));
const { values } = parseArgs({
  options: {
    runs: { type: "string", default: "1" },
    thinking: { type: "string", default: "collapsed" },
    scenario: { type: "string" },
    dwell: { type: "string" },
    mode: { type: "string" },
    output: { type: "string" },
    "reuse-build": { type: "boolean", default: false },
  },
});
const runs = Number(values.runs);
assert.ok(Number.isInteger(runs) && runs >= 1 && runs <= 30);
assert.ok(values.thinking === "collapsed" || values.thinking === "expand");
assert.ok(!values.scenario || values.scenario === "new" || values.scenario === "history");
assert.ok(!values.mode || values.mode === "full" || values.mode === "plan");
const dwells = values.dwell ? values.dwell.split(",").map(Number) : [5000];
assert.ok(dwells.every((dwell) => [0, 500, 1000, 3000, 5000].includes(dwell)));
const directory = path.resolve(
  root,
  values.output ?? `artifacts/session-startup/${new Date().toISOString().replaceAll(/[:.]/g, "-")}`,
);
await mkdir(directory, { recursive: true });
assert.ok(
  !(await readdir(directory)).includes("results.json"),
  "Output already contains a run; choose another --output",
);
console.log(`Session startup regression: ${directory}`);
const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
async function treeFingerprints(relative: string): Promise<{ file: string; sha256: string }[]> {
  const files = await readdir(path.join(root, relative), { recursive: true, withFileTypes: true });
  return Promise.all(
    files
      .filter(
        (entry) =>
          entry.isFile() &&
          !path.relative(root, entry.parentPath).split(path.sep).includes("node_modules"),
      )
      .map(async (entry) => {
        const file = path
          .relative(root, path.join(entry.parentPath, entry.name))
          .replaceAll("\\", "/");
        return { file, sha256: digest(await readFile(path.join(root, file))) };
      }),
  );
}
const sources = (await Promise.all(["src", "packages/view-sdk/src"].map(treeFingerprints)))
  .flat()
  .sort((a, b) => a.file.localeCompare(b.file));
const configs = await Promise.all(
  [
    "pnpm-lock.yaml",
    "package.json",
    "vite.config.ts",
    "tsconfig.main.json",
    "packages/view-sdk/tsconfig.build.json",
  ].map(async (file) => ({ file, sha256: digest(await readFile(path.join(root, file))) })),
);
const sourceFingerprint = digest(JSON.stringify([...sources, ...configs]));
const stampFile = path.join(root, "dist/session-startup-check-build.json");
if (!values["reuse-build"]) {
  for (const project of ["packages/view-sdk/tsconfig.build.json", "tsconfig.main.json"]) {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [require.resolve("typescript/bin/tsc"), "-p", project],
        { cwd: root, stdio: "inherit", windowsHide: true },
      );
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0 ? resolve() : reject(new Error(`Compilation failed: ${project}`)),
      );
    });
  }
  const { build } = await import("vite");
  await build({ configFile: path.join(root, "vite.config.ts"), logLevel: "warn" });
  await writeFile(stampFile, JSON.stringify({ sourceFingerprint }));
} else {
  assert.equal(
    JSON.parse(await readFile(stampFile, "utf8")).sourceFingerprint,
    sourceFingerprint,
    "Sources changed since regression build; remove --reuse-build",
  );
}
const bundles = (
  await Promise.all(
    ["dist/main", "dist/runtime", "dist/preload", "dist/shared", "dist/renderer"].map(
      treeFingerprints,
    ),
  )
).flat();
const scripts = await treeFingerprints("scripts/sessionPrefetch");
const metadata = {
  timestamp: new Date().toISOString(),
  runs,
  seed: 20270101,
  thinking: values.thinking,
  environment: {
    os: `${os.platform()} ${os.release()}`,
    cpu: os.cpus()[0]?.model,
    logicalCpus: os.cpus().length,
    totalMemoryMiB: os.totalmem() / 1048576,
    node: process.version,
  },
  sourceFingerprint,
  sources,
  configs,
  bundles,
  scripts,
  resourceSamplingMs: 100,
  methodology:
    "Full production application, fresh Electron/profile per trial, native mouse/text input, normal cold startup and SDK, loopback fixed SSE. No user credentials or extensions. Renderer DOM/viewport + frame + post-frame task for visible metrics; 9-ping minimum-RTT clock alignment before/after.",
};
const host = path.join(directory, "host");
await mkdir(host);
for (const name of ["host", "preload", "renderer", "modelFixture", "analyze"]) {
  const source = await readFile(new URL(`./${name}.ts`, import.meta.url), "utf8");
  await writeFile(
    path.join(host, name === "host" ? "host.mjs" : `${name}.js`),
    ts.transpileModule(source, {
      compilerOptions: {
        module: name === "host" ? ts.ModuleKind.ESNext : ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
  );
}
await writeFile(
  path.join(host, "package.json"),
  JSON.stringify({ name: "pidesk-session-startup-regression", main: "host.mjs" }),
);
const variants: {
  scenario: TrialConfig["scenario"];
  mode: TrialConfig["mode"];
  dwellMs: number;
}[] = [];
for (const scenario of values.scenario
  ? ([values.scenario] as TrialConfig["scenario"][])
  : (["new", "history"] as const)) {
  for (const mode of values.mode
    ? [values.mode as TrialConfig["mode"]]
    : (["full", "plan"] as const))
    for (const dwellMs of dwells) variants.push({ scenario, mode, dwellMs });
}
let random = metadata.seed;
function shuffle<T>(input: T[]): T[] {
  const result = [...input];
  for (let i = result.length - 1; i > 0; i--) {
    random ^= random << 13;
    random ^= random >>> 17;
    random ^= random << 5;
    const j = (random >>> 0) % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
const trials: TrialResult[] = [];
for (let round = 1; round <= runs; round++) {
  for (const variant of shuffle(variants)) {
    const id = `r${round}-${variant.scenario}-${variant.mode}-${variant.dwellMs}`;
    const trialDirectory = path.join(directory, id);
    await mkdir(trialDirectory);
    const temp = await mkdtemp(path.join(os.tmpdir(), "PiDesk startup "));
    const profile = path.join(temp, "userData");
    const workspace = path.join(temp, "workspace");
    const agent = path.join(temp, "agent");
    await Promise.all([profile, workspace, agent].map((dir) => mkdir(dir)));
    const encoded = `--${workspace.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
    const config: TrialConfig = {
      id,
      round,
      ...variant,
      thinking: values.thinking,
      root,
      directory: trialDirectory,
      profile,
      workspace,
      historyFile: path.join(
        agent,
        "sessions",
        encoded,
        "2026-12-01T00-00-00-000Z_startup-history.jsonl",
      ),
    };
    const configFile = path.join(temp, "trial.json");
    await writeFile(configFile, JSON.stringify(config));
    await writeFile(
      path.join(profile, "settings.json"),
      JSON.stringify({
        // Deliberately retain an old enabled preference: it must have no effect.
        sessionPrefetchEnabled: true,
        defaultProjectDir: workspace,
        locale: "en-US",
        splashEnabled: false,
        sessionIdleReclaimMinutes: 0,
        closeAction: "quit",
        showInTray: false,
        notification: { enabled: false, systemToast: false },
      }),
    );
    try {
      const systemRoot = process.env.SystemRoot ?? "C:/Windows";
      const code = await new Promise<number>((resolve, reject) => {
        const child = spawn(
          require("electron") as string,
          [host, `--user-data-dir=${profile}`, "--lang=en-US"],
          {
            cwd: workspace,
            windowsHide: false,
            stdio: ["ignore", "pipe", "pipe"],
            env: {
              SystemRoot: systemRoot,
              WINDIR: systemRoot,
              ComSpec: process.env.ComSpec,
              PATH: [
                path.join(systemRoot, "System32"),
                path.join(systemRoot, "System32/WindowsPowerShell/v1.0"),
                "C:/Program Files/Git/bin",
              ].join(path.delimiter),
              TEMP: temp,
              TMP: temp,
              HOME: temp,
              USERPROFILE: temp,
              APPDATA: temp,
              LOCALAPPDATA: temp,
              PI_CODING_AGENT_DIR: agent,
              PIDESK_STARTUP_CONFIG: configFile,
            },
          },
        );
        let log = "";
        child.stdout.on("data", (chunk) => {
          log += chunk;
        });
        child.stderr.on("data", (chunk) => {
          log += chunk;
        });
        const timeout = setTimeout(() => child.kill(), 90000);
        child.once("error", reject);
        child.once("exit", (code) => {
          clearTimeout(timeout);
          void writeFile(path.join(trialDirectory, "host.log"), log);
          resolve(code ?? 1);
        });
      });
      const result = JSON.parse(
        await readFile(path.join(trialDirectory, "result.json"), "utf8"),
      ) as TrialResult;
      if ((code === 0) !== (result.status === "passed")) {
        result.status = "failed";
        result.error = `${result.error ? `${result.error}\n` : ""}Host exit/result mismatch (${code})`;
      }
      trials.push(result);
      console.log(
        id +
          ": " +
          result.status +
          " " +
          (result.error?.split("\n")[0] ?? "cold + reused") +
          (result.metrics ? ` answer=${result.metrics[0].sendToVisibleAnswerMs.toFixed(1)}ms` : ""),
      );
    } finally {
      const relative = path.relative(os.tmpdir(), temp);
      assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative));
      await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    await writeReport(directory, trials, metadata);
  }
}
console.log(`Report: ${path.join(directory, "report.md")}`);
if (trials.some((trial) => trial.status === "failed")) process.exitCode = 1;
