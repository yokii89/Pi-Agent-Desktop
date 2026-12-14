import { execFile } from "node:child_process";
import fs from "node:fs";
import { win32 } from "node:path";
import { promisify } from "node:util";
import { t } from "../../shared/i18n";
import type { PiShellCandidate, PiShellKind, PiShellProbe, PiShellSource } from "../../shared/ipc";
import { isVersionAtLeast, parsePiVersion } from "../mcp/piVersion";
import { getPiInfo } from "./piInfo";
import { readPiSettingsLenient, readPiSettingsStrict, writePiSettings } from "./piSettings";

const exec = promisify(execFile);
const PATH_CANDIDATE_LIMIT = 8;

/** 探测失败只影响当前候选。Git 2.47 之前可能返回 /bin/sh 或非零退出码。 */
async function run(file: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await exec(file, args, {
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 64 * 1024,
    });
    return stdout.trim();
  } catch {
    return "";
  }
}

function accessible(file: string): boolean {
  try {
    // 与 pi 一样使用 access，existsSync 会误判可运行的 Windows 应用别名。
    fs.accessSync(file, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

interface ShellEnvironment {
  env: NodeJS.ProcessEnv;
  run: typeof run;
  accessible: typeof accessible;
}

const system: ShellEnvironment = { env: process.env, run, accessible };

function detectKind(file: string, env: NodeJS.ProcessEnv): PiShellKind {
  const lower = win32.normalize(file).toLowerCase();
  const root = env.SystemRoot ?? env.SYSTEMROOT;
  if (
    lower.includes("\\windowsapps\\") ||
    (root
      ? ["System32", "Sysnative"].some(
          (dir) => lower === win32.join(root, dir, "bash.exe").toLowerCase(),
        )
      : /^[a-z]:\\windows\\(?:system32|sysnative)\\bash\.exe$/.test(lower))
  )
    return "wsl";
  if (lower.includes("\\git\\")) return "git-bash";
  if (lower.includes("cygwin")) return "cygwin";
  if (lower.includes("msys")) return "msys2";
  return "unknown";
}

function gitDefaults({ env, accessible }: ShellEnvironment): string[] {
  const folders = [
    env.ProgramFiles ?? env.PROGRAMFILES,
    env["ProgramFiles(x86)"] ?? env["PROGRAMFILES(X86)"],
  ];
  return folders.flatMap((dir) => {
    if (!dir) return [];
    const file = win32.join(dir, "Git", "bin", "bash.exe");
    return accessible(file) ? [file] : [];
  });
}

async function locate(
  executable: "git.exe" | "bash.exe",
  host: ShellEnvironment,
): Promise<string[]> {
  const output = await host.run("where.exe", [executable]);
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, PATH_CANDIDATE_LIMIT);
}

async function gitBashOnPath(host: ShellEnvironment): Promise<string | null> {
  const [git] = await locate("git.exe", host);
  if (!git || !host.accessible(git)) return null;
  const output = await host.run(git, ["var", "GIT_SHELL_PATH"]);
  if (!win32.isAbsolute(output) || /[\r\n]/.test(output)) return null;
  const shell = win32.normalize(output);
  const suffix = "\\usr\\bin\\sh.exe";
  if (!shell.toLowerCase().endsWith(suffix)) return null;
  // 只有安装根目录下的启动器会初始化 MSYSTEM 和 PATH。
  const launcher = win32.join(win32.dirname(shell), "..", "..", "bin", "bash.exe");
  return host.accessible(launcher) ? launcher : null;
}

/** 候选供人工选择。显式路径失效时 pi 会直接报错，不能把后续候选当成解析结果。 */
export async function probePiShell(
  version: string | null,
  shellPath: string | null,
  host: ShellEnvironment = system,
): Promise<PiShellProbe> {
  const candidates: PiShellCandidate[] = [];
  const seen = new Set<string>();
  const add = (file: string, source: PiShellSource, firstOnPath = false): void => {
    const key = win32.normalize(file).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const kind = source === "git-on-path" ? "git-bash" : detectKind(file, host.env);
    candidates.push({ path: file, source, kind, version: null, firstOnPath });
  };
  if (shellPath && host.accessible(shellPath)) add(shellPath, "settings");
  const defaults = gitDefaults(host);
  for (const file of defaults) add(file, "git-bash-default");
  const parsed = version && parsePiVersion(version);
  if (
    defaults.length === 0 &&
    parsed &&
    isVersionAtLeast(parsed, { major: 1, minor: 6, patch: 1 })
  ) {
    const gitBash = await gitBashOnPath(host);
    if (gitBash) add(gitBash, "git-on-path");
  }
  const lines = await locate("bash.exe", host);
  lines.forEach((file, index) => {
    if (host.accessible(file)) add(file, "path", index === 0);
  });
  await Promise.all(
    candidates.map(async (candidate) => {
      // 不为填充下拉提示启动 WSL。
      if (candidate.kind === "wsl") return;
      const out = await host.run(candidate.path, ["--version"]);
      candidate.version = out.split(/\r?\n/)[0] || null;
    }),
  );

  const first = candidates[0];
  const warnings: PiShellProbe["warnings"] = [];
  let resolved = first && (first.source !== "path" || first.firstOnPath) ? first : null;
  if (shellPath && first?.source !== "settings") {
    resolved = null;
    warnings.push("missing-setting");
  } else if (resolved?.kind === "wsl") {
    warnings.push("wsl");
  } else if (resolved && !/bash/i.test(resolved.version ?? "")) {
    warnings.push("unverified");
  }
  return { shellPath, candidates, resolved, warnings };
}

let cached: { key: string; at: number; result: Promise<PiShellProbe> } | null = null;

/** 复用 pi 自身的异步版本探测缓存。换版本、手改 shellPath 或选项失效时重新推算。 */
export async function getCachedPiShellProbe(piPath: string | null): Promise<PiShellProbe> {
  const { version, executablePath } = await getPiInfo(piPath);
  const raw = readPiSettingsLenient().shellPath;
  const shellPath = typeof raw === "string" && raw.length ? raw : null;
  const key = JSON.stringify([
    executablePath,
    version,
    shellPath,
    shellPath && accessible(shellPath),
  ]);
  if (cached?.key === key && Date.now() - cached.at < 30_000) return cached.result;
  const result = probePiShell(version, shellPath);
  cached = { key, at: Date.now(), result };
  return result;
}

/** 校验候选路径后读改写，仅设置或清除 pi 的 shellPath。 */
export async function setPiShellPath(
  value: string | null,
  piPath: string | null,
): Promise<PiShellProbe> {
  if (value !== null) {
    value = value.trim();
    if (!value || !accessible(value)) throw new Error(t("settings.config.shell.fileMissing"));
    if (!/bash/i.test(await run(value, ["--version"]))) {
      throw new Error(t("settings.config.shell.invalidBash"));
    }
  }
  const next = readPiSettingsStrict();
  if (value === null) delete next.shellPath;
  else next.shellPath = value;
  writePiSettings(next);
  cached = null;
  return getCachedPiShellProbe(piPath);
}

/** PiDesk 独立终端选 Git Bash 时不读取 pi 的 shellPath，也不启动 WSL 代替 Git Bash。 */
export async function resolveBashForTerminal(
  host: ShellEnvironment = system,
): Promise<string | null> {
  const git = gitDefaults(host)[0] ?? (await gitBashOnPath(host));
  if (git) return git;
  const paths = await locate("bash.exe", host);
  return (
    paths.find((file) => detectKind(file, host.env) === "git-bash" && host.accessible(file)) ?? null
  );
}
