import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSdkProcessFixture } from "../../test/sdkProcessFixture";
import { fetchAvailableModelsOnce } from "./piModelList";

const fork = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({ utilityProcess: { fork } }));
vi.mock("../settings/settings", () => ({
  getSettings: () => ({ nativeFeatures: { newapi: false } }),
}));

beforeEach(() => {
  fork.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("fetchAvailableModelsOnce", () => {
  it("模型短连使用指定的隔离环境，只接收本次结果并等到退出才释放目录", async () => {
    vi.useFakeTimers();
    const { child, emit, exit } = createSdkProcessFixture({ exitOnStop: false });
    fork.mockReturnValueOnce(child);
    const released = vi.fn();
    const pending = fetchAvailableModelsOnce(5000, "test", {
      cwd: "project",
      env: { PI_CODING_AGENT_DIR: "probe-agent" },
    }).finally(released);
    const options = fork.mock.calls[0][2];
    expect(options.cwd).toBe("project");
    expect(options.env.PI_CODING_AGENT_DIR).toBe("probe-agent");
    expect(JSON.parse(options.env.PIDESK_NATIVE_FEATURES).newapi).toBe(false);
    expect(child.postMessage.mock.calls).toStrictEqual([
      [{ kind: "open", target: { kind: "models" } }],
      [{ kind: "request", id: 1, command: { op: "models" } }],
    ]);
    emit({ kind: "result", id: 2, ok: false, error: "unrelated" });
    const data = { models: [{ provider: "test", id: "model" }] };
    emit({ kind: "result", id: 1, ok: true, data });
    await vi.advanceTimersByTimeAsync(0);
    expect(child.postMessage).toHaveBeenLastCalledWith({ kind: "stop" });
    expect(released).not.toHaveBeenCalled();
    exit(0);
    await expect(pending).resolves.toEqual(data);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("回包前退出保留退出码和未换行的真实错误，忽略先到的警告", async () => {
    const { child, stderr, exit } = createSdkProcessFixture({ exitOnStop: false });
    fork.mockReturnValueOnce(child);
    const pending = fetchAvailableModelsOnce();
    stderr("Warning: No models available.\n");
    stderr("Error: startup configuration failure");
    exit(23);
    await expect(pending).rejects.toThrow(/23.*Error: startup configuration failure/);
  });

  it("空模型列表等待迟到的 stderr，正常退出不丢弃诊断", async () => {
    const { child, emit, stderr, exit } = createSdkProcessFixture({ exitOnStop: false });
    fork.mockReturnValueOnce(child);
    const pending = fetchAvailableModelsOnce();
    emit({ kind: "result", id: 1, ok: true, data: { models: [] } });
    await Promise.resolve();
    expect(child.postMessage).not.toHaveBeenCalledWith({ kind: "stop" });
    stderr("Warning: models.json error: Invalid models.json schema:\n");
    stderr("  - contextWindow: Expected number\n\nFile: /test/models.json\n");
    exit(0);
    await expect(pending).rejects.toThrow(/contextWindow/);
  });

  it("探测超时先请求停止，忽略迟到的成功，卡住才强制回收", async () => {
    vi.useFakeTimers();
    const { child, emit, exit } = createSdkProcessFixture({ exitOnStop: false });
    fork.mockReturnValueOnce(child);
    const failed = expect(fetchAvailableModelsOnce(100)).rejects.toThrow(/超时|timed out/);
    await vi.advanceTimersByTimeAsync(100);
    expect(child.postMessage).toHaveBeenLastCalledWith({ kind: "stop" });
    expect(child.kill).not.toHaveBeenCalled();
    emit({ kind: "result", id: 1, ok: true, data: { models: [] } });
    await vi.advanceTimersByTimeAsync(5000);
    expect(child.kill).toHaveBeenCalledTimes(1);
    exit(1);
    await failed;
    expect(vi.getTimerCount()).toBe(0);
  });
});
