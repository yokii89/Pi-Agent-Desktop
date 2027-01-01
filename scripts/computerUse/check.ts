import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { build } from "vite";

const require = createRequire(import.meta.url);
const root = process.cwd();
const args = process.argv.slice(2);
if (args[0] === "--packaged" && (!args[1] || args[1].startsWith("--")))
  throw new Error("Packaged directory is required");
const packaged = args[0] === "--packaged" ? path.resolve(args.splice(0, 2)[1]) : undefined;
const taskFlag = args[0] === "--live-task";
const task = taskFlag ? args.splice(0, 2)[1] : undefined;
if (taskFlag && task !== "reconciliation") throw new Error("Expected live task reconciliation");
const observeOnly = args[0] === "--observe-only" && args.length === 1;
const guideRequestsOnly = args[0] === "--guide-requests" && args.length === 1;
const sdkOnly = args[0] === "--sdk-only" && args.length === 1;
const live = args[0] === "--live-newapi" && args.length === 3;
if ((args.length && !observeOnly && !guideRequestsOnly && !sdkOnly && !live) || (task && !live))
  throw new Error(
    "Expected [--packaged directory] [--live-task reconciliation] [--observe-only | --guide-requests | --sdk-only | --live-newapi credential model]",
  );
const report =
  task || sdkOnly
    ? await (async () => {
        const parent = path.join(
          root,
          sdkOnly ? "artifacts/computer-completion" : "artifacts/computer-reconciliation",
        );
        await mkdir(parent, { recursive: true });
        return mkdtemp(path.join(parent, packaged ? "win-unpacked-" : "development-"));
      })()
    : undefined;
