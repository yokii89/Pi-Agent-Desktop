import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { cp, link, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import type { VoiceAudio, VoiceModelId } from "../../src/shared/voice";

const root = process.env.PIDESK_GPU_ROOT;
const report = process.env.PIDESK_GPU_REPORT;
const modelRoot = process.env.PIDESK_GPU_MODELS;
const statePath = process.env.PIDESK_GPU_STATE;
assert.ok(root && report && modelRoot && statePath);
const load = (file: string) => require(path.join(root, "dist", file));
const { OfflineVoiceRuntime }: typeof import("../../src/main/voice/offlineRuntime") = load(
  "main/voice/offlineRuntime.js",
);
const { createSpeechProcess }: typeof import("../../src/main/voice/speechProcess") = load(
  "main/voice/speechProcess.js",
);
const { VoiceModelStore }: typeof import("../../src/main/voice/modelStore") = load(
  "main/voice/modelStore.js",
);
const { CudaRuntimeFiles }: typeof import("../../src/main/voice/cudaRuntime") = load(
  "main/voice/cudaRuntime.js",
);
const { VoiceService }: typeof import("../../src/main/voice/voiceService") = load(
  "main/voice/voiceService.js",
);
const { DEFAULT_VOICE_SETTINGS }: typeof import("../../src/shared/voice") = load("shared/voice.js");
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
let phase = "install";
let done = false;
const processes: {
  pid: number;
  model: VoiceModelId;
  backend: "cpu" | "cuda";
  phase: string;
  exited?: string;
}[] = [];
const samples: {
  at: string;
  phase: string;
  model: VoiceModelId;
  pid: number;
  workingMiB: number;
  privateMiB: number;
  cpuSeconds: number;
}[] = [];
const rounds: {
  scenario: string;
  model: VoiceModelId;
  audioSeconds: number;
  wallMs: number;
  text: string;
  cpuSeconds: number;
}[] = [];
const checks: string[] = [];
const state = () =>
  writeFileSync(
    statePath,
    JSON.stringify({ phase, pids: processes.map((item) => item.pid), done }),
  );
const spawnSpeech = (model: VoiceModelId, directory: string, cpuFallback?: true) => {
  const child = createSpeechProcess(model, directory, cpuFallback);
  child.stderr?.on("data", (chunk: Buffer) =>
    appendFileSync(path.join(report, "native-stderr.log"), chunk),
  );
  child.once("spawn", () => {
    assert.ok(child.pid);
    const item = {
      pid: child.pid,
      model,
      backend:
        model === "whisper:small-cuda" && !cpuFallback ? ("cuda" as const) : ("cpu" as const),
      phase,
      exited: undefined as string | undefined,
    };
    processes.push(item);
    state();
    child.once("exit", () => {
      item.exited = new Date().toISOString();
      state();
    });
  });
  return child;
};
// Benchmarks must reject CUDA fallback rather than count CPU work as GPU throughput.
const runtime = new OfflineVoiceRuntime(spawnSpeech, { requireCuda: true });
let selected: VoiceModelId = "whisper:small";
const models = new VoiceModelStore({
  root: modelRoot,
  changed: () => {},
  fetch: async () => {
    throw new Error("Network forbidden in GPU fixture check");
  },
});
const service = new VoiceService({
  settings: () => ({ ...DEFAULT_VOICE_SETTINGS, localModel: selected, language: "zh" }),
  models,
  runtime,
});
async function until(predicate: () => boolean, timeout = 180_000) {
  const start = performance.now();
  while (!predicate()) {
    assert.ok(performance.now() - start < timeout, `Timed out: ${phase}`);
    await delay(25);
  }
}
function sample() {
  const metrics = app.getAppMetrics();
  for (const item of processes.filter((entry) => !entry.exited)) {
    const metric = metrics.find((entry) => entry.pid === item.pid);
    if (metric)
      samples.push({
        at: new Date().toISOString(),
        phase,
        model: item.model,
        pid: item.pid,
        workingMiB: metric.memory.workingSetSize / 1024,
        privateMiB: (metric.memory.privateBytes ?? 0) / 1024,
        cpuSeconds: metric.cpu.cumulativeCPUUsage ?? 0,
      });
  }
}
const timeout = setTimeout(() => app.exit(1), 400_000);
app.on("window-all-closed", () => {});
void app
  .whenReady()
  .then(async () => {
    state();
    const notices = JSON.parse(
      await readFile(path.join(root, "assets/voice/CUDA-SOURCES.json"), "utf8"),
    ) as { file: string; sha256: string }[];
    const { createHash } = require("node:crypto") as typeof import("node:crypto");
    for (const notice of notices)
      assert.equal(
        createHash("sha256")
          .update(await readFile(path.join(root, "assets/voice", notice.file)))
          .digest("hex"),
        notice.sha256,
      );
    checks.push("Preserved NVIDIA license assets match their pinned source hashes");
    const gpuDirectory = models.directory("whisper:small-cuda");
    // Always exercise installation from archives, including the packaged ASAR -> copied N-API path.
    await new CudaRuntimeFiles().remove(gpuDirectory);
    phase = "install-cancel";
    state();
    models.startInstall("whisper:small-cuda");
    await until(() => {
      const status = models.snapshot().models.find((item) => item.id === "whisper:small-cuda");
      return status?.state === "verifying" && status.downloaded === status.total;
    });
    await delay(80);
    await models.cancelDownload();
    assert.equal(
      models.snapshot().models.find((item) => item.id === "whisper:small-cuda")?.state,
      "missing",
    );
    assert.ok(!(await readdir(gpuDirectory)).includes("cuda-runtime.part"));
    checks.push("Cancelled runtime extraction leaves no ready model or partial DLL directory");
    phase = "install";
    state();
    const installationStart = performance.now();
    models.startInstall("whisper:small-cuda");
    await until(() =>
      ["ready", "error"].includes(
        models.snapshot().models.find((item) => item.id === "whisper:small-cuda")?.state ?? "",
      ),
    );
    assert.equal(
      models.snapshot().models.find((item) => item.id === "whisper:small-cuda")?.state,
      "ready",
      JSON.stringify(models.snapshot()),
    );
    const installationMs = performance.now() - installationStart;
    checks.push(
      "Pinned archives extracted, every DLL and copied N-API adapter verified; network disabled",
    );
    const shortPath = process.env.PIDESK_GPU_SHORT;
    const longPath = process.env.PIDESK_GPU_LONG;
    assert.ok(shortPath && longPath);
    const short: VoiceAudio = {
      mimeType: "audio/wav",
      bytes: await readFile(shortPath),
    };
    const long: VoiceAudio = {
      mimeType: "audio/wav",
      bytes: await readFile(longPath),
    };
    const verificationMs: Record<string, number> = {};
    for (const model of ["whisper:small", "whisper:small-cuda"] as const) {
      const start = performance.now();
      await models.ensure(model, new AbortController().signal);
      verificationMs[model] = performance.now() - start;
    }
    const sampler = setInterval(sample, 100);
    async function round(
      scenario: string,
      audio: VoiceAudio,
      seconds: number,
      evaluationDirectory?: string,
    ) {
      phase = scenario;
      state();
      sample();
      const last = processes.at(-1);
      const before =
        app.getAppMetrics().find((item) => item.pid === last?.pid)?.cpu.cumulativeCPUUsage ?? 0;
      const start = performance.now();
      let text: string;
      if (evaluationDirectory) {
        text = await runtime.transcribe(
          selected,
          "zh",
          evaluationDirectory,
          audio,
          AbortSignal.timeout(60_000),
        );
      } else {
        const { id } = service.begin(1);
        text = await service.transcribe(1, id, audio);
      }
      const wallMs = performance.now() - start;
      sample();
      const current = processes.at(-1);
      const after =
        app.getAppMetrics().find((item) => item.pid === current?.pid)?.cpu.cumulativeCPUUsage ?? 0;
      assert.ok(text.length > 4);
      rounds.push({
        scenario,
        model: selected,
        audioSeconds: seconds,
        wallMs,
        text,
        cpuSeconds: Math.max(0, after - (current === last ? before : 0)),
      });
      console.log(JSON.stringify(rounds.at(-1)));
    }
    try {
      for (const [model, prefix] of [
        ["whisper:small", "cpu"],
        ["whisper:small-cuda", "gpu"],
      ] as const) {
        selected = model;
        await round(`${prefix}-cold`, short, 4.315);
        for (let i = 0; i < 5; i++) await round(`${prefix}-short-${i + 1}`, short, 4.315);
        for (let i = 0; i < 3; i++) await round(`${prefix}-long-${i + 1}`, long, 20);
        if (prefix === "gpu")
          assert.ok(
            processes.filter((item) => item.model === "whisper:small").every((item) => item.exited),
          );
      }
      checks.push(
        "CPU/GPU model switch waits for old worker exit; both produce Chinese transcripts",
      );
      phase = "gpu-idle";
      state();
      const idleStart = performance.now();
      const warm = processes.at(-1);
      assert.ok(warm);
      await until(() => !!warm.exited, 70_000);
      const idleReleaseMs = performance.now() - idleStart;
      checks.push("Warm GPU worker exits after actual 60-second idle period");
      phase = "gpu-cancel";
      state();
      const controller = new AbortController();
      const pending = runtime.transcribe(selected, "zh", gpuDirectory, long, controller.signal);
      const rejection = assert.rejects(pending, /VOICE_CANCELLED/);
      await delay(200);
      controller.abort();
      await rejection;
      assert.ok(processes.at(-1)?.exited);
      checks.push("Cancelling active GPU initialization/inference waits for actual worker exit");
      phase = "gpu-missing-runtime";
      state();
      const broken = path.join(modelRoot, "broken-gpu");
      const brokenRuntime = path.join(broken, "cuda-runtime");
      await mkdir(brokenRuntime, { recursive: true });
      for (const name of ["small-encoder.onnx", "small-decoder.onnx", "small-tokens.txt"]) {
        try {
          await link(path.join(gpuDirectory, name), path.join(broken, name));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
      for (const name of await readdir(path.join(gpuDirectory, "cuda-runtime"))) {
        if (name !== "onnxruntime_providers_cuda.dll")
          await cp(path.join(gpuDirectory, "cuda-runtime", name), path.join(brokenRuntime, name));
      }
      await assert.rejects(
        new CudaRuntimeFiles().ensure(broken, new AbortController().signal),
        /VOICE_GPU_MISSING/,
      );
      // Deliberately bypass the store to exercise sherpa's real silent fallback and our log barrier.
      await assert.rejects(
        runtime.transcribe(selected, "zh", broken, short, new AbortController().signal),
        /VOICE_GPU/,
      );
      assert.ok(processes.at(-1)?.exited);
      checks.push(
        "Missing GPU DLL rejected by integrity check; native silent CPU fallback also rejected, no retry",
      );
      phase = "gpu-auto-cpu-fallback";
      state();
      const notices: string[] = [];
      const fallbackRuntime = new OfflineVoiceRuntime(spawnSpeech, {
        onCpuFallback: (id) => notices.push(id),
      });
      try {
        const text = await fallbackRuntime.transcribe(
          selected,
          "zh",
          broken,
          short,
          new AbortController().signal,
        );
        assert.ok(text.includes("本地语音识别测试"));
        assert.equal(notices.length, 1);
        assert.equal(processes.at(-1)?.backend, "cpu");
        assert.ok(processes.at(-2)?.exited);
        checks.push(
          "Failed GPU initialization retires before CPU FP32 inference; one fallback notice, no download",
        );
      } finally {
        await fallbackRuntime.reset();
      }
      const evaluationDirectory = path.join(modelRoot, "gpu-int8-evaluation");
      const evaluationRuntime = path.join(evaluationDirectory, "cuda-runtime");
      await mkdir(evaluationRuntime, { recursive: true });
      // Development fixture only: verified CPU int8 weights under the worker's expected names.
      // Product manifests and installed model files stay unchanged; this is never a settings option.
      for (const [source, target] of [
        ["small-encoder.int8.onnx", "small-encoder.onnx"],
        ["small-decoder.int8.onnx", "small-decoder.onnx"],
        ["small-tokens.txt", "small-tokens.txt"],
      ]) {
        try {
          await link(
            path.join(models.directory("whisper:small"), source),
            path.join(evaluationDirectory, target),
          );
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
      for (const name of await readdir(path.join(gpuDirectory, "cuda-runtime"))) {
        try {
          await link(
            path.join(gpuDirectory, "cuda-runtime", name),
            path.join(evaluationRuntime, name),
          );
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
      await models.ensure("whisper:small", new AbortController().signal);
      await new CudaRuntimeFiles().ensure(evaluationDirectory, new AbortController().signal);
      let int8Evaluation: { state: "completed" | "rejected"; error?: string };
      try {
        await round("gpu-int8-cold", short, 4.315, evaluationDirectory);
        for (let i = 0; i < 5; i++)
          await round(`gpu-int8-short-${i + 1}`, short, 4.315, evaluationDirectory);
        for (let i = 0; i < 3; i++)
          await round(`gpu-int8-long-${i + 1}`, long, 20, evaluationDirectory);
        int8Evaluation = { state: "completed" };
      } catch (error) {
        assert.ok(error instanceof Error && /^(VOICE_GPU|VOICE_CANCELLED)$/.test(error.message));
        int8Evaluation = { state: "rejected", error: error.message };
      } finally {
        await runtime.reset();
      }
      checks.push(`GPU int8 evaluation ${int8Evaluation.state}; product CUDA model remains FP32`);
      selected = "whisper:small";
      await round("cpu-after-gpu-error", short, 4.315);
      checks.push("Explicit CPU selection still works after GPU failure");
      const median = (values: number[]) =>
        [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
      const summary = ["cpu", "gpu"].map((prefix) => ({
        device: prefix,
        coldMs: rounds.find((item) => item.scenario === `${prefix}-cold`)?.wallMs,
        shortMedianMs: median(
          rounds
            .filter((item) => item.scenario.startsWith(`${prefix}-short-`))
            .map((item) => item.wallMs),
        ),
        longMedianMs: median(
          rounds
            .filter((item) => item.scenario.startsWith(`${prefix}-long-`))
            .map((item) => item.wallMs),
        ),
        peakWorkingMiB: Math.max(
          0,
          ...samples
            .filter(
              (item) =>
                item.model === (prefix === "gpu" ? "whisper:small-cuda" : "whisper:small") &&
                /^(cpu|gpu)-(cold|short-|long-)/.test(item.phase),
            )
            .map((item) => item.workingMiB),
        ),
        peakPrivateMiB: Math.max(
          0,
          ...samples
            .filter(
              (item) =>
                item.model === (prefix === "gpu" ? "whisper:small-cuda" : "whisper:small") &&
                /^(cpu|gpu)-(cold|short-|long-)/.test(item.phase),
            )
            .map((item) => item.privateMiB),
        ),
      }));
      await writeFile(path.join(report, "memory-samples.json"), JSON.stringify(samples));
      await writeFile(
        path.join(report, "results.json"),
        JSON.stringify(
          {
            at: new Date().toISOString(),
            appRoot: root,
            versions: process.versions,
            cpu: os.cpus()[0].model,
            logicalCpus: os.cpus().length,
            installationMs,
            verificationMs,
            idleReleaseMs,
            summary,
            int8Evaluation,
            rounds,
            processes,
            checks,
            note: "Actual production VoiceService/Runtime/utilityProcess. CPU int8 vs NVIDIA FP32 Whisper small, two CPU threads, Mandarin synthetic clips. Cold means a fresh process; SHA verification measured separately; OS file cache unspecified. No physical microphone.",
          },
          null,
          2,
        ),
      );
    } finally {
      clearInterval(sampler);
      await service.dispose();
    }
  })
  .then(() => {
    done = true;
    state();
    clearTimeout(timeout);
    app.exit(0);
  })
  .catch(async (error) => {
    console.error(error);
    await writeFile(path.join(report, "error.txt"), String(error.stack ?? error));
    await service.dispose();
    done = true;
    state();
    clearTimeout(timeout);
    app.exit(1);
  });
