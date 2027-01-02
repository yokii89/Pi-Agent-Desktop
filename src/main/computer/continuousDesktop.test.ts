import { afterEach, expect, it, vi } from "vitest";
import type { ComputerFinish } from "../../shared/computer/actions";
import type { ComputerCompletionDecision } from "../../shared/computer/completion";
import type {
  ComputerNativeAction,
  ComputerObservation,
  ComputerWindow,
} from "../../shared/computer/protocol";
import type { ComputerServiceRequest } from "../../shared/computer/tasks";
import {
  getSessionComputerWait,
  noteSessionComputerTool,
  publishSessionActivity,
  revokeSessionComputerInput,
} from "../session/sessionActivity";
import { ComputerTaskBroker } from "./taskBroker";

const brokers: ComputerTaskBroker[] = [];
afterEach(() => {
  for (const broker of brokers.splice(0)) broker.close();
});
function fixture() {
  let now = 1000;
  let serial = 0;
  let enabled = true;
  let permission: "write" | "read" = "write";
  const token = {};
  const sessionId = `continuous-${Math.random()}`;
  const inputId = "local";
  const windows: ComputerWindow[] = [1, 2].map((pid) => ({
    target: { pid, hwnd: String(pid), created: "1000" },
    title: "Same document title",
    application: { executable: pid === 1 ? "AppA.exe" : "AppB.exe" },
    bounds: [0, 0, 800, 600],
    dpi: 96,
  }));
  const values = new Map([
    [1, "initial-a"],
    [2, "initial-b"],
  ]);
  const frame = (pid: number): ComputerObservation => ({
    target: windows.find((window) => window.target.pid === pid)?.target ?? {
      pid,
      hwnd: String(pid),
      created: "1000",
    },
    observationId: `observation-${++serial}`,
    captureStartedAtMs: ++now,
    capturedAtMs: ++now,
    geometry: { bounds: [0, 0, 800, 600], width: 800, height: 600, dpi: 96 },
    source: "uia",
    elements: [
      {
        id: `element-${serial}`,
        automationId: "field",
        role: 50004,
        name: "Field",
        value: values.get(pid),
        bounds: [10, 10, 100, 30],
        enabled: true,
        offscreen: false,
        patterns: { invoke: false, setValue: true },
      },
    ],
  });
  const backend = {
    windows: vi.fn(async () => windows),
    desktopWindows: vi.fn(async () => ({ windows })),
    window: vi.fn(async (target: ComputerWindow["target"]) => {
      const found = windows.find(
        (window) => JSON.stringify(window.target) === JSON.stringify(target),
      );
      if (!found) throw new Error("COMPUTER_TARGET");
      return found;
    }),
    observe: vi.fn(async () => {
      throw new Error("no screenshot");
    }),
    observeControls: vi.fn(async (target: ComputerWindow["target"]) => frame(target.pid)),
    act: vi.fn(async (request: ComputerNativeAction) => {
      if (request.action.kind === "type") values.set(request.target.pid, request.action.text);
      return {
        taskId: request.taskId,
        generation: request.generation,
        sequence: request.sequence,
        status: "executed" as const,
        verification: "passed" as const,
        method: "uia" as const,
        startedAtMs: ++now,
        finishedAtMs: ++now,
      };
    }),
    stop: vi.fn(),
  };
  const consent = vi.fn(async () => {});
  const changed = vi.fn();
  const broker = new ComputerTaskBroker({
    backend,
    owner: async () => ({ token, idle: false, vision: false, modelLabel: "Fixture", permission }),
    access: async () => permission,
    currentToken: () => token,
    visible: () => false,
    enabled: () => enabled,
    ensureConsent: consent,
    changed,
    now: () => now,
    toolWait: (binding) =>
      getSessionComputerWait(binding.sessionId, binding.token, binding.inputId, binding.callId),
    revokeInput: revokeSessionComputerInput,
  });
  brokers.push(broker);
  broker.setTechnique("background");
  const activity = (kind: "input" | "accepted") => {
    if (kind === "input")
      publishSessionActivity({ sessionId, token, kind, origin: { id: inputId, source: "local" } });
    else publishSessionActivity({ sessionId, token, kind, inputId, disposition: "started" });
  };
  activity("input");
  activity("accepted");
  const names = {
    windows: "computer_windows",
    selectWindow: "computer_select_window",
    observe: "computer_observe",
    act: "computer_act",
    finish: "computer_finish",
    completeReview: "computer_finish",
  };
  let reviewCallId: string | undefined;
  async function run(request: ComputerServiceRequest, suppliedCallId?: string, end = true) {
    const callId =
      suppliedCallId ??
      (request.action === "completeReview" ? reviewCallId : undefined) ??
      `call-${++serial}`;
    noteSessionComputerTool(sessionId, token, callId, names[request.action as keyof typeof names]);
    try {
      const result = await broker.run(sessionId, token, { ...request, callId });
      if (result.kind === "finishReview") {
        reviewCallId = callId;
        end = false;
      }
      return result;
    } finally {
      if (end) noteSessionComputerTool(sessionId, token, callId);
    }
  }
  const list = () => run({ action: "windows", inputId });
  const select = async (id: string) => {
    const result = await run({ action: "selectWindow", inputId, windowId: id });
    if (result.kind !== "observation") throw new Error("fixture");
    return result;
  };
  const write = async (observation: ComputerObservation, text: string, callId?: string) => {
    const result = await run(
      {
        action: "act",
        callId: "provided",
        inputId,
        step: {
          observationId: observation.observationId,
          description: "Replace task text",
          action: { kind: "type", mode: "replace", elementId: observation.elements[0].id, text },
        },
      },
      callId,
    );
    if (result.kind !== "action" || !result.observation) throw new Error("fixture");
    return result.observation;
  };
  const condition = (
    observation: ComputerObservation,
    value: string,
    extra: Partial<ComputerFinish> = {},
  ): ComputerFinish => ({
    observationId: observation.observationId,
    summary: "Both applications have requested results",
    checks: [{ elementId: observation.elements[0].id, property: "value", equals: value }],
    ...extra,
  });
  return {
    broker,
    changed,
    backend,
    consent,
    run,
    list,
    select,
    write,
    values,
    windows,
    inputId,
    sessionId,
    token,
    condition,
    setEnabled: (value: boolean) => {
      enabled = value;
    },
    setPermission: (value: "read" | "write") => {
      permission = value;
    },
    finish: (evidence: ComputerFinish) => run({ action: "finish", inputId, evidence }),
  };
}
const reviewed: ComputerCompletionDecision = {
  status: "reviewed",
  verdict: {
    goal: "met",
    criteria: [
      {
        before: "not_met",
        after: "met",
        evidence: "Both independently checked applications display their requested values",
      },
    ],
  },
};

