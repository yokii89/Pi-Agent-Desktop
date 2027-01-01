/**
 * PiDesk 打包脚本：一条命令产出 Windows 安装包（NSIS）exe。
 *
 * 编排风格与 dev.mjs 一致——用 Node 内置能力自行编排，零新增依赖：
 * 1. 预检：打包图标（build/icon.ico|png）与 node-pty 的 Windows prebuilds 必须在位
 * 2. 用 MSVC x86 构建仅在安装器进程内加载的标题栏 DLL（静态 CRT）
 * 3. 清空构建目录 dist/ 与产物目录 release/，执行 tsc → vite 构建
 * 4. electron-builder --win 打包（NSIS，配置见 electron-builder.yml）。
 *    显式 --publish=never：发布交给 CI 的 gh release 步骤，避免构建机上残留
 *    GH_TOKEN 时 electron-builder 自动创建 draft release 造成双重发布
 * 5. 为全部 exe 生成 SHA-256 校验和（release/SHASUMS256.txt，`shasum -a 256 -c` 可验）
 *
 * 用法：pnpm dist
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";

const require = createRequire(import.meta.url);

const projectRoot = path.resolve(import.meta.dirname, "..");
/** 打包产物目录，与 electron-builder.yml 的 directories.output 对应。 */
const releaseDir = path.join(projectRoot, "release");

// 与 dev.mjs 相同的解析方式：用 process.execPath 跑 js bin，规避 Windows 上 .cmd 需要 shell 的问题。
const binOf = (pkg, rel) => path.join(path.dirname(require.resolve(`${pkg}/package.json`)), rel);
const tscBin = binOf("typescript", "bin/tsc");
const viteBin = binOf("vite", "bin/vite.js");
const electronBuilderBin = binOf("electron-builder", "cli.js");

const log = (message) => console.log(`\u001b[35m[dist]\u001b[0m ${message}`);
const fail = (message) => {
  console.error(`\u001b[35m[dist]\u001b[0m ${message}`);
  process.exit(1);
};

/** 运行一个本地 js bin，非零退出码直接终止打包。 */
function run(bin, args) {
  return new Promise((resolve) => {
    log(`${["node", path.relative(projectRoot, bin), ...args].join(" ")}`);
    const child = spawn(process.execPath, [bin, ...args], {
      cwd: projectRoot,
      stdio: "inherit",
    });
    child.on("exit", (code) => {
      if (code !== 0) fail(`上一步退出码 ${code}，打包中止`);
      resolve();
    });
  });
}

function runPowerShell(script) {
  return new Promise((resolve) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script],
      {
        cwd: projectRoot,
        stdio: "inherit",
      },
    );
    child.on("error", (error) => fail(`无法运行安装器助手构建：${error.message}`));
    child.on("exit", (code) => {
      if (code !== 0) fail(`安装器助手构建失败，退出码 ${code}`);
      resolve();
    });
  });
}

