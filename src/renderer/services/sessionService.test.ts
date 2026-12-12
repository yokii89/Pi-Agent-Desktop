import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  cancelPrepared: vi.fn(),
  handle: vi.fn(),
  register: vi.fn(),
  transitioning: vi.fn(() => false),
}));
vi.mock("./turnFileChangesService", () => ({
  turnFileChangesService: {
    prepare: mocks.prepare,
    handle: mocks.handle,
    register: mocks.register,
    coordinator: { cancelPrepared: mocks.cancelPrepared },
  },
}));
vi.mock("../stores/modeTransitionBarrier", () => ({ isModeTransitioning: mocks.transitioning }));

afterEach(() => vi.unstubAllGlobals());

async function harness() {
  vi.resetModules();
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  mocks.prepare.mockReset().mockImplementation(() => ready);
  mocks.cancelPrepared.mockReset();
  mocks.handle.mockReset();
  mocks.register.mockReset();
  mocks.transitioning.mockReset().mockReturnValue(false);
  const prompt = vi.fn(async () => ({ ok: true, data: "started" }));
  const stop = vi.fn(async () => ({ ok: true, data: undefined }));
  const dispose = vi.fn(async () => ({ ok: true, data: undefined }));
  vi.stubGlobal("window", { pidesk: { session: { prompt, stop, dispose } } });
  const { sessionService } = await import("./sessionService");
  return { service: sessionService, release, prompt, stop, dispose };
}

describe("session prompt snapshot barrier", () => {
  it("does not submit a prompt until the baseline is complete", async () => {
    const { service, release, prompt } = await harness();
    const task = service.prompt("change files", "A");
    expect(prompt).not.toHaveBeenCalled();
    release();
    expect(await task).toBe("started");
    expect(prompt).toHaveBeenCalledWith({ sessionId: "A", text: "change files" });
  });

  it.each(["stop", "dispose"] as const)(
    "%s during baseline wait prevents the delayed prompt from starting",
    async (action) => {
      const { service, release, prompt } = await harness();
      const task = service.prompt("change files", "A");
      const rejected = expect(task).rejects.toThrow("已中断");
      service[action]("A");
      release();
      await rejected;
      expect(prompt).not.toHaveBeenCalled();
      expect(mocks.cancelPrepared).toHaveBeenCalledWith("A");
    },
  );

  it("a stop in another session does not cancel this prompt", async () => {
    const { service, release, prompt } = await harness();
    const task = service.prompt("change files", "A");
    service.stop("B");
    release();
    await expect(task).resolves.toBe("started");
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it("rechecks access-mode transitions after waiting for a snapshot", async () => {
    const { service, release, prompt } = await harness();
    const task = service.prompt("change files", "A");
    const rejected = expect(task).rejects.toThrow("正在切换访问模式");
    mocks.transitioning.mockReturnValue(true);
    release();
    await rejected;
    expect(prompt).not.toHaveBeenCalled();
    expect(mocks.cancelPrepared).toHaveBeenCalledWith("A");
  });
});
