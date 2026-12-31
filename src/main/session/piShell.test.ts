import { win32 } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { probePiShell, resolveBashForTerminal } from "./piShell";

const git = "D:\\Bin Folder\\git.exe";
const launcher = "E:\\Custom Tools\\bin\\bash.exe";
const wsl = "C:\\Windows\\System32\\bash.exe";
const default64 = "D:\\Program Files\\Git\\bin\\bash.exe";
const default32 = "D:\\Program Files (x86)\\Git\\bin\\bash.exe";

function environment({
  shell = "E:/Custom Tools/USR/bin/sh.exe",
  paths = [wsl],
  files = [git, launcher, ...paths],
  version = "GNU bash, version 5.2",
}: {
  shell?: string;
  paths?: string[];
  files?: string[];
  version?: string;
} = {}) {
  return {
    env: { PROGRAMFILES: "D:\\Program Files", "PROGRAMFILES(X86)": "D:\\Program Files (x86)" },
    run: vi.fn(async (file: string, args: string[]) => {
      if (file === "where.exe") return args[0] === "git.exe" ? git : paths.join("\r\n");
      if (file === git) return shell;
      return version;
    }),
    accessible: (file: string) =>
      files.some((p) => win32.normalize(file).toLowerCase() === p.toLowerCase()),
  };
}

describe("pi Windows Shell", () => {
  it("优先用非默认安装的启动器，避免误报 WSL", async () => {
    const host = environment({ paths: [wsl, launcher.toUpperCase().replaceAll("\\", "/")] });
    const result = await probePiShell(null, host);
    expect(result.resolved).toMatchObject({
      path: launcher,
      kind: "git-bash",
      source: "git-on-path",
    });
    expect(host.run).toHaveBeenCalledWith(git, ["var", "GIT_SHELL_PATH"]);
    expect(result.warnings).toEqual([]);
    expect(result.candidates).toHaveLength(2);
    expect(host.run).not.toHaveBeenCalledWith(wsl, ["--version"]);
  });

  it("使用两处 Program Files，显式配置优先", async () => {
    const host = environment({ files: [default64, default32, launcher, wsl, git] });
    expect((await probePiShell(launcher, host)).resolved?.source).toBe("settings");
    expect((await probePiShell(null, host)).resolved?.path).toBe(default64);
    expect(host.run).not.toHaveBeenCalledWith("where.exe", ["git.exe"]);
    const x86 = environment({ files: [default32, wsl] });
    expect((await probePiShell(null, x86)).resolved?.path).toBe(default32);
  });

  it("显式无效路径不回退，仍可选其他候选", async () => {
    const result = await probePiShell("D:\\gone.exe", environment());
    expect(result.resolved).toBeNull();
    expect(result.warnings).toEqual(["missing-setting"]);
    expect(result.candidates[0]?.path).toBe(launcher);
    const bad = await probePiShell(launcher, environment({ version: "" }));
    expect(bad.resolved?.path).toBe(launcher);
    expect(bad.warnings).toEqual(["unverified"]);
  });

  it.each(["", "/bin/sh", "E:/Custom Tools/bin/sh.exe", "E:/missing/usr/bin/sh.exe"])(
    "Git 输出 %s 无法定位时回退",
    async (shell) => {
      const result = await probePiShell(null, environment({ shell }));
      expect(result.resolved?.path).toBe(wsl);
      expect(result.warnings).toEqual(["wsl"]);
    },
  );

  it("PATH 首项不可访问或找不到 bash 时不预判第二项", async () => {
    const host = environment({ paths: ["E:/gone/bash.exe", wsl], files: [wsl] });
    expect((await probePiShell(null, host)).resolved).toBeNull();
    expect((await probePiShell(null, environment({ paths: [], files: [] }))).resolved).toBeNull();
  });

  it("独立终端只查找 Git Bash，不采用 pi 版本和 WSL", async () => {
    expect(await resolveBashForTerminal(environment())).toBe(launcher);
    expect(await resolveBashForTerminal(environment({ shell: "/bin/sh" }))).toBeNull();
  });
});