it("lazy host accepts the actual local tool proof and selects distinct same-title applications", async () => {
  const f = fixture();
  const listed = await f.list();
  if (listed.kind !== "windows") throw new Error("fixture");
  expect(listed.windows).toHaveLength(2);
  expect(JSON.stringify(listed)).not.toMatch(/hwnd|created|"pid"/);
  const first = await f.select(listed.windows[0].id);
  const second = await f.select(listed.windows[1].id);
  expect(first.windowId).not.toBe(second.windowId);
  await expect(f.write(first.observation, "wrong")).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  expect(f.backend.act).not.toHaveBeenCalled();
  await f.write(second.observation, "right");
  expect(f.values.get(2)).toBe("right");
  expect(f.values.get(1)).toBe("initial-a");
  expect(f.backend.observe).not.toHaveBeenCalled();
});
it("shows real activity, trusted goal and retained terminal facts without reviving execution", async () => {
  const f = fixture();
  const listed = await f.list();
  if (listed.kind !== "windows") throw new Error("fixture");
  const selected = await f.run({
    action: "selectWindow",
    inputId: f.inputId,
    windowId: listed.windows[0].id,
    goal: "Fill the app field",
  });
  if (selected.kind !== "observation") throw new Error("fixture");
  const after = await f.write(selected.observation, "done");
  expect(f.broker.active()).toMatchObject({
    goal: "Fill the app field",
    progress: { verifiedStages: 0, totalStages: 1 },
  });
  expect(
    f.changed.mock.calls.some(([snapshot]) => snapshot.progress.activity === "observing"),
  ).toBe(true);
  expect(f.changed.mock.calls.some(([snapshot]) => snapshot.progress.activity === "acting")).toBe(
    true,
  );
  expect(
    await f.finish(f.condition(after, "done", { summary: "Requested value is present" })),
  ).toMatchObject({
    status: "verified",
    task: {
      goal: "Fill the app field",
      progress: {
        verifiedStages: 1,
        stages: [{ summary: "Requested value is present", status: "verified" }],
      },
    },
  });
  expect(f.broker.active()).toBeNull();
  expect(f.broker.snapshot(f.sessionId)).toMatchObject({
    state: "finished",
    verified: true,
    progress: { verifiedStages: 1 },
  });
  expect(JSON.stringify(f.broker.snapshot(f.sessionId))).not.toContain("image");
  await expect(f.list()).rejects.toThrow("COMPUTER_AUTHORITY");
});
it("a later checkpoint cannot restore old checks invalidated by pause", async () => {
  const f = fixture();
  const listed = await f.list();
  if (listed.kind !== "windows") throw new Error("fixture");
  const a = await f.select(listed.windows[0].id);
  const afterA = await f.write(a.observation, "done-a");
  await f.finish(f.condition(afterA, "done-a", { checkpoint: true, summary: "App A checked" }));
  f.broker.pause("user_paused");
  expect(f.broker.active()?.progress?.verifiedStages).toBe(0);
  await f.broker.resume(f.sessionId);
  const b = await f.select(listed.windows[1].id);
  const afterB = await f.write(b.observation, "done-b");
  await f.finish(f.condition(afterB, "done-b", { checkpoint: true, summary: "App B checked" }));
  expect(f.broker.active()?.progress).toMatchObject({
    totalStages: 2,
    verifiedStages: 1,
    stages: [
      { windowId: a.windowId, status: "pending" },
      { windowId: b.windowId, summary: "App B checked", status: "verified" },
    ],
  });
});
it("requires evidence for every written application and independently rechecks all stages", async () => {
  const f = fixture();
  const listed = await f.list();
  if (listed.kind !== "windows") throw new Error("fixture");
  const a = await f.select(listed.windows[0].id);
  const afterA = await f.write(a.observation, "done-a");
  const checkpoint = await f.finish(f.condition(afterA, "done-a", { checkpoint: true }));
  expect(checkpoint).toMatchObject({ status: "checkpoint" });
  expect(f.broker.active()).toBeTruthy();
  const b = await f.select(listed.windows[1].id);
  const afterB = await f.write(b.observation, "done-b");
  const finish = await f.finish(f.condition(afterB, "done-b"));
  if (finish.kind !== "finishReview") throw new Error("fixture");
  expect(finish.review.scope).toBe("task");
  expect(finish.review.stages).toHaveLength(2);
  f.values.set(1, "changed during review");
  const result = await f.run({
    action: "completeReview",
    inputId: f.inputId,
    reviewId: finish.review.id,
    decision: reviewed,
  });
  expect(result).toMatchObject({
    status: "unverified",
    verification: { reason: "evidence_changed" },
  });
  expect(f.broker.active()).toBeTruthy();
});
it("a partial final window cannot verify an unchecked earlier application", async () => {
  const f = fixture();
  const listed = await f.list();
  if (listed.kind !== "windows") throw new Error("fixture");
  const a = await f.select(listed.windows[0].id);
  await f.write(a.observation, "done-a");
  const b = await f.select(listed.windows[1].id);
  const afterB = await f.write(b.observation, "done-b");
  await expect(f.finish(f.condition(afterB, "done-b"))).resolves.toMatchObject({
    status: "unverified",
    verification: { reason: "targets_unverified" },
  });
});
it("pause/resume invalidates old evidence and generation without replaying input", async () => {
  const f = fixture();
  const listed = await f.list();
  if (listed.kind !== "windows") throw new Error("fixture");
  const a = await f.select(listed.windows[0].id);
  await f.write(a.observation, "done-a");
  f.broker.pause("user_takeover");
  const observe = f.run({ action: "observe", inputId: f.inputId });
  await vi.waitFor(() => expect(f.broker.active()?.state).toBe("paused"));
  await f.broker.resume(f.sessionId);
  const fresh = await observe;
  if (fresh.kind !== "observation") throw new Error("fixture");
  await expect(f.write(a.observation, "stale")).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  await f.write(fresh.observation, "after-resume");
  const calls = f.backend.act.mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[0][0].generation).not.toBe(calls[1][0].generation);
  expect(f.broker.active()?.totalSteps).toBe(2);
});
it("stop consumes local input authority and late window references cannot restart a task", async () => {
  const f = fixture();
  const listed = await f.list();
  if (listed.kind !== "windows") throw new Error("fixture");
  await f.select(listed.windows[0].id);
  f.broker.stop(f.sessionId);
  await expect(f.list()).rejects.toThrow("COMPUTER_AUTHORITY");
  await expect(f.select(listed.windows[1].id)).rejects.toThrow("COMPUTER_AUTHORITY");
});

