import { afterEach, describe, expect, it, vi } from "vitest";
import type { PromptSource } from "../../shared/agent/inputOrigin";
import type { ComputerObservation, ComputerWindow } from "../../shared/computer/protocol";
import { COMPUTER_TASK_LIMITS, type ComputerTaskSnapshot } from "../../shared/computer/tasks";
import { ComputerTaskBroker } from "./taskBroker";

const target = { pid: 42, created: "1000", hwnd: "2000" };
const window: ComputerWindow = { target, title: "Window", bounds: [-100, 20, 800, 600], dpi: 144 };
const frame = (): ComputerObservation => ({
  target,
  observationId: "obs-1",
  captureStartedAtMs: 1000,
  capturedAtMs: 1001,
  geometry: { bounds: [...window.bounds], dpi: 144, width: 800, height: 600 },
  image: { mimeType: "image/jpeg", base64: "/9j/" },
  elements: [
    {
      id: "element-1",
      role: 50000,
      name: "Button",
      automationId: "button",
      bounds: [10, 10, 20, 20],
    },
  ],
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const brokers: ComputerTaskBroker[] = [];
afterEach(() => {
  for (const broker of brokers.splice(0)) broker.close();
  vi.useRealTimers();
});
function fixture() {
  let token: object = {};
  let now = 1000;
  let visible = true;
  let enabled = true;
  const changed = vi.fn<(s: ComputerTaskSnapshot) => void>();
  const backend = {
    windows: vi.fn(async (_signal: AbortSignal) => [structuredClone(window)]),
    observe: vi.fn(async () => frame()),
    stop: vi.fn(),
  };
  const owner = vi.fn(async () => ({
    token,
    idle: true,
    vision: true,
    modelLabel: "Vision",
    permission: "read" as const,
  }));
  const broker = new ComputerTaskBroker({
    access: async () => "read",
    backend,
    owner,
    currentToken: () => token,
    visible: () => visible,
    enabled: () => enabled,
    changed,
    now: () => now,
  });
  brokers.push(broker);
  const input = (source: PromptSource = "local", id = "input-1", sessionId = "s") => {
    broker.activity({ sessionId, token, kind: "input", origin: { id, source } });
    broker.activity({ sessionId, token, kind: "accepted", inputId: id, disposition: "started" });
  };
  const begin = async () => {
    const { choices } = await broker.choices("s");
    return broker.begin("s", choices[0].id, "foreground", "read");
  };
  const run = () => broker.run("s", token, { action: "observe", inputId: "input-1" });
  return {
    broker,
    backend,
    owner,
    changed,
    input,
    begin,
    run,
    token: () => token,
    replace: () => {
      token = {};
    },
    advance: (ms: number) => {
      now += ms;
    },
    hide: () => {
      visible = false;
    },
    disable: () => {
      enabled = false;
    },
  };
}

describe("desktop observation and demo authority", () => {
  it("rechecks voice Runtime, lease, target and idle status after asynchronous validation", async () => {
    const f = fixture();
    await f.begin();
    const binding = f.broker.voiceBinding();
    if (!binding) throw new Error("Missing voice binding");
    await expect(f.broker.validateVoice(binding)).resolves.toBe(true);
    f.backend.windows.mockResolvedValueOnce([]);
    await expect(f.broker.validateVoice(binding)).resolves.toBe(false);
    f.owner.mockResolvedValueOnce({
      token: f.token(),
      idle: false,
      vision: true,
      modelLabel: "Vision",
      permission: "read" as const,
    });
    await expect(f.broker.validateVoice(binding)).resolves.toBe(false);
    const pending = deferred<Awaited<ReturnType<typeof f.owner>>>();
    f.owner.mockReturnValueOnce(pending.promise);
    const validation = f.broker.validateVoice(binding);
    f.broker.viewing("other");
    pending.resolve({
      token: f.token(),
      idle: true,
      vision: true,
      modelLabel: "Vision",
      permission: "read" as const,
    });
    await expect(validation).resolves.toBe(false);
    await f.begin();
    expect(f.broker.voiceMatches(binding)).toBe(false);
    const replacement = f.broker.voiceBinding();
    if (!replacement) throw new Error("Missing voice binding");
    f.replace();
    expect(f.broker.voiceMatches(replacement)).toBe(false);
  });
  it("marks a voice gesture during execution as an interruption and never auto-submits it", async () => {
    const f = fixture();
    await f.begin();
    f.input();
    const binding = f.broker.voiceBinding();
    if (!binding) throw new Error("Missing voice binding");
    expect(binding.interrupted).toBe(true);
    await expect(f.broker.validateVoice(binding)).resolves.toBe(false);
    f.hide();
    expect(f.broker.voiceBinding()).toBeUndefined();
  });
  it("selection is an expiring opaque reference, scoped to a live Runtime and session", async () => {
    const f = fixture();
    const { choices } = await f.broker.choices("s");
    expect(choices[0]).toEqual({ id: expect.any(String), title: "Window" });
    expect(JSON.stringify(choices)).not.toContain("hwnd");
    await expect(f.broker.begin("other", choices[0].id, "foreground", "read")).rejects.toThrow(
      "COMPUTER_SELECTION",
    );
    await expect(f.broker.begin("s", target.hwnd, "foreground", "read")).rejects.toThrow(
      "COMPUTER_SELECTION",
    );
    f.advance(COMPUTER_TASK_LIMITS.selectionMs + 1);
    await expect(f.broker.begin("s", choices[0].id, "foreground", "read")).rejects.toThrow(
      "COMPUTER_SELECTION",
    );
    expect(f.backend.observe).not.toHaveBeenCalled();
  });

  it("serializes concurrent lease acquisition and never silently replaces a task", async () => {
    const f = fixture();
    const {
      choices: [choice],
    } = await f.broker.choices("s");
    const results = await Promise.allSettled([
      f.broker.begin("s", choice.id, "foreground", "read"),
      f.broker.begin("s", choice.id, "foreground", "read"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(f.broker.choices("other")).rejects.toThrow("COMPUTER_BUSY");
    expect(f.broker.holds("s")).toBe(true);
    expect(f.broker.holds("other")).toBe(false);
  });

  it("requires a single local input and rechecks Runtime ownership on every operation", async () => {
    const f = fixture();
    await f.begin();
    await expect(f.run()).rejects.toThrow("COMPUTER_AUTHORITY");
    f.input();
    await expect(f.broker.run("s", {}, { action: "observe", inputId: "input-1" })).rejects.toThrow(
      "COMPUTER_AUTHORITY",
    );
    await expect(
      f.broker.run("other", f.token(), { action: "observe", inputId: "input-1" }),
    ).rejects.toThrow("COMPUTER_AUTHORITY");
    await expect(f.run()).resolves.toMatchObject({ kind: "observation" });
    f.replace();
    await expect(f.run()).rejects.toThrow("COMPUTER_AUTHORITY");
  });

  it("cannot observe during async prompt preflight before the host receives started acceptance", async () => {
    const f = fixture();
    await f.begin();
    f.broker.activity({
      sessionId: "s",
      token: f.token(),
      kind: "input",
      origin: { id: "input-1", source: "local" },
    });
    await expect(f.run()).rejects.toThrow("COMPUTER_AUTHORITY");
    expect(f.backend.observe).not.toHaveBeenCalled();
    f.broker.activity({
      sessionId: "s",
      token: f.token(),
      kind: "accepted",
      inputId: "input-1",
      disposition: "started",
    });
    await expect(f.run()).resolves.toMatchObject({ kind: "observation" });
  });

  it.each<PromptSource>(["remote", "scheduler", "extension", "unknown"])(
    "%s input revokes an armed or running grant before dispatch",
    async (source) => {
      const f = fixture();
      await f.begin();
      f.input(source);
      expect(f.broker.holds("s")).toBe(false);
      await expect(f.run()).rejects.toThrow();
      expect(f.backend.observe).not.toHaveBeenCalled();
    },
  );

  it.each(["queued", "handled", "failed"])(
    "%s acceptance cannot transfer authority to a later queue item",
    async (disposition) => {
      const f = fixture();
      await f.begin();
      f.input();
      f.broker.activity({
        sessionId: "s",
        token: f.token(),
        kind: "accepted",
        inputId: "input-1",
        disposition,
      });
      expect(f.broker.holds("s")).toBe(false);
    },
  );

  it("additional local follow-up/steer input also revokes, while unrelated and stale instances cannot affect a lease", async () => {
    const f = fixture();
    await f.begin();
    f.input();
    f.broker.activity({ sessionId: "s", token: {}, kind: "exit" });
    f.input("remote", "other", "other-session");
    f.broker.activity({
      sessionId: "s",
      token: f.token(),
      kind: "accepted",
      inputId: "input-1",
      disposition: "started",
    });
    expect(f.broker.holds("s")).toBe(true);
    f.input("local", "input-2");
    expect(f.broker.holds("s")).toBe(false);
  });

  it.each(["abort", "settled", "reload", "exit", "model"] as const)(
    "%s discards frames and releases the lock",
    async (kind) => {
      const f = fixture();
      await f.begin();
      f.input();
      await f.run();
      f.broker.activity({ sessionId: "s", token: f.token(), kind });
      expect(f.broker.snapshot("s")).toBeNull();
      expect(f.backend.stop).toHaveBeenCalledOnce();
      expect(f.changed.mock.lastCall?.[0]).toMatchObject({ state: "stopped", reason: kind });
      expect(JSON.stringify(f.changed.mock.calls)).not.toContain("base64");
    },
  );

  it("cancels a blocked observation independently and discards its late frame", async () => {
    const f = fixture();
    await f.begin();
    f.input();
    const result = deferred<ComputerObservation>();
    f.backend.observe.mockReturnValueOnce(result.promise);
    const observed = f.run();
    const rejected = expect(observed).rejects.toThrow("COMPUTER_AUTHORITY");
    f.broker.stop("s");
    expect(f.backend.stop).toHaveBeenCalledOnce();
    result.resolve(frame());
    await rejected;
    expect(f.changed.mock.calls.some(([s]) => s.observations > 0)).toBe(false);
  });

  it("never substitutes another target and fails closed when capture fails", async () => {
    const f = fixture();
    await f.begin();
    f.input();
    f.backend.observe.mockResolvedValueOnce({ ...frame(), target: { ...target, created: "2000" } });
    await expect(f.run()).rejects.toThrow("COMPUTER_TARGET");
    expect(f.broker.holds("s")).toBe(false);
    expect(f.backend.observe).toHaveBeenCalledOnce();
  });

  it("demonstrates against current elements or negative-origin screenshot geometry without injecting input", async () => {
    const f = fixture();
    await f.begin();
    f.input();
    await f.run();
    const demo = (step: {
      observationId: string;
      description: string;
      elementId?: string;
      x?: number;
      y?: number;
    }) => f.broker.run("s", f.token(), { action: "demo", inputId: "input-1", step });
    await expect(
      demo({
        observationId: "obs-1",
        description: "Propose clicking button",
        elementId: "element-1",
      }),
    ).resolves.toMatchObject({ kind: "demo", injected: false });
    await expect(
      demo({ observationId: "obs-1", description: "Propose clicking point", x: 799, y: 599 }),
    ).resolves.toMatchObject({ status: "demonstrated", injected: false });
    expect(f.broker.snapshot("s")?.steps).toHaveLength(2);
    expect(Object.keys(f.backend).sort()).toEqual(["observe", "stop", "windows"]);
  });

  it("invalidates an observation after a window move, DPI change, or disappearance", async () => {
    for (const windows of [
      [{ ...window, bounds: [1, 2, 800, 600] as ComputerWindow["bounds"] }],
      [{ ...window, dpi: 192 }],
      [],
    ]) {
      const f = fixture();
      await f.begin();
      f.input();
      await f.run();
      f.backend.windows.mockResolvedValueOnce(windows);
      const request = {
        action: "demo" as const,
        inputId: "input-1",
        step: { observationId: "obs-1", description: "click", x: 10, y: 10 },
      };
      await expect(f.broker.run("s", f.token(), request)).rejects.toThrow(
        "COMPUTER_STALE_OBSERVATION",
      );
      await expect(f.broker.run("s", f.token(), request)).rejects.toThrow(
        windows.length ? "COMPUTER_STALE_OBSERVATION" : "COMPUTER_AUTHORITY",
      );
      if (windows.length) expect(f.broker.snapshot("s")?.steps).toEqual([]);
      else expect(f.broker.snapshot("s")).toBeNull();
    }
  });

  it("rechecks freshness after slow native work and serializes parallel tool calls", async () => {
    const f = fixture();
    await f.begin();
    f.input();
    await f.run();
    const result = deferred<ComputerWindow[]>();
    f.backend.windows.mockReturnValueOnce(result.promise);
    const demo = f.broker.run("s", f.token(), {
      action: "demo",
      inputId: "input-1",
      step: { observationId: "obs-1", description: "click" },
    });
    await expect(f.run()).rejects.toThrow("COMPUTER_BUSY");
    f.advance(COMPUTER_TASK_LIMITS.observationMs + 1);
    result.resolve([window]);
    await expect(demo).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  });

  it("bounds capture count and task lifetime instead of accumulating a screen stream", async () => {
    const f = fixture();
    await f.begin();
    f.input();
    for (let i = 0; i < COMPUTER_TASK_LIMITS.observations; i++) await f.run();
    await expect(f.run()).rejects.toThrow("COMPUTER_BUDGET");
    expect(f.backend.observe).toHaveBeenCalledTimes(COMPUTER_TASK_LIMITS.observations);
    await f.begin();
    f.input();
    f.advance(COMPUTER_TASK_LIMITS.taskMs);
    await expect(f.run()).rejects.toThrow("COMPUTER_EXPIRED");
  });

  it("a pending picker cannot reopen sharing after stop, new input or Runtime replacement", async () => {
    const f = fixture();
    const result = deferred<ComputerWindow[]>();
    f.backend.windows.mockReturnValueOnce(result.promise);
    const choices = f.broker.choices("s");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    f.broker.invalidate("suspended");
    result.resolve([window]);
    await expect(choices).rejects.toThrow("COMPUTER_CANCELLED");
    const {
      choices: [choice],
    } = await f.broker.choices("s");
    f.replace();
    await expect(f.broker.begin("s", choice.id, "foreground", "read")).rejects.toThrow(
      "COMPUTER_SELECTION",
    );
  });

  it("rejects unknown vision capability, hidden windows and disabled features", async () => {
    const f = fixture();
    f.owner.mockResolvedValueOnce({
      token: f.token(),
      idle: true,
      vision: false,
      modelLabel: "Text",
      permission: "read" as const,
    });
    const selection = await f.broker.choices("s");
    expect(selection.foregroundAvailable).toBe(false);
    f.owner.mockResolvedValueOnce({
      token: f.token(),
      idle: true,
      vision: false,
      modelLabel: "Text",
      permission: "read",
    });
    await expect(
      f.broker.begin("s", selection.choices[0].id, "foreground", "read"),
    ).rejects.toThrow("COMPUTER_VISION");
    f.hide();
    await expect(f.broker.choices("s")).rejects.toThrow("COMPUTER_UNAVAILABLE");
    f.disable();
    await expect(f.broker.choices("s")).rejects.toThrow("COMPUTER_UNAVAILABLE");
  });

  it("preserves a picker across viewing heartbeats and ignores another session's stop", async () => {
    const f = fixture();
    const {
      choices: [choice],
    } = await f.broker.choices("s");
    f.broker.viewing("s");
    f.broker.stop("other");
    await expect(f.broker.begin("s", choice.id, "foreground", "read")).resolves.toMatchObject({
      state: "armed",
    });
    expect(f.backend.stop).not.toHaveBeenCalled();
  });

  it("stops an idle picker helper when selection expires or a prompt arrives", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const {
      choices: [choice],
    } = await f.broker.choices("s");
    await vi.advanceTimersByTimeAsync(COMPUTER_TASK_LIMITS.selectionMs);
    expect(f.backend.stop).toHaveBeenCalledOnce();
    await expect(f.broker.begin("s", choice.id, "foreground", "read")).rejects.toThrow(
      "COMPUTER_SELECTION",
    );
    await f.broker.choices("s");
    f.input();
    expect(f.backend.stop).toHaveBeenCalledTimes(2);
  });

  it("cancels pending state reads before listing or beginning a task", async () => {
    const f = fixture();
    const gate = deferred<void>();
    f.owner.mockImplementationOnce(async () => {
      await gate.promise;
      return {
        token: f.token(),
        idle: true,
        vision: true,
        modelLabel: "Vision",
        permission: "read" as const,
      };
    });
    const pending = f.broker.choices("s");
    f.broker.stop("s");
    gate.resolve();
    await expect(pending).rejects.toThrow("COMPUTER_CANCELLED");
    expect(f.backend.windows).not.toHaveBeenCalled();
    const {
      choices: [choice],
    } = await f.broker.choices("s");
    const beginGate = deferred<void>();
    f.owner.mockImplementationOnce(async () => {
      await beginGate.promise;
      return {
        token: f.token(),
        idle: true,
        vision: true,
        modelLabel: "Vision",
        permission: "read" as const,
      };
    });
    const beginning = f.broker.begin("s", choice.id, "foreground", "read");
    f.broker.stop("s");
    beginGate.resolve();
    await expect(beginning).rejects.toThrow("COMPUTER_SELECTION");
    expect(f.broker.holds("s")).toBe(false);
  });
});
