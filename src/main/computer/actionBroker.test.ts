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
  const changed = vi.fn<(s: ComputerTaskSnapshot) => void>();
  const broker = new ComputerTaskBroker({
    backend,
    owner: async () => ({ token, idle: true, vision: true, modelLabel: "Vision", permission }),
    currentToken: () => token,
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
  const confirm = async (approve = true) => {
    await vi.waitFor(() => expect(broker.snapshot("s")?.confirmation).toBeDefined());
    const id = broker.snapshot("s")?.confirmation?.id;
    if (!id) throw new Error("fixture");
    await broker.confirm("s", id, approve);
    return id;
  };
  return {
    broker,
    backend,
    access,
    changed,
    act,
    step,
    confirm,
    observe,
    token,
    advance: (ms: number) => {
      now += ms;
    },
    setValue: (s: string) => {
      value = s;
    },
  };
}

it("requires an executing mode and host plan permission before asking for confirmation", async () => {
  const demo = await fixture("foreground", "read");
  await expect(demo.act()).rejects.toThrow("COMPUTER_PERMISSION");
  expect(demo.backend.act).not.toHaveBeenCalled();
  const plan = await fixture();
  plan.access.mockResolvedValue(null);
  await expect(plan.act()).rejects.toThrow("COMPUTER_PERMISSION");
  expect(plan.broker.snapshot("s")?.confirmation).toBeUndefined();
});
it("observes, locates and verifies background controls without using the screenshot backend", async () => {
  const f = await fixture("background");
  expect(f.backend.observe).not.toHaveBeenCalled();
  expect(f.backend.observeControls).toHaveBeenCalledOnce();
  const location = await f.broker.run("s", f.token, {
    action: "locate",
    inputId: "local",
    locator: {
      observationId: f.step.observationId,
      selector: { automationId: "input", role: 50004 },
    },
  });
  expect(location).toMatchObject({
    kind: "location",
    status: "matched",
    element: { id: "elementId" in f.step.action ? f.step.action.elementId : "" },
  });
  const pending = f.act();
  await f.confirm();
  const result = await pending;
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
] as const)(
  "background refuses $kind before confirmation with no input fallback",
  async (action) => {
    const f = await fixture("background");
    const elementId = "elementId" in f.step.action ? f.step.action.elementId : "";
    const step = {
      ...f.step,
      action: { ...action, ...("elementId" in action ? { elementId } : {}) },
    };
    await expect(f.act("restricted", step)).rejects.toThrow("COMPUTER_BACKGROUND_ACTION");
    expect(f.backend.act).not.toHaveBeenCalled();
    expect(f.broker.snapshot("s")?.confirmation).toBeUndefined();
    expect(f.broker.holds("s")).toBe(true);
  },
);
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
    const observed = await f.observe();
    if (observed.kind !== "observation") throw new Error("fixture");
    await expect(
      f.act("unsupported", {
        ...f.step,
        observationId: frame.observationId,
        action: { ...f.step.action, elementId: frame.elements[0].id },
      }),
    ).rejects.toThrow("COMPUTER_BACKGROUND_ACTION");
    expect(f.backend.act).not.toHaveBeenCalled();
    expect(f.broker.snapshot("s")?.confirmation).toBeUndefined();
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
  const result = await run();
  expect(result).toMatchObject({ status: "ambiguous", matches: 2 });
  expect("element" in result).toBe(false);
  locator.selector.name = "Absent";
  await expect(run()).resolves.toMatchObject({ status: "missing", matches: 0 });
  f.advance(COMPUTER_TASK_LIMITS.observationMs + 1);
  await expect(run()).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
});
it.each(["session_changed", "window_hidden", "suspended", "runtime_exit"])(
  "background revocation by %s settles approval and forbids late execution",
  async (reason) => {
    const f = await fixture("background");
    const pending = f.act();
    const rejected = expect(pending).rejects.toThrow("COMPUTER_AUTHORITY");
    await vi.waitFor(() => expect(f.broker.snapshot("s")?.confirmation).toBeDefined());
    const id = f.broker.snapshot("s")?.confirmation?.id ?? "";
    f.broker.invalidate(reason);
    await rejected;
    await expect(f.broker.confirm("s", id, true)).rejects.toThrow("COMPUTER_CONFIRMATION");
    expect(f.backend.act).not.toHaveBeenCalled();
  },
);
it("background plan changes revoke the task and restoring access cannot revive it", async () => {
  const f = await fixture("background");
  const plan = f.act();
  const rejected = expect(plan).rejects.toThrow("COMPUTER_AUTHORITY");
  await vi.waitFor(() => expect(f.broker.snapshot("s")?.confirmation).toBeDefined());
  f.access.mockResolvedValue(null);
  await expect(f.confirm()).rejects.toThrow("COMPUTER_PERMISSION");
  await rejected;
  expect(f.backend.act).not.toHaveBeenCalled();
  f.access.mockResolvedValue("write");
  await expect(f.act()).rejects.toThrow("COMPUTER_AUTHORITY");
});
it("background uncertain results cannot replay an action", async () => {
  const f = await fixture("background");
  f.backend.act.mockRejectedValueOnce(new Error("provider disconnected"));
  const pending = f.act("uncertain");
  await f.confirm();
  await expect(pending).resolves.toMatchObject({
    receipt: { status: "uncertain" },
    requiresObservation: true,
  });
  await expect(f.act("uncertain")).resolves.toMatchObject({ replay: true });
  await expect(f.act("new")).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  expect(f.backend.act).toHaveBeenCalledOnce();
});
it("binds local approval to exact action parameters, Runtime and current target", async () => {
  const f = await fixture();
  const pending = f.act();
  await vi.waitFor(() => expect(f.broker.snapshot("s")?.confirmation).toBeDefined());
  const confirmation = f.broker.snapshot("s")?.confirmation;
  expect(confirmation?.step).toEqual(f.step);
  expect(f.backend.act).not.toHaveBeenCalled();
  await expect(f.broker.confirm("other", confirmation?.id ?? "", true)).rejects.toThrow(
    "COMPUTER_CONFIRMATION",
  );
  await expect(f.broker.confirm("s", "stale-id", true)).rejects.toThrow("COMPUTER_CONFIRMATION");
  await f.confirm();
  const result = await pending;
  expect(result).toMatchObject({
    kind: "action",
    receipt: { status: "executed", sequence: 1 },
    requiresObservation: false,
  });
  if (result.kind !== "action" || !result.observation) throw new Error("fixture");
  expect(result.observation.captureStartedAtMs).toBeGreaterThan(result.receipt.finishedAtMs);
  expect(result.observation.elements[0].value).toBe("中文 English");
  expect(f.backend.watch).toHaveBeenCalledWith(false);
});
it("coalesces duplicate in-flight actions and returns cached receipts without injecting again", async () => {
  const f = await fixture();
  const first = f.act();
  const duplicate = f.act();
  await f.confirm();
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
  expect(f.backend.act).toHaveBeenCalledOnce();
});
it.each(["plan", "geometry", "freshness"])(
  "rechecks %s after approval before any injection",
  async (reason) => {
    const f = await fixture();
    const pending = f.act();
    const rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(f.broker.snapshot("s")?.confirmation).toBeDefined());
    if (reason === "plan") f.access.mockResolvedValue(null);
    if (reason === "geometry") f.backend.windows.mockResolvedValue([{ ...window, dpi: 144 }]);
    if (reason === "freshness") f.advance(COMPUTER_TASK_LIMITS.observationMs + 1);
    if (reason === "plan") await expect(f.confirm()).rejects.toThrow("COMPUTER_PERMISSION");
    else await f.confirm();
    await rejected;
    expect(f.backend.act).not.toHaveBeenCalled();
  },
);

