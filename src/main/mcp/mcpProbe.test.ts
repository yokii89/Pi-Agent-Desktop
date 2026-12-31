import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../shared/i18n";
import { runAgentTask } from "../agent/agentTask";
import { normalizeReport, probeMcpServers } from "./mcpProbe";

vi.mock("../agent/agentTask", () => ({ runAgentTask: vi.fn() }));

describe("probeMcpServers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("只合并相同目录的在途任务，并过滤 SDK 报告", async () => {
    const task = vi.mocked(runAgentTask);
    task.mockResolvedValueOnce({
      servers: [{ name: "demo", tools: ["read", null] }, {}],
      errors: ["warning", 1],
      ignoredProject: true,
    });
    task.mockResolvedValueOnce({ servers: [] });
    const first = probeMcpServers(".");
    const other = probeMcpServers("..");
    expect(probeMcpServers(process.cwd())).toBe(first);
    expect(other).not.toBe(first);
    expect(task).toHaveBeenCalledTimes(2);
    expect(task).toHaveBeenCalledWith(process.cwd(), { op: "probeMcp" }, 60_000);
    await expect(first).resolves.toMatchObject({
      servers: [{ name: "demo", tools: ["read"] }],
      errors: ["warning"],
      note: t("mcp.page.untrustedProject"),
    });
    await expect(other).resolves.toMatchObject({ servers: [] });
  });

  it("探测失败后同目录可重新发起任务", async () => {
    vi.mocked(runAgentTask).mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce({});
    await expect(probeMcpServers(".")).rejects.toThrow("timeout");
    await expect(probeMcpServers(".")).resolves.toMatchObject({ servers: [], errors: [] });
  });
});

describe("normalizeReport", () => {
  it("非对象或缺 name 返回 null", () => {
    expect(normalizeReport(null)).toBeNull();
    expect(normalizeReport("nope")).toBeNull();
    expect(normalizeReport({})).toBeNull();
    expect(normalizeReport({ name: 42 })).toBeNull();
  });

  it("已知状态原样保留", () => {
    for (const state of [
      "connected",
      "connecting",
      "disconnected",
      "needs-auth",
      "failed",
      "closed",
      "disabled",
    ]) {
      expect(normalizeReport({ name: "fs", state })?.state).toBe(state);
    }
  });

  it("未知状态兜底为 unknown（UI 不暴露原样键名）", () => {
    expect(normalizeReport({ name: "fs", state: "quantum-entangled" })?.state).toBe("unknown");
    expect(normalizeReport({ name: "fs" })?.state).toBe("unknown");
    expect(normalizeReport({ name: "fs", state: 42 })?.state).toBe("unknown");
  });

  it("缺省字段落到安全默认值", () => {
    const report = normalizeReport({ name: "fs" });
    expect(report).toMatchObject({
      name: "fs",
      scope: "global",
      enabled: true,
      exposure: "codemode",
      transport: "",
      tools: [],
    });
    expect(report?.toolExposure).toBeUndefined();
    expect(report?.error).toBeUndefined();
  });
});
