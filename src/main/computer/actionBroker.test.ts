import { afterEach, expect, it, vi } from "vitest";
import type { ComputerActionStep, ComputerReceipt } from "../../shared/computer/actions";
import {
  COMPUTER_COMPLETION_LIMITS,
  type ComputerCompletionDecision,
} from "../../shared/computer/completion";
import type { ComputerNativeAction, ComputerObservation } from "../../shared/computer/protocol";
import {
  COMPUTER_TASK_LIMITS,
  type ComputerPermission,
  type ComputerTaskSnapshot,
  type ComputerTechnique,
} from "../../shared/computer/tasks";
import { ComputerTaskBroker } from "./taskBroker";

const target = { pid: 42, created: "100", hwnd: "200" };
const window = {
  target,
  title: "Fixture",
  bounds: [0, 0, 800, 600] as [number, number, number, number],
  dpi: 96,
};
const brokers: ComputerTaskBroker[] = [];
afterEach(() => {
  for (const b of brokers.splice(0)) b.close();
  vi.useRealTimers();
});
function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
async function fixture(
  technique: ComputerTechnique = "foreground",
  permission: ComputerPermission = "write",
) {
  let now = 1000;
  let value = "";
  const token = {};
  const frame = (): ComputerObservation => ({
    target,
    observationId: `o-${++now}`,
    captureStartedAtMs: now,
    capturedAtMs: now,
    geometry: { bounds: [...window.bounds], dpi: 96, width: 800, height: 600 },
    ...(technique === "background"
      ? { source: "uia" as const }
      : { image: { mimeType: "image/jpeg" as const, base64: "/9j/" } }),
    elements: [
      {
        id: `e-${now}`,
        role: 50004,
        name: "Input",
        automationId: "input",
        bounds: [10, 10, 100, 30],
        value,
        enabled: true,
        offscreen: false,
        patterns: { invoke: true, setValue: true },
      },
    ],
  });
  const backend = {
    windows: vi.fn(async () => [structuredClone(window)]),
    observe: vi.fn(async () => frame()),
    observeControls: vi.fn(async () => frame()),
    watch: vi.fn(async (_enabled: boolean) => {}),
    act: vi.fn(async (a: ComputerNativeAction, _signal: AbortSignal): Promise<ComputerReceipt> => {
      if (a.action.kind === "type") value = a.action.text;
      return {
        taskId: a.taskId,
        generation: a.generation,
        sequence: a.sequence,
        status: "executed",
        verification: "passed",
        method: "uia",
        startedAtMs: ++now,
        finishedAtMs: ++now,
      };
    }),
    stop: vi.fn(),
  };
  const access = vi.fn<() => Promise<ComputerPermission | null>>(async () => permission);
  const currentToken = vi.fn(() => token);
  const changed = vi.fn<(s: ComputerTaskSnapshot) => void>();
  const broker = new ComputerTaskBroker({
    backend,
    owner: async () => ({ token, idle: true, vision: true, modelLabel: "Vision", permission }),
    currentToken,
    visible: () => true,
    enabled: () => true,
    changed,
    access,
    now: () => now,
  });
  brokers.push(broker);
  const {
    choices: [choice],
  } = await broker.choices("s");
  await broker.begin("s", choice.id, technique, permission);
  broker.activity({
    sessionId: "s",
    token,
    kind: "input",
    origin: { source: "local", id: "local" },
  });
  broker.activity({
    sessionId: "s",
    token,
    kind: "accepted",
    inputId: "local",
    disposition: "started",
  });
  const observe = () => broker.run("s", token, { action: "observe", inputId: "local" });
  const observed = await observe();
  if (observed.kind !== "observation") throw new Error("fixture");
  const step: ComputerActionStep = {
    observationId: observed.observation.observationId,
    description: "Replace fixture text",
    action: {
      kind: "type",
      elementId: observed.observation.elements[0].id,
      mode: "replace",
      text: "中文 English",
    },
  };
  const act = (callId = "call-1", requested = step) =>
    broker.run("s", token, { action: "act", inputId: "local", callId, step: requested });
  const pauseValidation = () => {
    const entered = gate();
    const paused = gate();
    backend.watch.mockImplementationOnce(async () => {
      entered.release();
      await paused.promise;
    });
    return { entered: entered.promise, resume: paused.release };
  };
  return {
    broker,
    backend,
    access,
    currentToken,
    changed,
    act,
    step,
    observe,
    token,
    pauseValidation,
    advance: (ms: number) => {
      now += ms;
    },
    setValue: (s: string) => {
      value = s;
    },
  };
}