it.each(["foreground", "background"] as const)(
  "%s read permission supports observe, locate and suggestions while rejecting every write",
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
    await expect(
      f.broker.run("s", f.token, {
        action: "demo",
        inputId: "local",
        step: {
          observationId: observed.observation.observationId,
          elementId,
          description: "Suggest replacing the field",
        },
      }),
    ).resolves.toMatchObject({ status: "demonstrated", injected: false });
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
    expect(f.broker.snapshot("s")?.confirmation).toBeUndefined();
  },
);

it.each(["read", null] as const)(
  "access invalidation to %s cancels approval before a late permission response",
  async (permission) => {
    const f = await fixture();
    const pending = f.act();
    const rejected = expect(pending).rejects.toThrow("COMPUTER_AUTHORITY");
    await vi.waitFor(() => expect(f.broker.snapshot("s")?.confirmation).toBeDefined());
    const id = f.broker.snapshot("s")?.confirmation?.id ?? "";
    let release!: (value: ComputerPermission) => void;
    f.access.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const approval = f.broker.confirm("s", id, true);
    const denied = expect(approval).rejects.toThrow();
    f.access.mockResolvedValue(permission);
    f.broker.activity({ sessionId: "s", kind: "access" });
    release("write");
    await Promise.all([denied, rejected]);
    expect(f.backend.act).not.toHaveBeenCalled();
    expect(f.broker.holds("s")).toBe(false);
    await expect(f.broker.confirm("s", id, true)).rejects.toThrow("COMPUTER_CONFIRMATION");
  },
);

