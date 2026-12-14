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
