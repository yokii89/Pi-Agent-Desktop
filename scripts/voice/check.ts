import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { build } from "vite";
import { prepareContinuousFixtures } from "./continuousFixtures.ts";

const require = createRequire(import.meta.url);
const root = process.cwd();
const args = process.argv.slice(2);
let packaged: string | undefined;
let fixtures: string | undefined;
while (args.length) {
  const option = args.shift();
  const value = args.shift();
  assert.ok(
    value && (option === "--packaged" || option === "--models"),
    "Expected [--packaged dir] [--models fixtureDir]",
  );
  if (option === "--packaged") packaged = path.resolve(value);
  else fixtures = path.resolve(value);
}
const base = packaged ? process.env.LOCALAPPDATA || os.homedir() : os.tmpdir();
const temp = await mkdtemp(path.join(base, "PiDesk Speech "));
const report = path.join(root, "temp/voice-report", packaged ? "packaged" : "development");
await mkdir(report, { recursive: true });
try {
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
  const segmentFixtures = path.join(temp, "segment-fixtures");
  await prepareContinuousFixtures(segmentFixtures);
  await writeFile(
    path.join(host, "package.json"),
    JSON.stringify({ name: "pidesk-speech-smoke", main: "smoke.js" }),
  );
  for (const name of ["smoke", "nativeProbe", "continuousProbe"]) {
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
    base: "./",
    logLevel: "warn",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    esbuild: { jsx: "automatic" },
    build: {
      emptyOutDir: false,
      outDir: host,
      minify: false,
      lib: {
        entry: path.join(root, "scripts/voice/renderer.tsx"),
        name: "VoiceProbe",
        formats: ["iife"],
        fileName: () => "renderer.js",
        cssFileName: "renderer",
      },
    },
  });
  await writeFile(
    path.join(host, "renderer.html"),
    `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:"><link rel="stylesheet" href="renderer.css"></head><body><div id="root"></div><script src="renderer.js"></script></body></html>`,
  );
  const env: NodeJS.ProcessEnv = {
    SystemRoot: process.env.SystemRoot,
    WINDIR: process.env.WINDIR,
    SystemDrive: process.env.SystemDrive,
    PATH: process.env.SystemRoot ? path.join(process.env.SystemRoot, "System32") : process.env.PATH,
    TEMP: temp,
    TMP: temp,
    USERPROFILE: temp,
    APPDATA: temp,
    LOCALAPPDATA: temp,
    PIDESK_VOICE_ROOT: appRoot,
    PIDESK_VOICE_REPORT: report,
    PIDESK_VOICE_MODELS: fixtures,
    PIDESK_VOICE_SEGMENTS: segmentFixtures,
  };
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      exe,
      [
        ...(packaged ? [] : [host]),
        `--user-data-dir=${path.join(temp, "profile")}`,
        "--lang=en-US",
      ],
      { env, cwd: temp, stdio: "inherit", windowsHide: true },
    );
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Speech verification timed out"));
    }, 300_000);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Speech verification exited ${code}`));
    });
  });
  console.log(await readFile(path.join(report, "result.txt"), "utf8"));
} finally {
  assert.equal(path.dirname(path.resolve(temp)), path.resolve(base));
  assert.ok(path.basename(temp).startsWith("PiDesk Speech "));
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
