import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { build } from "vite";
import { prepareLiveProfile } from "../agentRuntime/liveProfile.ts";

const args = process.argv.slice(2);
let packaged: string | undefined;
let browser: "chrome" | "edge" = "chrome";
let credential: string | undefined;
let model: string | undefined;
while (args.length) {
  const flag = args.shift();
  if (flag === "--packaged" && !packaged) packaged = path.resolve(args.shift() ?? "");
  else if (flag === "--browser") {
    const value = args.shift();
    assert.ok(value === "chrome" || value === "edge");
    browser = value;
  } else if (flag === "--live-newapi" && !credential) {
    credential = args.shift();
    model = args.shift();
  } else
    throw new Error(
      "Expected [--packaged directory] [--browser chrome|edge] --live-newapi credential model",
    );
}
assert.ok(
  credential && model && !credential.startsWith("--") && !model.startsWith("--"),
  "Explicit live credential and model are required",
);
const root = process.cwd();
const require = createRequire(import.meta.url);
const parent = path.join(root, "artifacts/computer-guide-live");
await mkdir(parent, { recursive: true });
const report = await mkdtemp(
  path.join(parent, `${(packaged ? "win-unpacked-" : "development-") + browser}-`),
);
const temp = await mkdtemp(
  path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), "PiDesk Guide live "),
);
console.log(`Guide live report: ${report}`);
try {
  let host = path.join(temp, "host");
  let appRoot = root;
  let executable = require("electron") as string;
  if (packaged) {
    const shell = path.join(temp, "shell");
    await cp(packaged, shell, {
      recursive: true,
      filter: (file) => !path.basename(file).startsWith("app.asar"),
    });
    executable = path.join(shell, "PiDesk.exe");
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
    JSON.stringify({ name: "pidesk-guide-live-check", main: "guideLiveSmoke.js" }),
  );
  for (const name of ["guideLiveSmoke", "guideBrowser"]) {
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
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "guide-live-ui-context",
        enforce: "pre",
        resolveId(source, importer) {
          if (
            importer &&
            /\/(?:ComputerGuideRequest|useT)\.tsx?$/.test(importer.replace(/\\/g, "/")) &&
            /^(?:\.\.\/)+stores\/(?:sessionStore|uiStore)$/.test(source)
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
        entry: path.join(root, "scripts/computerUse/guideLiveRenderer.tsx"),
        name: "GuideLiveAcceptance",
        formats: ["iife"],
        fileName: () => "renderer.js",
        cssFileName: "renderer",
      },
    },
  });
  await writeFile(
    path.join(host, "index.html"),
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; font-src \'self\' data:"><link rel="stylesheet" href="renderer.css"><script defer src="renderer.js"></script>',
  );
  const isolatedHome = path.join(temp, "home");
  const agent = path.join(isolatedHome, ".pi/agent");
  await prepareLiveProfile(agent, credential, undefined, model);
  const env = {
    SystemRoot: process.env.SystemRoot,
    WINDIR: process.env.SystemRoot,
    ComSpec: process.env.ComSpec,
    PATH: path.join(process.env.SystemRoot ?? "C:/Windows", "System32"),
    TEMP: temp,
    TMP: temp,
    HOME: isolatedHome,
    USERPROFILE: isolatedHome,
    APPDATA: isolatedHome,
    LOCALAPPDATA: isolatedHome,
    ProgramFiles: process.env.ProgramFiles,
    "ProgramFiles(x86)": process.env["ProgramFiles(x86)"],
    PI_CODING_AGENT_DIR: agent,
    PIDESK_GUIDE_ROOT: appRoot,
    PIDESK_GUIDE_TEMP: temp,
    PIDESK_GUIDE_REPORT: report,
    PIDESK_GUIDE_BROWSER: browser,
    PIDESK_GUIDE_MODEL: model,
    PIDESK_GUIDE_LAUNCHER: path.join(
      root,
      "native/computer-windows/target/release/pidesk-computer-fixture.exe",
    ),
    PIDESK_GUIDE_BROWSER_USERPROFILE: process.env.USERPROFILE,
    PIDESK_GUIDE_BROWSER_LOCALAPPDATA: process.env.LOCALAPPDATA,
    PIDESK_GUIDE_BROWSER_APPDATA: process.env.APPDATA,
    PIDESK_GUIDE_PACKAGED: packaged ? "1" : undefined,
    ELECTRON_RUN_AS_NODE: undefined,
  };
  const code = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(
      executable,
      [...(packaged ? [] : [host]), `--user-data-dir=${path.join(temp, "userData")}`],
      {
        cwd: root,
        env,
        windowsHide: true,
        stdio: "ignore",
      },
    );
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("GUIDE_LIVE_TIMEOUT"));
    }, 480_000);
    child.once("error", () => {
      clearTimeout(timer);
      reject(new Error("GUIDE_LIVE_LAUNCH"));
    });
    child.once("exit", (value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
  const result = JSON.parse(await readFile(path.join(report, "result.json"), "utf8")) as {
    status: string;
    phase: string;
  };
  console.log(`Guide live ${browser}: ${result.status} (${result.phase})`);
  if (code !== 0 || result.status !== "passed") process.exitCode = 1;
} finally {
  // Exact mkdtemp path, separate from both the user's profile and retained evidence.
  assert.ok(
    path.dirname(temp) === path.resolve(process.env.LOCALAPPDATA ?? os.tmpdir()) &&
      path.basename(temp).startsWith("PiDesk Guide live "),
  );
  await rm(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
}