it("a read-only share cannot upgrade when Runtime tools regain write access", async () => {
  const f = await fixture("background", "read");
  f.access.mockResolvedValue("write");
  await expect(f.act()).rejects.toThrow("COMPUTER_PERMISSION");
  expect(f.broker.holds("s")).toBe(false);
  f.access.mockResolvedValue("read");
  await expect(f.observe()).rejects.toThrow("COMPUTER_AUTHORITY");
  expect(f.backend.act).not.toHaveBeenCalled();
});
it("rejecting an action settles the waiter and revokes the lease", async () => {
  const f = await fixture();
  const pending = f.act();
  await f.confirm(false);
  await expect(pending).resolves.toMatchObject({
    receipt: { status: "rejected", reason: "confirmation_denied" },
  });
  expect(f.backend.act).not.toHaveBeenCalled();
  expect(f.broker.holds("s")).toBe(false);
});
it("stop cancels a pending confirmation immediately and old approval cannot revive it", async () => {
  const f = await fixture();
  const pending = f.act();
  const rejected = expect(pending).rejects.toThrow("COMPUTER_AUTHORITY");
  await vi.waitFor(() => expect(f.broker.snapshot("s")?.confirmation).toBeDefined());
  const id = f.broker.snapshot("s")?.confirmation?.id ?? "";
  f.broker.stop("s");
  await rejected;
  await expect(f.broker.confirm("s", id, true)).rejects.toThrow();
  expect(f.backend.act).not.toHaveBeenCalled();
});
it.each(["disappeared", "replaced"])(
  "background target %s during approval revokes authority before native dispatch",
  async (condition) => {
    const f = await fixture("background");
    const pending = f.act();
    const rejected = expect(pending).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
    await vi.waitFor(() => expect(f.broker.snapshot("s")?.confirmation).toBeDefined());
    const id = f.broker.snapshot("s")?.confirmation?.id ?? "";
    f.backend.windows.mockResolvedValue(
      condition === "disappeared" ? [] : [{ ...window, target: { ...target, created: "101" } }],
    );
    await f.confirm();
    await rejected;
    expect(f.broker.holds("s")).toBe(false);
    expect(f.changed.mock.lastCall?.[0]).toMatchObject({
      state: "stopped",
      reason: "target_unavailable",
    });
    expect(f.changed.mock.lastCall?.[0].confirmation).toBeUndefined();
    expect(f.backend.act).not.toHaveBeenCalled();
    expect(f.backend.stop).toHaveBeenCalledOnce();
    await expect(f.broker.confirm("s", id, true)).rejects.toThrow("COMPUTER_CONFIRMATION");
    await expect(f.act()).rejects.toThrow("COMPUTER_AUTHORITY");
  },
);
it("late target-disappearance results from a revoked task cannot revoke a new grant", async () => {
  const f = await fixture("background");
  const pending = f.act();
  const rejected = expect(pending).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  await vi.waitFor(() => expect(f.broker.snapshot("s")?.confirmation).toBeDefined());
  let release: (windows: (typeof window)[]) => void = () => {};
  let requested = false;
  const oldWindows = new Promise<(typeof window)[]>((resolve) => {
    release = resolve;
  });
  f.backend.windows.mockImplementationOnce(() => {
    requested = true;
    return oldWindows;
  });
  await f.confirm();
  await vi.waitFor(() => expect(requested).toBe(true));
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
it("confirmation timeout settles the waiter, removes the request and rejects late approval", async () => {
  vi.useFakeTimers();
  const f = await fixture();
  const pending = f.act();
  await vi.waitFor(() => expect(f.broker.snapshot("s")?.confirmation).toBeDefined());
  const id = f.broker.snapshot("s")?.confirmation?.id ?? "";
  f.advance(COMPUTER_TASK_LIMITS.confirmationMs);
  await vi.advanceTimersByTimeAsync(COMPUTER_TASK_LIMITS.confirmationMs);
  await expect(pending).resolves.toMatchObject({ receipt: { status: "rejected" } });
  expect(f.broker.holds("s")).toBe(false);
  expect(f.changed.mock.lastCall?.[0].confirmation).toBeUndefined();
  await expect(f.broker.confirm("s", id, true)).rejects.toThrow("COMPUTER_CONFIRMATION");
  expect(f.backend.act).not.toHaveBeenCalled();
});
it("lost evidence after successful input returns uncertainty without allowing a replay", async () => {
  const f = await fixture();
  f.backend.observe.mockRejectedValueOnce(new Error("capture disconnected"));
  const pending = f.act();
  await f.confirm();
  await expect(pending).resolves.toMatchObject({
    receipt: { status: "uncertain", reason: "result_unavailable" },
    requiresObservation: true,
  });
  await expect(f.act()).resolves.toMatchObject({
    replay: true,
    receipt: { status: "uncertain" },
  });
  expect(f.backend.act).toHaveBeenCalledOnce();
  await expect(f.act("different-call")).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
});
it("uncertain execution loses old evidence and cannot be retried without a new observation", async () => {
  const f = await fixture();
  f.backend.act.mockRejectedValueOnce(new Error("lost receipt"));
  const pending = f.act();
  await f.confirm();
  await expect(pending).resolves.toMatchObject({
    receipt: { status: "uncertain" },
    requiresObservation: true,
  });
  await expect(f.act("call-2")).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  expect(f.backend.act).toHaveBeenCalledOnce();
  await expect(f.observe()).resolves.toMatchObject({ kind: "observation" });
});
it("fresh pixels and successful injection cannot verify an unrelated unchanged label", async () => {
  const f = await fixture();
  const pending = f.act();
  await f.confirm();
  const result = await pending;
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
  const pending = f.act();
  await f.confirm();
  const result = await pending;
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
it("keeps result verification available after the last permitted action", async () => {
  const f = await fixture();
  let step = f.step;
  for (let i = 0; i < COMPUTER_TASK_LIMITS.steps; i++) {
    const pending = f.act(`call-${i}`, step);
    await f.confirm();
    const result = await pending;
    if (result.kind !== "action" || !result.observation) throw new Error("fixture");
    step = {
      ...step,
      observationId: result.observation.observationId,
      action: { ...f.step.action, elementId: result.observation.elements[0].id },
    };
  }
  await expect(f.act("over-budget", step)).rejects.toThrow("COMPUTER_BUDGET");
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
  expect(f.backend.act).toHaveBeenCalledTimes(COMPUTER_TASK_LIMITS.steps);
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
  await f.confirm();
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
  await expect(next.complete()).rejects.toThrow("COMPUTER_PERMISSION");
  expect(next.broker.holds("s")).toBe(false);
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
