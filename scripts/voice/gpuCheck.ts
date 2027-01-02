import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { cp, link, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { CUDA_RUNTIME_ARCHIVES } from "../../src/main/voice/cudaCatalog.ts";

const projectRequire = createRequire(import.meta.url);
const root = process.cwd();
const args = process.argv.slice(2);
const options = new Map<string, string>();
while (args.length) {
  const key = args.shift();
  const value = args.shift();
  assert.ok(key && value && ["--packaged", "--archives", "--fixtures", "--long"].includes(key));
  options.set(key, path.resolve(value));
}
const packaged = options.get("--packaged");
const archives = options.get("--archives") ?? path.join(root, "temp/voice-gpu-probe");
const fixtures = options.get("--fixtures") ?? path.join(root, "temp/voice-verification");
const long =
  options.get("--long") ?? path.join(root, "temp/whisper-small-benchmark-2027-01-02/long-20s.wav");
const report = path.join(root, "temp/voice-gpu-report", packaged ? "packaged" : "development");
const models = path.join(root, "temp/voice-gpu-report/models");
await mkdir(report, { recursive: true });
await writeFile(path.join(report, "native-stderr.log"), "");
await unlink(path.join(report, "error.txt")).catch((error: NodeJS.ErrnoException) => {
  if (error.code !== "ENOENT") throw error;
});
const base = process.env.LOCALAPPDATA ?? os.tmpdir();
const temporary = await mkdtemp(path.join(base, "PiDesk NVIDIA 验证 "));
async function fixture(source: string, target: string) {
  try {
    await link(source, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return;
    await cp(source, target);
  }
}
let counter: ReturnType<typeof spawn> | undefined;
try {
  for (const [id, names, source] of [
    [
      "whisper-small",
      ["small-encoder.int8.onnx", "small-decoder.int8.onnx", "small-tokens.txt"],
      path.join(fixtures, "models/whisper-small"),
    ],
    ["whisper-small-cuda", ["small-encoder.onnx", "small-decoder.onnx"], archives],
  ] as const) {
    const directory = path.join(models, id);
    await mkdir(directory, { recursive: true });
    for (const name of names) await fixture(path.join(source, name), path.join(directory, name));
  }
  const gpuDirectory = path.join(models, "whisper-small-cuda");
  await fixture(
    path.join(fixtures, "models/whisper-small/small-tokens.txt"),
    path.join(gpuDirectory, "small-tokens.txt"),
  );
  for (const archive of CUDA_RUNTIME_ARCHIVES)
    await fixture(path.join(archives, archive.name), path.join(gpuDirectory, archive.name));

  let appRoot = root;
  let host = path.join(temporary, "host");
  let executable = projectRequire("electron") as string;
  if (packaged) {
    const shell = path.join(temporary, "shell");
    await cp(packaged, shell, {
      recursive: true,
      filter: (file) => !path.basename(file).startsWith("app.asar"),
    });
    executable = path.join(shell, "PiDesk.exe");
    host = path.join(shell, "resources/app");
    appRoot = path.join(temporary, "fixture/app.asar");
    await mkdir(path.dirname(appRoot), { recursive: true });
    await cp(path.join(packaged, "resources/app.asar"), appRoot);
    await cp(path.join(packaged, "resources/app.asar.unpacked"), `${appRoot}.unpacked`, {
      recursive: true,
    });
  }
  await mkdir(host, { recursive: true });
  await writeFile(
    path.join(host, "package.json"),
    JSON.stringify({ name: "pidesk-nvidia-check", main: "probe.js" }),
  );
  const source = await readFile(new URL("./gpuProbe.ts", import.meta.url), "utf8");
  await writeFile(
    path.join(host, "probe.js"),
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
  );
  const state = path.join(report, "state.json");
  const counters = path.join(report, "gpu-memory.ndjson");
  await writeFile(state, JSON.stringify({ phase: "launch", pids: [], done: false }));
  await writeFile(counters, "");
  const sampling = `
$ErrorActionPreference = 'Stop'
$deadline = [DateTime]::UtcNow.AddMinutes(8)
do {
  try {
    $state = [IO.File]::ReadAllText($env:PIDESK_GPU_STATE) | ConvertFrom-Json
    if ($state.pids.Count -gt 0) {
      $rows = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory)
      foreach ($row in $rows) {
        if ($row.Name -match '^pid_([0-9]+)_') {
          $speechPid = [int]$Matches[1]
          if ($state.pids -contains $speechPid) {
            $entry = [pscustomobject]@{at=[DateTime]::UtcNow.ToString('o'); phase=$state.phase; pid=$speechPid; name=$row.Name; dedicated=[double]$row.DedicatedUsage; shared=[double]$row.SharedUsage}
            [IO.File]::AppendAllText($env:PIDESK_GPU_COUNTERS, ($entry | ConvertTo-Json -Compress) + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
          }
        }
      }
    }
  } catch { [IO.File]::AppendAllText($env:PIDESK_GPU_COUNTERS, '{"sampleError":true}' + [Environment]::NewLine) }
  if (-not $state.done) { Start-Sleep -Milliseconds 250 }
} while (-not $state.done -and [DateTime]::UtcNow -lt $deadline)
`;
  const env: NodeJS.ProcessEnv = {
    SystemRoot: process.env.SystemRoot,
    WINDIR: process.env.WINDIR,
    SystemDrive: process.env.SystemDrive,
    PATH: path.join(process.env.SystemRoot ?? "C:/Windows", "System32"),
    TEMP: temporary,
    TMP: temporary,
    USERPROFILE: temporary,
    APPDATA: temporary,
    LOCALAPPDATA: temporary,
    PIDESK_GPU_ROOT: appRoot,
    PIDESK_GPU_REPORT: report,
    PIDESK_GPU_MODELS: models,
    PIDESK_GPU_SHORT: path.join(fixtures, "chinese.wav"),
    PIDESK_GPU_LONG: long,
    PIDESK_GPU_STATE: state,
    PIDESK_GPU_COUNTERS: counters,
  };
  counter = spawn(
    path.join(
      process.env.SystemRoot ?? "C:/Windows",
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    ),
    [
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(sampling, "utf16le").toString("base64"),
    ],
    { env, windowsHide: true, stdio: "ignore" },
  );
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      executable,
      [
        ...(packaged ? [] : [host]),
        `--user-data-dir=${path.join(temporary, "profile")}`,
        "--lang=en-US",
      ],
      { env, cwd: temporary, windowsHide: true, stdio: "inherit" },
    );
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("NVIDIA check timed out"));
    }, 420_000);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error(`NVIDIA check exited ${code}`));
    });
  });
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      counter?.kill();
      resolve();
    }, 5000);
    counter?.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    if (counter?.exitCode !== null) {
      clearTimeout(timer);
      resolve();
    }
  });
  const result = JSON.parse(await readFile(path.join(report, "results.json"), "utf8"));
  const gpuRows = (await readFile(counters, "utf8"))
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const measuredPids = result.processes
    .filter(
      (item: { model: string; phase: string }) =>
        item.model === "whisper:small-cuda" && item.phase === "gpu-cold",
    )
    .map((item: { pid: number }) => item.pid);
  const allocation = gpuRows.filter((row) => measuredPids.includes(row.pid));
  const dedicatedMiB = Math.max(0, ...allocation.map((row) => row.dedicated / 1024 ** 2));
  assert.ok(
    dedicatedMiB > 100,
    "No per-process dedicated GPU allocation observed; do not report GPU success",
  );
  result.gpuMemory = {
    dedicatedMiB,
    sharedMiB: Math.max(0, ...allocation.map((row) => row.shared / 1024 ** 2)),
    samples: allocation.length,
    source: "Windows GPU Process Memory counters by STT PID (WDDM)",
  };
  if (result.int8Evaluation?.state === "completed") {
    const int8Pids = result.processes
      .filter((item: { phase: string }) => item.phase === "gpu-int8-cold")
      .map((item: { pid: number }) => item.pid);
    const int8Allocation = gpuRows.filter((row) => int8Pids.includes(row.pid));
    result.int8Evaluation.gpuMemory = {
      dedicatedMiB: Math.max(0, ...int8Allocation.map((row) => row.dedicated / 1024 ** 2)),
      sharedMiB: Math.max(0, ...int8Allocation.map((row) => row.shared / 1024 ** 2)),
      samples: int8Allocation.length,
    };
    const median = (prefix: string) => {
      const values = result.rounds
        .filter((item: { scenario: string }) => item.scenario.startsWith(prefix))
        .map((item: { wallMs: number }) => item.wallMs)
        .sort((a: number, b: number) => a - b);
      return values[Math.floor(values.length / 2)];
    };
    result.int8Evaluation.shortMedianMs = median("gpu-int8-short-");
    result.int8Evaluation.longMedianMs = median("gpu-int8-long-");
  }
  if (packaged) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path.join(packaged, "resources/app.asar")))
      hash.update(chunk);
    result.artifact = { directory: packaged, asarSha256: hash.digest("hex") };
  }
  await writeFile(path.join(report, "results.json"), JSON.stringify(result, null, 2));
  console.log(
    JSON.stringify(
      {
        report,
        gpuMemory: result.gpuMemory,
        summary: result.summary,
        int8Evaluation: result.int8Evaluation,
        checks: result.checks,
      },
      null,
      2,
    ),
  );
} finally {
  counter?.kill();
  assert.equal(path.dirname(temporary), path.resolve(base));
  assert.ok(path.basename(temporary).startsWith("PiDesk NVIDIA 验证 "));
  await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