const temp = await mkdtemp(
  path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), "PiDesk computer P0 "),
);
const run = (exe: string, args: string[], env = process.env, windowsHide = true) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn(exe, args, {
      cwd: root,
      windowsHide,
      env,
      stdio: live ? "ignore" : "inherit",
    });
    const timer = setTimeout(
      () => {
        child.kill();
        reject(new Error("Computer verification timed out"));
      },
      task ? 560000 : live ? 260000 : 100000,
    );
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Computer verification exited ${code}`));
    });
  });
try {
  // Paid-model runs exercise the SDK path; native input has its own independent gate.
  if (!observeOnly && !guideRequestsOnly && !sdkOnly && !live)
    await run(process.execPath, [
      "scripts/computerUse/nativeCheck.ts",
      ...(packaged ? ["--packaged", packaged] : []),
    ]);
  if (!observeOnly && !guideRequestsOnly && !sdkOnly && !live)
    await run(process.execPath, [
      "scripts/computerUse/backgroundCheck.ts",
      ...(packaged ? ["--packaged", packaged] : []),
    ]);
  if (!observeOnly && !guideRequestsOnly && !sdkOnly && !live)
    await run(process.execPath, [
      "scripts/computerUse/backgroundFaultCheck.ts",
      ...(packaged ? ["--packaged", packaged] : []),
    ]);
  if (!observeOnly && !guideRequestsOnly && !sdkOnly && !live)
    await run(process.execPath, [
      "scripts/computerUse/guideCheck.ts",
      ...(packaged ? ["--packaged", packaged] : []),
    ]);
  let host = path.join(temp, "host");
  let appRoot = root;
  let exe = require("electron") as string;
  if (packaged) {
    const shell = path.join(temp, "shell");
    await cp(packaged, shell, {
      recursive: true,
      filter: (file) => !path.basename(file).startsWith("app.asar"),
    });
    exe = path.join(shell, "PiDesk.exe");
    host = path.join(shell, "resources/app");
    appRoot = path.join(temp, "fixture/app.asar");
    await cp(path.join(packaged, "resources/app.asar"), appRoot);
    await cp(path.join(packaged, "resources/app.asar.unpacked"), `${appRoot}.unpacked`, {
      recursive: true,
    });
  }
  await mkdir(host, { recursive: true });
  await writeFile(
    path.join(host, "package.json"),
    JSON.stringify({ name: "pidesk-computer-p0", main: "smoke.js" }),
  );
  for (const name of [
    "smoke",
    "preload",
    "sessionSmoke",
    "liveComputerSmoke",
    "liveReconciliation",
  ]) {
    const source = await readFile(new URL(`./${name}.ts`, import.meta.url), "utf8");
    await writeFile(
      path.join(host, `${name}.js`),
      ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
      }).outputText,
    );
  }
  await build({
    configFile: false,
    logLevel: live ? "error" : "warn",
    build: {
      emptyOutDir: false,
      outDir: host,
      minify: false,
      lib: {
        entry: path.join(root, "scripts/computerUse/renderer.ts"),
        name: "PiDeskVoiceProbe",
        formats: ["iife"],
        fileName: () => "renderer.js",
      },
    },
  });
  await writeFile(
    path.join(host, "renderer.html"),
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'"><script src="renderer.js"></script>',
  );
  if (!sdkOnly)
    await build({
      configFile: false,
      logLevel: live ? "error" : "warn",
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [
        {
          name: "computer-control-contexts",
          enforce: "pre",
          resolveId(source, importer) {
            if (
              importer &&
              /\/(?:DesktopVoiceInput|ContinuousVoiceInput|ContinuousVoiceStatus|SessionVoiceControls|ComputerControl|ComputerGuideRequest|TitleBar|SessionHeader|TaskInputToolbar|ContextUsageChip|NavHistory|useT|useVoiceRecording)\.tsx?$/.test(
                importer.replace(/\\/g, "/"),
              ) &&
              /^(?:\.\.\/)+stores\/(?:sessionStore|uiStore|composerStore|extensionViewStore)$/.test(
                source,
              )
            )
              return path.join(root, "scripts/computerUse/controlFixture.ts").replace(/\\/g, "/");
          },
        },
      ],
      esbuild: { jsx: "automatic" },
      build: {
        emptyOutDir: false,
        outDir: host,
        minify: false,
        lib: {
          entry: path.join(root, "scripts/computerUse/controlRenderer.tsx"),
          name: "ComputerControlProbe",
          formats: ["iife"],
          fileName: () => "controlRenderer.js",
          cssFileName: "controlRenderer",
        },
      },
    });
  await writeFile(
    path.join(host, "control.html"),
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\'; font-src \'self\' data:"><link rel="stylesheet" href="controlRenderer.css"><script src="controlRenderer.js"></script>',
  );
  const result = path.join(temp, "result.txt");
  const isolatedHome = path.join(temp, "home");
  await mkdir(isolatedHome);
  if (live) {
    const { prepareLiveProfile } = await import("../agentRuntime/liveProfile.ts");
    await prepareLiveProfile(path.join(isolatedHome, ".pi/agent"), args[1], undefined, args[2]);
  }
  await run(
    exe,
    [...(packaged ? [] : [host]), `--user-data-dir=${path.join(temp, "userData")}`],
    {
      SystemRoot: process.env.SystemRoot,
      WINDIR: process.env.SystemRoot,
      ComSpec: process.env.ComSpec,
      PATH: path.join(process.env.SystemRoot ?? "C:\\Windows", "System32"),
      TEMP: temp,
      TMP: temp,
      HOME: isolatedHome,
      USERPROFILE: isolatedHome,
      APPDATA: isolatedHome,
      LOCALAPPDATA: isolatedHome,
      PI_CODING_AGENT_DIR: path.join(isolatedHome, ".pi/agent"),
      PIDESK_COMPUTER_FIXTURE: path.join(
        root,
        "native/computer-windows/target/release/pidesk-computer-fixture.exe",
      ),
      PIDESK_P0_ROOT: appRoot,
      PIDESK_P0_RESULT: result,
      PIDESK_P0_PACKAGED: packaged ? "1" : undefined,
      PIDESK_COMPUTER_LIVE_MODEL: live ? args[2] : undefined,
      PIDESK_COMPUTER_LIVE_TASK: task,
      PIDESK_COMPUTER_LIVE_REPORT: report,
      PIDESK_COMPUTER_OBSERVE_ONLY: observeOnly ? "1" : undefined,
      PIDESK_COMPUTER_GUIDE_REQUEST_ONLY: guideRequestsOnly ? "1" : undefined,
      PIDESK_COMPUTER_SDK_ONLY: sdkOnly ? "1" : undefined,
      ELECTRON_RUN_AS_NODE: undefined,
    },
    false,
  ).catch(async (error: unknown) => {
    const failure = await readFile(result, "utf8").catch(() => "");
    if (report && /^COMPUTER_[A-Z_]+$/.test(failure)) {
      await writeFile(path.join(report, "failure.txt"), failure);
      console.log(`Task report: ${report}`);
    }
    if (/^COMPUTER_[A-Z_]+$/.test(failure)) throw new Error(failure);
    throw error;
  });
  console.log(
    "Computer/voice (synthetic microphone, " +
      (live ? "local and live models, " : "local model, ") +
      (packaged ? "win-unpacked" : "development") +
      "): " +
      (await readFile(result, "utf8")),
  );
  if (report) {
    if (sdkOnly) await cp(result, path.join(report, "result.txt"));
    console.log(`Task report: ${report}`);
  }
} finally {
  // temp is the exact directory created above; no project or user profile is removed.
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