it("verifies every checkpoint and the full goal before completing a multi-application task", async () => {
  const f = fixture();
  const listed = await f.list();
  if (listed.kind !== "windows") throw new Error("fixture");
  const a = await f.select(listed.windows[0].id);
  const afterA = await f.write(a.observation, "done-a");
  expect(await f.finish(f.condition(afterA, "done-a", { checkpoint: true }))).toMatchObject({
    status: "checkpoint",
  });
  const b = await f.select(listed.windows[1].id);
  const afterB = await f.write(b.observation, "done-b");
  const finish = await f.finish(
    f.condition(afterB, "done-b", {
      criteria: [{ kind: "semantic", condition: "The field displays done-b" }],
    }),
  );
  if (finish.kind !== "finishReview") throw new Error("fixture");
  expect(finish.review.scope).toBe("stage");
  const final = await f.run({
    action: "completeReview",
    inputId: f.inputId,
    reviewId: finish.review.id,
    decision: reviewed,
  });
  if (final.kind !== "finishReview") throw new Error("fixture");
  expect(final.review.scope).toBe("task");
  expect(final.review.stages?.map((stage) => stage.windowId)).toEqual([a.windowId, b.windowId]);
  await expect(
    f.run(
      {
        action: "completeReview",
        inputId: f.inputId,
        reviewId: final.review.id,
        decision: reviewed,
      },
      "different-finish",
    ),
  ).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  const result = await f.run({
    action: "completeReview",
    inputId: f.inputId,
    reviewId: final.review.id,
    decision: reviewed,
  });
  expect(result).toMatchObject({ status: "verified" });
  expect(f.broker.active()).toBeNull();
  await expect(f.list()).rejects.toThrow("COMPUTER_AUTHORITY");
});
it("a closed earlier application stays unverified even when the last application succeeds", async () => {
  const f = fixture();
  const listed = await f.list();
  if (listed.kind !== "windows") throw new Error("fixture");
  const a = await f.select(listed.windows[0].id);
  const afterA = await f.write(a.observation, "done-a");
  await f.finish(f.condition(afterA, "done-a", { checkpoint: true }));
  const b = await f.select(listed.windows[1].id);
  const afterB = await f.write(b.observation, "done-b");
  f.windows.splice(0, 1);
  await expect(f.finish(f.condition(afterB, "done-b"))).resolves.toMatchObject({
    status: "unverified",
    verification: { reason: "target_unavailable" },
  });
});
it.each(["disabled", "consent_reset"])(
  "%s consumes directory-only input before re-enabling",
  async (reason) => {
    const f = fixture();
    await f.list();
    f.setEnabled(false);
    f.broker.invalidate(reason);
    f.setEnabled(true);
    await expect(f.list()).rejects.toThrow("COMPUTER_AUTHORITY");
  },
);
it("cancellation after declined consent cannot reopen the dialog for the same input", async () => {
  const f = fixture();
  f.consent.mockRejectedValue(new Error("COMPUTER_CONSENT"));
  await expect(f.list()).rejects.toThrow("COMPUTER_CONSENT");
  await f.broker.run(f.sessionId, f.token, { action: "cancel", inputId: f.inputId });
  await expect(f.list()).rejects.toThrow("COMPUTER_AUTHORITY");
  expect(f.consent).toHaveBeenCalledTimes(1);
});
it("ending the real SDK call during target validation prevents later action dispatch", async () => {
  const f = fixture();
  const listed = await f.list();
  if (listed.kind !== "windows") throw new Error("fixture");
  const a = await f.select(listed.windows[0].id);
  const original = f.backend.window.getMockImplementation();
  if (!original) throw new Error("fixture");
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.backend.window.mockImplementationOnce(async (target) => {
    await gate;
    return original(target);
  });
  const action = f.write(a.observation, "must not dispatch", "interrupted-call");
  const rejected = expect(action).rejects.toThrow();
  await vi.waitFor(() => expect(f.backend.window).toHaveBeenCalledTimes(3));
  noteSessionComputerTool(f.sessionId, f.token, "interrupted-call");
  release();
  await rejected;
  expect(f.backend.act).not.toHaveBeenCalled();
});
it("takeover keeps the SDK invocation pending until Resume and never replays an uncertain action", async () => {
  const f = fixture();
  const listed = await f.list();
  if (listed.kind !== "windows") throw new Error("fixture");
  const a = await f.select(listed.windows[0].id);
  const implementation = f.backend.act.getMockImplementation();
  if (!implementation) throw new Error("fixture");
  let release: () => void = () => {};
  let entered: () => void = () => {};
  const dispatched = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.backend.act.mockImplementationOnce(async (request) => {
    entered();
    await gate;
    return implementation(request);
  });
  let settled = false;
  const action = f
    .run({
      action: "act",
      inputId: f.inputId,
      callId: "interrupted",
      step: {
        observationId: a.observation.observationId,
        description: "Interrupted application change",
        action: {
          kind: "type",
          mode: "replace",
          elementId: a.observation.elements[0].id,
          text: "possibly applied",
        },
      },
    })
    .then((result) => {
      settled = true;
      return result;
    });
  await dispatched;
  f.broker.pause("user_takeover");
  release();
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(settled).toBe(false);
  expect(f.broker.active()?.state).toBe("paused");
  await f.broker.resume(f.sessionId);
  await expect(action).resolves.toMatchObject({
    kind: "action",
    receipt: { status: "uncertain" },
    requiresObservation: true,
  });
  expect(f.backend.act).toHaveBeenCalledTimes(1);
  await expect(f.write(a.observation, "replay")).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
});
