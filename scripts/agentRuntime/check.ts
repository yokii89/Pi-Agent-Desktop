import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import ts from "typescript";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const packaged = args[0] === "--packaged";
const sourceDir = packaged ? args.splice(0, 2)[1] : undefined;
const live = args[0] === "--live-newapi";
const native = args[0] === "--native" && args.length === 1;
const ecosystem = native || args[0] === "--extensions";
if (!native && args.length && !(live && args.length === 3) && !(ecosystem && args.length === 2)) {
  throw new Error(
    "Expected [--packaged dir] [--live-newapi name entry | --extensions packagesDir | --native]",
  );
}
// Windows 的临时目录可能禁止 Chromium 启动辅助进程。测试 EXE 放在独立用户目录，不关沙箱。
const base = packaged ? process.env.LOCALAPPDATA || os.homedir() : os.tmpdir();
const temp = await mkdtemp(path.join(base, "PiDesk 内核 "));

try {
  let appRoot = process.cwd();
  let exe: string;
  let host = path.join(temp, "host");
  if (packaged) {
    // 在仓库之外运行真实发布 EXE 与归档。不改动发行目录，也不允许解析回开发依赖。
    const source = path.resolve(sourceDir ?? "release/win-unpacked");
    const shell = path.join(temp, "shell");
    await cp(source, shell, {
      recursive: true,
      filter: (file) => !path.basename(file).startsWith("app.asar"),
    });
    exe = path.join(shell, "PiDesk.exe");
    host = path.join(shell, "resources/app");
    appRoot = path.join(temp, "fixture/app.asar");
    await cp(path.join(source, "resources/app.asar"), appRoot);
    await cp(path.join(source, "resources/app.asar.unpacked"), `${appRoot}.unpacked`, {
      recursive: true,
    });
  } else {
    exe = require("electron");
  }
  await mkdir(host, { recursive: true });
  const entry = live ? "liveSmoke" : ecosystem ? "extensionSmoke" : "smoke";
  await writeFile(
    path.join(host, "package.json"),
    JSON.stringify({ name: "pidesk-agent-smoke", main: `${entry}.js` }),
  );
  for (const name of live || ecosystem
    ? [entry]
    : [entry, "standaloneSmoke", "mobileSmoke", "continuitySmoke"]) {
    const source = await readFile(new URL(`./${name}.ts`, import.meta.url), "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    await writeFile(path.join(host, `${name}.js`), compiled.outputText);
  }
  const cwd = path.join(temp, "workspace");
  await mkdir(cwd);
  const flags = ["--enable-logging=stderr", `--user-data-dir=${path.join(temp, "userData")}`];
  if (!packaged) flags.unshift(host);
  const home = path.join(temp, "home");
  await mkdir(home);
  const env: NodeJS.ProcessEnv = {
    SystemRoot: process.env.SystemRoot,
    ComSpec: process.env.ComSpec,
    PATH:
      process.platform === "win32"
        ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32")
        : "/usr/bin:/bin",
    TEMP: temp,
    TMP: temp,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    PI_CODING_AGENT_DIR: path.join(home, ".pi/agent"),
    PIDESK_SMOKE_ROOT: appRoot,
  };
  if (live) {
    const { prepareLiveProfile } = await import("./liveProfile.ts");
    await prepareLiveProfile(env.PI_CODING_AGENT_DIR as string, args[1], path.resolve(args[2]));
  }
  if (ecosystem) {
    if (!native) env.PIDESK_TEST_PACKAGES = path.resolve(args[1]);
    env.PIDESK_TEST_BASH = process.env.PIDESK_TEST_BASH ?? "C:\\Program Files\\Git\\bin\\bash.exe";
    const powershell = path.join(env.PATH as string, "WindowsPowerShell/v1.0");
    env.PATH = [path.dirname(env.PIDESK_TEST_BASH), env.PATH, powershell].join(path.delimiter);
    env.WINDIR = env.SystemRoot;
  }
  const launch = (environment: NodeJS.ProcessEnv) =>
    new Promise<void>((resolve, reject) => {
      // 真实供应商和扩展的任意输出（包括错误）不能直接进入终端或构建日志。
      const child = spawn(exe, flags, {
        cwd,
        env: environment,
        stdio: live ? "ignore" : "inherit",
      });
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0 ? resolve() : reject(new Error(`Electron exited ${code}`)),
      );
    });
  await launch(env).finally(async () => {
    if (live) {
      const milestones = await readFile(path.join(cwd, "steps"), "utf8").catch(() => "");
      console.log("Live test steps:", milestones.replace(/[^a-zA-Z0-9 :\n-]/g, ""));
    }
  });
  // 第二个宿主复用同一临时档案，不能继承第一个宿主的进程登记表或 View 缓存。
  if (ecosystem) await launch({ ...env, PIDESK_TEST_RESTORE: "1" });
  assert.equal(
    await readFile(path.join(cwd, "success"), "utf8"),
    packaged ? "packaged" : "development",
  );
  console.log(`PiDesk SDK Runtime (${packaged ? "win-unpacked" : "development"}): OK`);
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
