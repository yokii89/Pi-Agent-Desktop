import { beforeEach, describe, expect, it, vi } from "vitest";
import type { McpProbeResult, McpServerReport } from "../../shared/ipc";
import { mcpService } from "../services/mcpService";
import { mcpStore } from "./mcpStore";

vi.mock("../services/mcpService", () => ({
  mcpService: { probe: vi.fn(), reloadSessions: vi.fn() },
}));

function report(name: string): McpServerReport {
  return {
    name,
    scope: "global",
    source: "mcp.json",
    enabled: true,
    exposure: "codemode",
    transport: "npx -y example-server",
    state: "failed",
    error: "MCP connection closed",
    tools: [],
  };
}

const result: McpProbeResult = {
  probedAt: 1,
  servers: [report("old"), report("other")],
  errors: [],
};
const initial = mcpStore.get();

beforeEach(() => {
  mcpStore.set(initial);
  vi.resetAllMocks();
});

describe("MCP 探测与配置版本", () => {
  it("重命名只移除相关报告，保存和重载不发起探测", async () => {
    mcpStore.set({ probe: result, probeError: "previous failure" });
    mcpStore.configChanged("renamed", "old");
    expect(mcpStore.get()).toMatchObject({
      dirty: true,
      probeError: null,
      probe: { servers: [report("other")] },
    });
    vi.mocked(mcpService.reloadSessions).mockResolvedValue({ reloaded: ["s"], failures: [] });
    await mcpStore.reloadSessions();
    expect(mcpStore.get().dirty).toBe(false);
    expect(mcpService.probe).not.toHaveBeenCalled();
  });

  it.each([true, false])("探测期间保存，不接受旧结果或旧错误（成功 %s）", async (success) => {
    const probe = vi.mocked(mcpService.probe);
    if (success) probe.mockResolvedValueOnce(result);
    else probe.mockRejectedValueOnce(new Error("old failure"));
    const pending = mcpStore.runProbe("C:/project");
    mcpStore.configChanged("old");
    await expect(mcpStore.runProbe("C:/project")).resolves.toBe(false);
    await expect(pending).resolves.toBe(false);
    expect(mcpStore.get()).toMatchObject({ probing: false, probe: null, probeError: null });
    expect(probe).toHaveBeenCalledOnce();
    probe.mockResolvedValueOnce(result);
    await expect(mcpStore.runProbe("C:/project")).resolves.toBe(true);
    expect(mcpStore.get().probe).toEqual(result);
  });

  it("切换项目探测失败时不沿用前一个项目的服务", async () => {
    mcpStore.set({ probe: result, probeCwd: "C:/a" });
    vi.mocked(mcpService.probe).mockRejectedValueOnce(new Error("failed in b"));
    await mcpStore.runProbe("C:/b");
    expect(mcpStore.get()).toMatchObject({
      probe: null,
      probeCwd: "C:/b",
      probeError: "failed in b",
    });
  });

  it("会话取消重载或重载期间再次保存时，保留待重载提醒", async () => {
    mcpStore.configChanged("old");
    vi.mocked(mcpService.reloadSessions)
      .mockResolvedValueOnce({ reloaded: [], failures: [{ sessionId: "s", error: "cancelled" }] })
      .mockResolvedValueOnce({ reloaded: ["s"], failures: [] });
    await mcpStore.reloadSessions();
    expect(mcpStore.get().dirty).toBe(true);
    const pending = mcpStore.reloadSessions();
    mcpStore.configChanged("other");
    await pending;
    expect(mcpStore.get().dirty).toBe(true);
    expect(mcpService.probe).not.toHaveBeenCalled();
  });
});
