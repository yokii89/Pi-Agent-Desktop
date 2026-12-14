import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { looksLikeMcpCommandLine, mcpArgsFromLines } from "../../shared/mcpCommand";
import { getUserMcpConfigPath, listUserMcpConfig, saveServerEntry } from "./mcpConfig";

describe("Windows MCP command", () => {
  it.each([
    "npx",
    "C:\\Program Files\\my app.exe",
    "D:/My tools/service",
    "D:/Tools.exe backup/My app.exe",
    "C:\\Local Apps\\node runtime\\server.cmd",
    "\\\\server\\my apps\\srv.cmd",
    '"C:\\My tools\\node.exe"',
    "my app.exe",
  ])("不拆分路径 %s", (command) => {
    expect(looksLikeMcpCommandLine(command)).toBe(false);
  });

  it.each([
    "npx -y example-server",
    "uvx mcp-server",
    "node server.js",
    '"C:\\My Tools\\node.exe" server.js',
    "C:\\My tools\\node.exe --stdio",
    "launcher --serve",
    "C:\\Program Files\\tools\\npx -y example-server",
    "./node server.js",
    "D:/My tools/launcher --serve",
  ])("提示疑似粘贴整条命令 %s", (command) => {
    expect(looksLikeMcpCommandLine(command)).toBe(true);
  });

  it("按行保持空格参数，未编辑时保留原始边界", () => {
    expect(mcpArgsFromLines("-y\r\nC:\\Some Folder\\server.js\n  spaced  \n")).toEqual([
      "-y",
      "C:\\Some Folder\\server.js",
      "  spaced  ",
    ]);
    const original = ["line\nbreak", "", "two words"];
    expect(mcpArgsFromLines(original.join("\n"), original)).toEqual(original);
  });

  it("以只读无效条目隔离手写的非字符串命令或非数组参数，不改盘也不影响其他服务", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-mcp-"));
    vi.stubEnv("PI_CODING_AGENT_DIR", dir);
    try {
      const file = getUserMcpConfigPath();
      const raw = JSON.stringify({
        mcpServers: {
          old: { command: "npx", args: "-y example-server" },
          bad: { command: 42 },
          mixed: { command: "tool", args: [null, 1] },
          ok: { command: "node", args: ["my script.js"] },
        },
      });
      fs.writeFileSync(file, raw);
      const { entries } = listUserMcpConfig();
      expect(entries.slice(0, 3)).toMatchObject([
        { name: "old", invalid: true, config: {} },
        { name: "bad", invalid: true, config: {} },
        { name: "mixed", invalid: true, config: {} },
      ]);
      expect(entries[3].config.args).toEqual(["my script.js"]);
      expect(fs.readFileSync(file, "utf8")).toBe(raw);
    } finally {
      vi.unstubAllEnvs();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("手改旧配置只在用户修改后改变，重命名和重新读取保留其他字段与条目", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-mcp-"));
    vi.stubEnv("PI_CODING_AGENT_DIR", dir);
    try {
      const file = getUserMcpConfigPath();
      const legacy = { command: "npx -y example-server", protocol: "auto" };
      const raw = JSON.stringify({ $schema: "schema", mcpServers: { old: legacy, other: legacy } });
      fs.writeFileSync(file, raw);
      const [old] = listUserMcpConfig().entries;
      expect(old.config).toEqual(legacy);
      expect(fs.readFileSync(file, "utf8")).toBe(raw);
      saveServerEntry({ previousName: old.name, name: "renamed", config: old.config });
      expect(
        listUserMcpConfig().entries.find(({ name }) => name === "renamed")?.config.command,
      ).toBe(legacy.command);
      const config = {
        command: "C:\\Program Files\\node.exe",
        args: ["my server.js", "--label", "hello world"],
      };
      saveServerEntry({ previousName: "renamed", name: "renamed", config });
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      expect(saved).toEqual({
        $schema: "schema",
        mcpServers: { other: legacy, renamed: { ...config, protocol: "auto", type: "stdio" } },
      });
    } finally {
      vi.unstubAllEnvs();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
