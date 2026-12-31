import { describe, expect, it } from "vitest";
import { PiDiagnostics } from "./piDiagnostics";

const brokenConfig = [
  "\x1b[33mWarning: models.json error: Invalid models.json schema:",
  "  - providers.示例.models.0.contextWindow: Expected number",
  "",
  "File: C:\\Test Directory\\models.json\x1b[39m",
  "",
].join("\r\n");
const noModels = [
  "Warning: No models available. Use /login to log into a provider via OAuth or API key. See:",
  "  C:\\Test Directory\\providers.md",
  "  C:\\Test Directory\\models.md",
  "",
].join("\n");

function collect() {
  const notices: string[] = [];
  const errors: string[] = [];
  const diagnostics = new PiDiagnostics(
    (value) => notices.push(value),
    (value) => errors.push(value),
  );
  return { diagnostics, notices, errors };
}

describe("pi 诊断分级", () => {
  it("打包态 asar 的已知弃用警告不是会话错误，后续错误仍需送达", () => {
    const { diagnostics, errors } = collect();
    diagnostics.write(
      Buffer.from("(node:42) [DEP0180] DeprecationWarning: fs.Stats constructor is deprecated.\n"),
    );
    diagnostics.write(
      Buffer.from(
        "(Use `PiDesk --trace-deprecation ...` to show where the warning was created)\nError: real failure",
      ),
    );
    diagnostics.end();
    expect(errors).toEqual(["Error: real failure"]);
  });

  it("UTF-8 与 CRLF 分块、多行校验与文档路径合并，保留真正错误和无换行的尾部诊断", async () => {
    const { diagnostics, notices, errors } = collect();
    const dump = `${brokenConfig}Provider "a": invalid\nAvailability refresh: offline\n${noModels}  Error: denied\nunknown output`;
    const bytes = Buffer.from(dump);
    for (const byte of bytes) diagnostics.write(Buffer.from([byte]));
    diagnostics.end();
    diagnostics.end();
    expect(errors).toEqual(["Error: denied", "unknown output"]);
    expect(notices).toHaveLength(2);
    expect(notices[0]).toContain(
      "示例.models.0.contextWindow: Expected number\nFile: C:\\Test Directory\\models.json",
    );
    expect(notices[1]).toContain("providers.md\nC:\\Test Directory\\models.md");
    await expect(diagnostics.checkModelList({ models: [] })).rejects.toThrow(/contextWindow/);
  });

  it.each([
    "models.json error: Failed to parse models.json",
    "Invalid settings file C:\\Test Directory\\settings.json",
  ])("合并 %s 中未缩进的 V8 多行 JSON 摘录，隐藏原文，保留下一条错误", async (prefix) => {
    const { diagnostics, notices, errors } = collect();
    const warning = [
      `Warning: ${prefix}: Unexpected token '!', ..."secret":`,
      ' !"sensitive"',
      '}" is not valid JSON',
      "",
      ...(prefix.startsWith("models") ? ["File: C:\\Test Directory\\models.json"] : []),
      "  TypeError [ERR_INVALID_ARG_TYPE]: bad input",
      "unrelated stderr",
      "",
    ].join("\n");
    diagnostics.write(Buffer.from(warning));
    diagnostics.end();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("Unexpected token");
    expect(notices[0]).not.toMatch(/secret|sensitive/);
    expect(errors).toEqual(["TypeError [ERR_INVALID_ARG_TYPE]: bad input", "unrelated stderr"]);
    await expect(diagnostics.checkModelList({ models: [] })).rejects.toThrow(/Unexpected token/);
  });

  it("空列表只使用当前可选模型范围的诊断，忽略无效目录项", async () => {
    const { diagnostics } = collect();
    diagnostics.write(Buffer.from(brokenConfig));
    diagnostics.end();
    const data = { models: [{ provider: "other", id: "available" }, { provider: "active" }] };
    await expect(diagnostics.checkModelList(data, "active")).rejects.toThrow(/contextWindow/);
    await expect(diagnostics.checkModelList(data, "other")).resolves.toBe(data);
  });

  it("重载时刷新提示但不重复通知，实例间隔离，模型回退成功时仍返回模型", async () => {
    const first = collect();
    const second = collect();
    for (const item of [first, first, second]) {
      item.diagnostics.beginReload();
      item.diagnostics.write(Buffer.from(noModels));
      item.diagnostics.end();
    }
    expect(first.notices).toHaveLength(1);
    expect(second.notices).toEqual(first.notices);
    const warningWithoutIndent = noModels.replace(/^ {2}/gm, "");
    const unindented = collect();
    unindented.diagnostics.write(Buffer.from(warningWithoutIndent));
    unindented.diagnostics.end();
    expect(unindented.errors).toEqual([]);
    expect(unindented.notices).toHaveLength(1);
    await expect(unindented.diagnostics.checkModelList({ models: [] })).rejects.toThrow(/\/login/);

    await expect(first.diagnostics.checkModelList({ models: [] })).rejects.toThrow(/\/login/);
    // 同一进程的 pi 1.10 不会为新会话重发相同的 stderr。
    first.diagnostics.beginReload();
    await expect(first.diagnostics.checkModelList({ models: [] })).rejects.toThrow(/\/login/);
    first.diagnostics.write(Buffer.from(brokenConfig));
    await expect(first.diagnostics.checkModelList({ models: [] })).rejects.toThrow(/contextWindow/);
    first.diagnostics.beginReload();
    first.diagnostics.write(Buffer.from("Warning: Could not restore model a/b. Using c/d\n"));
    const data = { models: [{ provider: "c", id: "d" }] };
    await expect(first.diagnostics.checkModelList(data)).resolves.toBe(data);
    first.diagnostics.end();
    expect(first.notices[2]).toContain("Using c/d");
    await expect(first.diagnostics.checkModelList({ models: [] })).resolves.toEqual({ models: [] });
    expect(first.errors).toEqual([]);
  });

  it("扩展名、事件、摘要有界，丢弃路径、堆栈和附加字段", () => {
    const { diagnostics, notices, errors } = collect();
    for (const path of [
      "C:\\private folder\\data",
      "/home/private/f",
      "file:///private/f",
      "\\\\private\\share",
    ]) {
      diagnostics.extensionError({
        extensionPath: "C:\\private\\demo.ts",
        event: "session_start",
        error: `failed to read ${path}\n    at stack`,
        detail: "debug",
      });
    }
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/demo\.ts.*session_start.*failed to read/);
    diagnostics.extensionError({ error: "x".repeat(10000), event: "/private/event" });
    diagnostics.extensionError({ error: { stack: "debug" } });
    expect(notices).toHaveLength(2);
    expect(notices[1].length).toBeLessThan(300);
    expect(notices.join("")).not.toMatch(/private|stack|debug/);
    expect(errors).toEqual([]);
  });
});