/** 预检：缺任何一项都直接失败并给出修复指引，避免打包到一半才发现资产缺失。 */
function preflight() {
  if (!existsSync(path.join(projectRoot, "build", "icon.ico"))) {
    fail("缺少 build/icon.ico，请先运行 pnpm run gen:app-icon（见 build/README.md）");
  }
  if (!existsSync(path.join(projectRoot, "build", "icon.png"))) {
    fail("缺少 build/icon.png，请先运行 pnpm run gen:app-icon（见 build/README.md）");
  }
  for (const id of ["classic", "blue", "green", "pink", "yellow"]) {
    for (const extension of ["ico", "png"]) {
      if (!existsSync(path.join(projectRoot, "build", "app-icons", `${id}.${extension}`))) {
        fail(
          `缺少 build/app-icons/${id}.${extension}，请先运行 pnpm run gen:app-icon（见 build/README.md）`,
        );
      }
    }
  }
  // node-pty 的 win32 prebuilds 是 N-API（跨 Node/Electron ABI 通用），electron-builder.yml
  // 因此关掉了重建步骤；这里兜底确认它们真的在位，缺失时让 pnpm install 重跑而不是打出一个起不来的包。
  const prebuildsDir = path.join(projectRoot, "node_modules", "node-pty", "prebuilds", "win32-x64");
  if (!existsSync(prebuildsDir)) {
    fail(`缺少 ${path.relative(projectRoot, prebuildsDir)}，请重新运行 pnpm install`);
  }
  const speechRequire = createRequire(require.resolve("sherpa-onnx-node"));
  const speechDir = path.dirname(speechRequire.resolve("sherpa-onnx-win-x64/package.json"));
  for (const file of [
    "sherpa-onnx.node",
    "sherpa-onnx-c-api.dll",
    "onnxruntime.dll",
    "onnxruntime_providers_shared.dll",
  ]) {
    if (!existsSync(path.join(speechDir, file)))
      fail(`缺少本机语音推理库 ${file}，请重新运行 pnpm install`);
  }
  if (!existsSync(path.join(projectRoot, "assets/voice/SOURCES.json"))) {
    fail("缺少语音引擎和模型许可清单，见 scripts/voice/README.md");
  }
}

/** 收集 release/ 下的 exe 产物，写入标准 `shasum -a 256` 格式的校验和文件。 */
function writeChecksums() {
  const exes = readdirSync(releaseDir).filter((name) => name.endsWith(".exe"));
  if (exes.length === 0) fail("release/ 下没有 exe 产物，electron-builder 可能静默失败");

  const lines = exes.map((name) => {
    const hash = createHash("sha256")
      .update(readFileSync(path.join(releaseDir, name)))
      .digest("hex");
    return `${hash}  ${name}`;
  });
  const checksumFile = path.join(releaseDir, "SHASUMS256.txt");
  writeFileSync(checksumFile, `${lines.join("\n")}\n`);
  return { exes, checksumFile };
}

async function main() {
  preflight();

  log("构建 P0 Windows 桌面 helper 与锁定依赖许可");
  await run(path.join(projectRoot, "scripts", "buildComputer.ts"), []);

  // 原生工具链缺失时先报错，保留已有安装包，并避免等应用构建完成后才失败。
  log("构建安装器原生标题栏助手（MSVC x86）");
  await runPowerShell(path.join(projectRoot, "scripts", "build-installer-helper.ps1"));

  // tsc 不会移除已删除源码的旧产物，打包前清空构建目录，避免它们继续进入安装包。
  log("清理构建目录 dist/ 与产物目录 release/");
  rmSync(path.join(projectRoot, "dist"), { recursive: true, force: true });
  rmSync(releaseDir, { recursive: true, force: true });

  log("编译主进程 / 预加载（tsc）");
  await run(tscBin, ["-p", "packages/view-sdk/tsconfig.build.json"]);
  await run(tscBin, ["-p", "tsconfig.main.json"]);

  log("构建渲染层（vite build）");
  await run(viteBin, ["build"]);

  log("electron-builder 打包（NSIS 安装包）…");
  await run(electronBuilderBin, ["--win", "--publish=never"]);

  const { exes, checksumFile } = writeChecksums();
  log("打包完成，产物：");
  for (const name of exes) {
    const sizeMb = (statSync(path.join(releaseDir, name)).size / 1024 / 1024).toFixed(1);
    console.log(`  release/${name}  (${sizeMb} MB)`);
  }
  // electron-updater 必需元数据（docs/design/35）：CI 发 Release 时需一并上传
  const updateMeta = readdirSync(releaseDir).filter(
    (name) => name === "latest.yml" || name.endsWith(".blockmap"),
  );
  for (const name of updateMeta) {
    console.log(`  release/${name}`);
  }
  if (!updateMeta.includes("latest.yml")) {
    fail(
      "缺少 release/latest.yml，electron-updater 无法发现该版本（检查 electron-builder publish 配置）",
    );
  }
  console.log(`  ${path.relative(projectRoot, checksumFile)}`);
}

main().catch((error) => fail(String(error)));
