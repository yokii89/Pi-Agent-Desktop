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
  it.each(["1.5.2", "1.6.0", "unknown", null])("%s 保留旧顺序，不查询 Git", async (version) => {
    const host = environment();
    const result = await probePiShell(version, null, host);
    expect(result.resolved?.path).toBe(wsl);
    expect(result.warnings).toEqual(["wsl"]);
    expect(host.run.mock.calls).toEqual([["where.exe", ["bash.exe"]]]);
  });

  it.each(["1.6.1", "pi v1.10.0", "2.0.0"])(
    "%s 优先用非默认安装的启动器，避免误报 WSL",
    async (version) => {
      const host = environment({ paths: [wsl, launcher.toUpperCase().replaceAll("\\", "/")] });
      const result = await probePiShell(version, null, host);
      expect(result.resolved).toMatchObject({
        path: launcher,
        kind: "git-bash",
        source: "git-on-path",
      });
      expect(host.run).toHaveBeenCalledWith(git, ["var", "GIT_SHELL_PATH"]);
      expect(result.warnings).toEqual([]);
      expect(result.candidates).toHaveLength(2);
      expect(host.run).not.toHaveBeenCalledWith(wsl, ["--version"]);
    },
  );

  it.each(["1.5.2", "1.10.0"])("%s 使用两处 Program Files，显式配置优先", async (version) => {
    const host = environment({ files: [default64, default32, launcher, wsl, git] });
    expect((await probePiShell(version, launcher, host)).resolved?.source).toBe("settings");
    expect((await probePiShell(version, null, host)).resolved?.path).toBe(default64);
    expect(host.run).not.toHaveBeenCalledWith("where.exe", ["git.exe"]);
    const x86 = environment({ files: [default32, wsl] });
    expect((await probePiShell(version, null, x86)).resolved?.path).toBe(default32);
  });

  it("显式无效路径不回退，仍可选其他候选", async () => {
    const result = await probePiShell("1.10.0", "D:\\gone.exe", environment());
    expect(result.resolved).toBeNull();
    expect(result.warnings).toEqual(["missing-setting"]);
    expect(result.candidates[0]?.path).toBe(launcher);
    const bad = await probePiShell("1.10.0", launcher, environment({ version: "" }));
    expect(bad.resolved?.path).toBe(launcher);
    expect(bad.warnings).toEqual(["unverified"]);
  });

  it.each(["", "/bin/sh", "E:/Custom Tools/bin/sh.exe", "E:/missing/usr/bin/sh.exe"])(
    "Git 输出 %s 无法定位时回退",
    async (shell) => {
      expect((await probePiShell("1.10.0", null, environment({ shell }))).resolved?.path).toBe(wsl);
    },
  );

  it("PATH 首项不可访问或找不到 bash 时不预判第二项", async () => {
    const host = environment({ paths: ["E:/gone/bash.exe", wsl], files: [wsl] });
    expect((await probePiShell("1.10.0", null, host)).resolved).toBeNull();
    expect((await probePiShell(null, null, environment({ paths: [] }))).resolved).toBeNull();
  });

  it("独立终端只查找 Git Bash，不采用 pi 版本和 WSL", async () => {
    expect(await resolveBashForTerminal(environment())).toBe(launcher);
    expect(await resolveBashForTerminal(environment({ shell: "/bin/sh" }))).toBeNull();
  });
});
