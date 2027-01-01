import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import ts from "typescript";

const args = process.argv.slice(2);
assert.ok(
  args.length === 1 && ["--automatic", "--interactive"].includes(args[0]),
  "Expected --automatic or --interactive (physical input and one user-started lock)",
);
const root = process.cwd();
const require = createRequire(import.meta.url);
const parent = path.join(root, "artifacts/computer-matrix");
await mkdir(parent, { recursive: true });
const report = await mkdtemp(
  path.join(parent, args[0] === "--interactive" ? "interactive-" : "automatic-"),
);
const temp = await mkdtemp(path.join(os.tmpdir(), "PiDesk hardware matrix "));
console.log(`Hardware matrix report: ${report}`);
try {
  const source = await readFile(new URL("./matrixSmoke.ts", import.meta.url), "utf8");
  await writeFile(
    path.join(temp, "matrixSmoke.js"),
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
  );
  await writeFile(
    path.join(temp, "package.json"),
    JSON.stringify({ name: "pidesk-hardware-matrix", main: "matrixSmoke.js" }),
  );
  const code = await new Promise<number>((resolve, reject) => {
    const child = spawn(
      require("electron") as string,
      [temp, `--user-data-dir=${path.join(temp, "userData")}`],
      {
        cwd: root,
        windowsHide: true,
        stdio: "inherit",
        env: {
          SystemRoot: process.env.SystemRoot,
          WINDIR: process.env.SystemRoot,
          PATH: path.join(process.env.SystemRoot ?? "C:/Windows", "System32"),
          TEMP: temp,
          TMP: temp,
          HOME: temp,
          USERPROFILE: temp,
          APPDATA: temp,
          LOCALAPPDATA: temp,
          PIDESK_MATRIX_ROOT: root,
          PIDESK_MATRIX_REPORT: report,
          PIDESK_MATRIX_TEMP: temp,
          PIDESK_MATRIX_INTERACTIVE: args[0] === "--interactive" ? "1" : undefined,
          ELECTRON_RUN_AS_NODE: undefined,
        },
      },
    );
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error("Hardware matrix timed out"));
    }, 840_000);
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      resolve(code ?? 1);
    });
  });
  const result = JSON.parse(await readFile(path.join(report, "result.json"), "utf8")) as {
    cases: { status: string }[];
  };
  console.log(
    "Hardware matrix: " +
      result.cases.filter((c) => c.status === "passed").length +
      " passed, " +
      result.cases.filter((c) => c.status === "failed").length +
      " failed, " +
      result.cases.filter((c) => c.status === "pending" || c.status === "unavailable").length +
      " pending/unavailable",
  );
  assert.equal(code, 0, "See the retained matrix report for failed conditions");
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