it("requires write permission and current host access before any dispatch", async () => {
  const read = await fixture("foreground", "read");
  await expect(read.act()).rejects.toThrow("COMPUTER_PERMISSION");
  expect(read.backend.act).not.toHaveBeenCalled();
  const plan = await fixture();
  plan.access.mockResolvedValue(null);
  await expect(plan.act()).rejects.toThrow("COMPUTER_PAUSED");
  expect(plan.broker.snapshot("s")?.state).toBe("paused");
  expect(plan.backend.act).not.toHaveBeenCalled();
});
it.each(["foreground", "background"] as const)(
  "%s executes eight supported actions after a single local share",
  async (technique) => {
    const f = await fixture(technique);
    let step = f.step;
    for (let i = 0; i < 8; i++) {
      const elementId = "elementId" in step.action ? step.action.elementId : "";
      const actions: ComputerActionStep["action"][] =
        technique === "background"
          ? [
              { kind: "type", elementId, mode: "replace", text: `Step ${i} 中文` },
              { kind: "click", elementId },
            ]
          : [
              { kind: "type", elementId, mode: "replace", text: `Step ${i} 中文` },
              { kind: "click", elementId },
              { kind: "scroll", elementId, direction: "down", amount: 1 },
              { kind: "doubleClick", elementId },
              { kind: "shortcut", elementId, shortcut: "End" },
            ];
      const requested = { ...step, action: actions[i % actions.length] };
      const result = await f.act(`step-${i}`, requested);
      expect(result).toMatchObject({
        kind: "action",
        receipt: { status: "executed", sequence: i + 1 },
        requiresObservation: false,
      });
      if (result.kind !== "action" || !result.observation) throw new Error("fixture");
      expect(result.observation.captureStartedAtMs).toBeGreaterThan(result.receipt.finishedAtMs);
      expect(f.backend.act.mock.calls[i][0]).toMatchObject({
        target,
        mode: technique,
        action: requested.action,
      });
      step = {
        ...step,
        observationId: result.observation.observationId,
        action: { ...f.step.action, elementId: result.observation.elements[0].id },
      };
    }
    expect(f.backend.act).toHaveBeenCalledTimes(8);
    await expect(f.act("stale")).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
    expect(f.broker.snapshot("s")?.steps).toHaveLength(8);
    expect(f.changed.mock.calls.every(([s]) => !("confirmation" in s))).toBe(true);
    if (technique === "background") expect(f.backend.observe).not.toHaveBeenCalled();
  },
);
it("observes, locates and verifies background controls without using the screenshot backend", async () => {
  const f = await fixture("background");
  expect(f.backend.observe).not.toHaveBeenCalled();
  expect(f.backend.observeControls).toHaveBeenCalledOnce();
  await expect(
    f.broker.run("s", f.token, {
      action: "locate",
      inputId: "local",
      locator: {
        observationId: f.step.observationId,
        selector: { automationId: "input", role: 50004 },
      },
    }),
  ).resolves.toMatchObject({ kind: "location", status: "matched" });
  const result = await f.act();
  expect(f.backend.act.mock.calls[0][0]).toMatchObject({ mode: "background", target });
  if (result.kind !== "action" || !result.observation) throw new Error("fixture");
  expect(result.observation).toMatchObject({ source: "uia" });
  expect(result.observation.image).toBeUndefined();
  await expect(
    f.broker.run("s", f.token, {
      action: "finish",
      inputId: "local",
      evidence: {
        observationId: result.observation.observationId,
        summary: "Background text is correct",
        checks: [
          {
            elementId: result.observation.elements[0].id,
            property: "value",
            equals: "中文 English",
          },
        ],
      },
    }),
  ).resolves.toMatchObject({ status: "verified" });
  expect(f.backend.observe).not.toHaveBeenCalled();
  expect(f.broker.holds("s")).toBe(false);
});
it.each([
  { kind: "click", x: 1, y: 1 },
  { kind: "doubleClick", elementId: "element" },
  { kind: "scroll", elementId: "element", direction: "down", amount: 1 },
  { kind: "shortcut", elementId: "element", shortcut: "Enter" },
  { kind: "type", elementId: "element", mode: "insert", text: "x" },
] as const)("background refuses $kind without input fallback", async (action) => {
  const f = await fixture("background");
  const elementId = "elementId" in f.step.action ? f.step.action.elementId : "";
  const step = {
    ...f.step,
    action: { ...action, ...("elementId" in action ? { elementId } : {}) },
  };
  await expect(f.act("restricted", step)).rejects.toThrow("COMPUTER_BACKGROUND_ACTION");
  expect(f.backend.act).not.toHaveBeenCalled();
  expect(f.broker.holds("s")).toBe(true);
});
it("background requires a current enabled and visible control with the actual supported pattern", async () => {
  for (const change of [
    { enabled: false },
    { offscreen: true },
    { patterns: { invoke: true, setValue: false } },
  ]) {
    const f = await fixture("background");
    const frame = await f.backend.observeControls();
    Object.assign(frame.elements[0], change);
    f.backend.observeControls.mockResolvedValue(frame);
    await f.observe();
    await expect(
      f.act("unsupported", {
        ...f.step,
        observationId: frame.observationId,
        action: { ...f.step.action, elementId: frame.elements[0].id },
      }),
    ).rejects.toThrow("COMPUTER_BACKGROUND_ACTION");
    expect(f.backend.act).not.toHaveBeenCalled();
  }
});
it("background locations expire with observations, retain ambiguity, and cannot cross task bindings", async () => {
  const f = await fixture("background");
  const locator = { observationId: f.step.observationId, selector: { name: "Input" } };
  const run = (inputId = "local", token = f.token) =>
    f.broker.run("s", token, { action: "locate", inputId, locator });
  await expect(run("other")).rejects.toThrow("COMPUTER_AUTHORITY");
  await expect(run("local", {})).rejects.toThrow("COMPUTER_AUTHORITY");
  const frame = await f.backend.observeControls();
  frame.elements.push({ ...frame.elements[0], id: "duplicate" });
  f.backend.observeControls.mockResolvedValue(frame);
  await f.observe();
  await expect(run()).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  locator.observationId = frame.observationId;
  expect(await run()).toMatchObject({ status: "ambiguous", matches: 2 });
  locator.selector.name = "Absent";
  await expect(run()).resolves.toMatchObject({ status: "missing", matches: 0 });
  f.advance(COMPUTER_TASK_LIMITS.observationMs + 1);
  await expect(run()).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
});
it.each(["session_changed", "window_hidden", "suspended", "runtime_exit", "disabled", "takeover"])(
  "background revocation by %s prevents a late dispatch",
  async (reason) => {
    const f = await fixture("background");
    const pause = f.pauseValidation();
    const pending = f.act();
    const rejected = expect(pending).rejects.toThrow("COMPUTER_AUTHORITY");
    await pause.entered;
    f.broker.invalidate(reason);
    pause.resume();
    await rejected;
    expect(f.backend.act).not.toHaveBeenCalled();
    await expect(f.act()).rejects.toThrow("COMPUTER_AUTHORITY");
  },
);
it("background access loss pauses without dispatch and requires explicit resume with fresh evidence", async () => {
  const f = await fixture("background");
  const pause = f.pauseValidation();
  const pending = f.act();
  const rejected = expect(pending).rejects.toThrow("COMPUTER_PAUSED");
  await pause.entered;
  f.access.mockResolvedValue(null);
  pause.resume();
  await rejected;
  expect(f.backend.act).not.toHaveBeenCalled();
  f.access.mockResolvedValue("write");
  await expect(f.act()).rejects.toThrow("COMPUTER_PAUSED");
  await f.broker.resume("s");
  await expect(f.act()).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  const fresh = await f.observe();
  expect(fresh.kind).toBe("observation");
});
it("background uncertain results cannot replay an action", async () => {
  const f = await fixture("background");
  f.backend.act.mockRejectedValueOnce(new Error("provider disconnected"));
  await expect(f.act("uncertain")).resolves.toMatchObject({
    receipt: { status: "uncertain" },
    requiresObservation: true,
  });
  await expect(f.act("uncertain")).resolves.toMatchObject({ replay: true });
  await expect(f.act("new")).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  expect(f.backend.act).toHaveBeenCalledOnce();
});
it("binds exact action parameters to the shared Runtime, input and target without a prompt", async () => {
  const f = await fixture();
  const pause = f.pauseValidation();
  const pending = f.act();
  await pause.entered;
  for (const [sessionId, token, inputId] of [
    ["other", f.token, "local"],
    ["s", {}, "local"],
    ["s", f.token, "other"],
  ] as const)
    await expect(
      f.broker.run(sessionId, token, { action: "act", inputId, callId: "wrong", step: f.step }),
    ).rejects.toThrow("COMPUTER_AUTHORITY");
  if (f.step.action.kind !== "type") throw new Error("fixture");
  f.step.action.text = "Changed after acceptance";
  expect(f.backend.act).not.toHaveBeenCalled();
  pause.resume();
  const result = await pending;
  expect(result).toMatchObject({
    kind: "action",
    receipt: { status: "executed", sequence: 1 },
    requiresObservation: false,
  });
  expect(f.backend.act.mock.calls[0][0]).toMatchObject({
    target,
    action: { kind: "type", text: "中文 English" },
  });
  if (result.kind !== "action" || !result.observation) throw new Error("fixture");
  expect(result.observation.elements[0].value).toBe("中文 English");
  expect(f.backend.watch).toHaveBeenCalledWith(false);
});
it("coalesces duplicate in-flight actions and returns cached receipts without injecting again", async () => {
  const f = await fixture();
  const pause = f.pauseValidation();
  const first = f.act();
  await pause.entered;
  const duplicate = f.act();
  await expect(f.act("different")).rejects.toThrow("COMPUTER_BUSY");
  await expect(f.observe()).rejects.toThrow("COMPUTER_BUSY");
  pause.resume();
  await Promise.all([first, duplicate]);
  expect(f.backend.act).toHaveBeenCalledOnce();
  await expect(f.act()).resolves.toMatchObject({
    replay: true,
    receipt: { sequence: 1 },
    requiresObservation: true,
  });
  await expect(f.act("call-1", { ...f.step, description: "changed" })).rejects.toThrow(
    "COMPUTER_DUPLICATE",
  );
});
it.each(["plan", "geometry", "freshness"])(
  "rechecks %s after asynchronous preflight before any injection",
  async (reason) => {
    const f = await fixture();
    const pause = f.pauseValidation();
    const pending = f.act();
    const rejected = expect(pending).rejects.toThrow();
    await pause.entered;
    if (reason === "plan") f.access.mockResolvedValue(null);
    if (reason === "geometry") f.backend.windows.mockResolvedValue([{ ...window, dpi: 144 }]);
    if (reason === "freshness") f.advance(COMPUTER_TASK_LIMITS.observationMs + 1);
    pause.resume();
    await rejected;
    expect(f.backend.act).not.toHaveBeenCalled();
  },
);
it.each(["foreground", "background"] as const)(
  "%s rechecks freshness after the final asynchronous permission lookup",
  async (technique) => {
    const f = await fixture(technique);
    const pause = f.pauseValidation();
    const pending = f.act();
    const rejected = expect(pending).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
    await pause.entered;
    const entered = gate();
    const lookup = gate();
    f.access.mockResolvedValueOnce("write").mockImplementationOnce(async () => {
      entered.release();
      await lookup.promise;
      return "write";
    });
    pause.resume();
    await entered.promise;
    f.advance(COMPUTER_TASK_LIMITS.observationMs + 1);
    lookup.release();
    await rejected;
    expect(f.backend.act).not.toHaveBeenCalled();
  },
);
it.each(["foreground", "background"] as const)(
  "%s read permission supports observe and locate while rejecting every write",
  async (technique) => {
    const f = await fixture(technique, "read");
    const observed = await f.observe();
    if (observed.kind !== "observation") throw new Error("fixture");
    expect(observed).toMatchObject({ permission: "read", technique });
    if (technique === "background") {
      expect(observed.observation.image).toBeUndefined();
      expect(f.backend.observe).not.toHaveBeenCalled();
    }
    const elementId = observed.observation.elements[0].id;
    await expect(
      f.broker.run("s", f.token, {
        action: "locate",
        inputId: "local",
        locator: {
          observationId: observed.observation.observationId,
          selector: { automationId: "input" },
        },
      }),
    ).resolves.toMatchObject({
      kind: "location",
      status: "matched",
      permission: "read",
      technique,
    });
    for (const action of [
      { kind: "click" as const, elementId },
      { kind: "type" as const, elementId, mode: "replace" as const, text: "forbidden" },
    ])
      await expect(
        f.act(action.kind, {
          ...f.step,
          observationId: observed.observation.observationId,
          action,
        }),
      ).rejects.toThrow("COMPUTER_PERMISSION");
    expect(f.backend.act).not.toHaveBeenCalled();
  },
);
it.each(["read", null] as const)(
  "access invalidation to %s prevents execution after a late write response",
  async (permission) => {
    const f = await fixture();
    const pause = f.pauseValidation();
    const pending = f.act();
    const rejected = expect(pending).rejects.toThrow("COMPUTER_PAUSED");
    await pause.entered;
    const entered = gate();
    const lookup = gate();
    f.access.mockImplementationOnce(async () => {
      entered.release();
      await lookup.promise;
      return "write";
    });
    pause.resume();
    await entered.promise;
    f.access.mockResolvedValue(permission);
    f.broker.activity({ sessionId: "s", kind: "access" });
    lookup.release();
    await rejected;
    expect(f.backend.act).not.toHaveBeenCalled();
    expect(f.broker.snapshot("s")?.state).toBe("paused");
  },
);
it("a read-only task pauses on capability changes without silently upgrading access", async () => {
  const f = await fixture("background", "read");
  f.access.mockResolvedValue("write");
  await expect(f.act()).rejects.toThrow("COMPUTER_PAUSED");
  expect(f.broker.snapshot("s")).toMatchObject({ state: "paused", permission: "read" });
  f.access.mockResolvedValue("read");
  await f.broker.resume("s");
  await f.observe();
  await expect(f.act()).rejects.toThrow("COMPUTER_PERMISSION");
  expect(f.backend.act).not.toHaveBeenCalled();
});
it.each(["stop", "cancel", "runtime", "new_input", "settled"])(
  "%s during preflight cannot dispatch or revive the old task",
  async (reason) => {
    const f = await fixture();
    const pause = f.pauseValidation();
    const pending = f.act();
    const rejected = expect(pending).rejects.toThrow("COMPUTER_AUTHORITY");
    await pause.entered;
    if (reason === "stop") f.broker.stop("s");
    if (reason === "cancel")
      await f.broker.run("s", f.token, { action: "cancel", inputId: "local" });
    if (reason === "runtime") f.currentToken.mockReturnValue({});
    if (reason === "new_input")
      f.broker.activity({
        sessionId: "s",
        token: f.token,
        kind: "input",
        origin: { source: "local", id: "next" },
      });
    if (reason === "settled")
      f.broker.activity({ sessionId: "s", token: f.token, kind: "settled" });
    pause.resume();
    await rejected;
    expect(f.backend.act).not.toHaveBeenCalled();
    await expect(f.act()).rejects.toThrow("COMPUTER_AUTHORITY");
  },
);
it.each(["disappeared", "replaced"])(
  "background target %s during preflight revokes authority before native dispatch",
  async (condition) => {
    const f = await fixture("background");
    const pause = f.pauseValidation();
    const pending = f.act();
    const rejected = expect(pending).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
    await pause.entered;
    f.backend.windows.mockResolvedValue(
      condition === "disappeared" ? [] : [{ ...window, target: { ...target, created: "101" } }],
    );
    pause.resume();
    await rejected;
    expect(f.broker.holds("s")).toBe(true);
    expect(f.backend.act).not.toHaveBeenCalled();
    expect(f.backend.stop).not.toHaveBeenCalled();
    await expect(f.act("new-call")).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  },
);
it("late target-disappearance results from a revoked task cannot revoke a new grant", async () => {
  const f = await fixture("background");
  const pause = f.pauseValidation();
  const pending = f.act();
  const rejected = expect(pending).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  await pause.entered;
  const entered = gate();
  let release!: (windows: (typeof window)[]) => void;
  f.backend.windows.mockImplementationOnce(() => {
    entered.release();
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  pause.resume();
  await entered.promise;
  f.broker.stop("s");
  const {
    choices: [choice],
  } = await f.broker.choices("s");
  const next = await f.broker.begin("s", choice.id, "background", "write");
  release([]);
  await rejected;
  expect(f.broker.holds("s")).toBe(true);
  expect(f.broker.snapshot("s")?.id).toBe(next.id);
  expect(f.backend.act).not.toHaveBeenCalled();
});
it("long tasks retain authority while old evidence still expires before dispatch", async () => {
  vi.useFakeTimers();
  const f = await fixture();
  const pause = f.pauseValidation();
  const pending = f.act();
  const rejected = expect(pending).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  await pause.entered;
  f.advance(60 * 60_000);
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  pause.resume();
  await rejected;
  expect(f.broker.holds("s")).toBe(true);
  expect(f.backend.act).not.toHaveBeenCalled();
});
it("lost evidence after successful input returns uncertainty without allowing a replay", async () => {
  const f = await fixture();
  f.backend.observe.mockRejectedValueOnce(new Error("capture disconnected"));
  await expect(f.act()).resolves.toMatchObject({
    receipt: { status: "uncertain", reason: "result_unavailable" },
    requiresObservation: true,
  });
  await expect(f.act()).resolves.toMatchObject({ replay: true, receipt: { status: "uncertain" } });
  expect(f.backend.act).toHaveBeenCalledOnce();
  await expect(f.act("different-call")).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
});
it("uncertain execution loses old evidence and cannot be retried without a new observation", async () => {
  const f = await fixture();
  f.backend.act.mockRejectedValueOnce(new Error("lost receipt"));
  await expect(f.act()).resolves.toMatchObject({
    receipt: { status: "uncertain" },
    requiresObservation: true,
  });
  await expect(f.act("call-2")).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  expect(f.backend.act).toHaveBeenCalledOnce();
  await expect(f.observe()).resolves.toMatchObject({ kind: "observation" });
});
it("fresh pixels and successful injection cannot verify an unrelated unchanged label", async () => {
  const f = await fixture();
  const result = await f.act();
  if (result.kind !== "action" || !result.observation) throw new Error("fixture");
  const o = result.observation;
  await expect(
    f.broker.run("s", f.token, {
      action: "finish",
      inputId: "local",
      evidence: {
        observationId: o.observationId,
        summary: "Claim success",
        checks: [{ elementId: o.elements[0].id, property: "name", equals: "Input" }],
      },
    }),
  ).resolves.toMatchObject({ status: "unverified" });
  expect(f.broker.holds("s")).toBe(true);
});
it("finishes only after changed task evidence survives an independent fresh capture", async () => {
  const f = await fixture();
  const result = await f.act();
  if (result.kind !== "action" || !result.observation) throw new Error("fixture");
  const o = result.observation;
  await expect(
    f.broker.run("s", f.token, {
      action: "finish",
      inputId: "local",
      evidence: {
        observationId: o.observationId,
        summary: "Text replaced",
        checks: [{ elementId: o.elements[0].id, property: "value", equals: "中文 English" }],
      },
    }),
  ).resolves.toMatchObject({ status: "verified" });
  expect(f.broker.holds("s")).toBe(false);
  expect(f.changed.mock.lastCall?.[0]).toMatchObject({ state: "finished", verified: true });
});
it("continues beyond thirty-two actions and bounds recent snapshots", async () => {
  const f = await fixture();
  let step = f.step;
  for (let i = 0; i < 80; i++) {
    const result = await f.act(`call-${i}`, step);
    if (result.kind !== "action" || !result.observation) throw new Error("fixture");
    step = {
      ...step,
      observationId: result.observation.observationId,
      action: { ...f.step.action, elementId: result.observation.elements[0].id },
    };
  }
  expect(f.broker.snapshot("s")?.steps).toHaveLength(COMPUTER_TASK_LIMITS.recentSteps);
  expect(f.broker.snapshot("s")?.totalSteps).toBe(80);
  if (!("elementId" in step.action)) throw new Error("fixture");
  await expect(
    f.broker.run("s", f.token, {
      action: "finish",
      inputId: "local",
      evidence: {
        observationId: step.observationId,
        summary: "Text replaced",
        checks: [{ elementId: step.action.elementId, property: "value", equals: "中文 English" }],
      },
    }),
  ).resolves.toMatchObject({ status: "verified" });
  expect(f.backend.act).toHaveBeenCalledTimes(80);
});

const reviewed = (fields = {}): ComputerCompletionDecision => ({
  status: "reviewed",
  verdict: {
    goal: "met",
    criteria: [
      {
        before: "not_met",
        after: "met",
        evidence: "The field now contains the requested bilingual text",
      },
    ],
    ...fields,
  },
});
async function completionFixture(technique: ComputerTechnique = "foreground", visual = false) {
  const f = await fixture(technique);
  const action = f.act();
  const result = await action;
  if (result.kind !== "action" || !result.observation) throw new Error("fixture");
  const prepared = await f.broker.run("s", f.token, {
    action: "finish",
    inputId: "local",
    evidence: {
      observationId: result.observation.observationId,
      summary: "Verify the requested text",
      criteria: [
        {
          kind: visual ? "visual" : "semantic",
          condition: "The requested bilingual text is present",
        },
      ],
    },
  });
  return {
    ...f,
    prepared,
    complete: (decision = reviewed()) => {
      if (prepared.kind !== "finishReview") throw new Error("Missing review");
      return f.broker.run("s", f.token, {
        action: "completeReview",
        inputId: "local",
        reviewId: prepared.review.id,
        decision,
      });
    },
  };
}
it.each(["foreground", "background"] as const)(
  "independently reviews semantic results using %s evidence",
  async (technique) => {
    const f = await completionFixture(technique);
    expect(f.prepared).toMatchObject({
      kind: "finishReview",
      review: {
        baseline: { elements: [{ value: "" }] },
        observation: { elements: [{ value: "中文 English" }] },
      },
    });
    expect(f.broker.holds("s")).toBe(true);
    const captures =
      f.backend.observe.mock.calls.length + f.backend.observeControls.mock.calls.length;
    await expect(f.complete()).resolves.toMatchObject({
      status: "verified",
      verification: { method: "model", goal: "met" },
    });
    expect(f.backend.observe.mock.calls.length + f.backend.observeControls.mock.calls.length).toBe(
      captures + 1,
    );
    expect(f.broker.holds("s")).toBe(false);
    expect(f.backend.act).toHaveBeenCalledOnce();
    if (technique === "background") {
      expect(f.backend.observe).not.toHaveBeenCalled();
      expect(JSON.stringify(f.prepared)).not.toContain("base64");
    }
    expect(JSON.stringify(f.changed.mock.calls)).not.toContain("base64");
    expect(JSON.stringify(f.changed.mock.calls)).not.toContain("criteria");
  },
);
it("supports foreground visual criteria without exact element checks", async () => {
  const f = await completionFixture("foreground", true);
  await expect(f.complete()).resolves.toMatchObject({
    status: "verified",
    verification: { method: "model" },
  });
});
it("rejects visual completion in background without requesting a screenshot", async () => {
  const f = await completionFixture("background", true);
  expect(f.prepared).toMatchObject({
    status: "unverified",
    verification: { reason: "visual_unavailable" },
  });
  expect(f.backend.observe).not.toHaveBeenCalled();
  expect(f.broker.holds("s")).toBe(true);
});
it.each([
  [reviewed({ goal: "uncertain" }), "conditions_unmet"],
  [reviewed({ goal: "not_met" }), "conditions_unmet"],
  [
    reviewed({
      criteria: [
        { before: "not_met", after: "uncertain", evidence: "The saved result is not visible" },
      ],
    }),
    "conditions_unmet",
  ],
  [
    reviewed({
      criteria: [{ before: "met", after: "met", evidence: "An unrelated label stayed the same" }],
    }),
    "no_progress",
  ],
  [
    reviewed({
      criteria: [
        { before: "uncertain", after: "met", evidence: "The original value is not readable" },
      ],
    }),
    "no_progress",
  ],
  [{ status: "timeout" }, "review_timeout"],
  [{ status: "invalid" }, "review_invalid"],
  [{ status: "unavailable" }, "review_unavailable"],
] as const)("keeps inconclusive review results unverified: %o", async (decision, reason) => {
  const f = await completionFixture();
  await expect(f.complete(decision)).resolves.toMatchObject({
    status: "unverified",
    verification: { reason },
  });
  expect(f.broker.holds("s")).toBe(true);
  expect(f.backend.act).toHaveBeenCalledOnce();
});
it("rejects expired, replayed and invalidated review credentials", async () => {
  const f = await completionFixture();
  f.advance(COMPUTER_COMPLETION_LIMITS.reviewMs);
  await expect(f.complete()).resolves.toMatchObject({
    status: "unverified",
    verification: { reason: "review_expired" },
  });
  await expect(f.complete()).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  expect(f.broker.holds("s")).toBe(true);
  const next = await completionFixture();
  await next.observe();
  await expect(next.complete()).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  expect(next.broker.holds("s")).toBe(true);
});
it("rejects late review results after stop or permission revocation", async () => {
  const f = await completionFixture();
  f.broker.stop("s");
  await expect(f.complete()).rejects.toThrow("COMPUTER_AUTHORITY");
  const next = await completionFixture();
  next.access.mockResolvedValue("read");
  await expect(next.complete()).rejects.toThrow("COMPUTER_PAUSED");
  expect(next.broker.snapshot("s")?.state).toBe("paused");
});
it("rechecks the actual state after inference and refuses changed evidence", async () => {
  const f = await completionFixture();
  f.setValue("Different result after review");
  await expect(f.complete()).resolves.toMatchObject({
    status: "unverified",
    observation: { elements: [{ value: "Different result after review" }] },
    verification: { reason: "evidence_changed" },
  });
  expect(f.broker.holds("s")).toBe(true);
});
