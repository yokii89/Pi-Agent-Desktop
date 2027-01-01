import { afterEach, expect, it, vi } from "vitest";
import {
  type ComputerGuideRequestSnapshot,
  COMPUTER_GUIDE_REQUEST_LIMITS as LIMIT,
} from "../../shared/computer/guideRequest";
import type { ComputerObservation, ComputerWindow } from "../../shared/computer/protocol";
import type { ComputerPermission } from "../../shared/computer/tasks";
import type { SessionComputerWait } from "../session/sessionActivity";
import { ComputerTaskBroker } from "./taskBroker";

const window: ComputerWindow = {
  target: { pid: 10, created: "100", hwnd: "200" },
  title: "Budget.xlsx - Excel",
  application: { executable: "excel.exe" },
  bounds: [0, 0, 800, 600],
  dpi: 96,
};
const query = { applicationHint: "Excel", purpose: "Export the table as PDF" };
const brokers: ComputerTaskBroker[] = [];
afterEach(() => {
  for (const broker of brokers.splice(0)) broker.close();
  vi.useRealTimers();
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function flush() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}
function fixture() {
  let token: object = {};
  let permission: ComputerPermission | null = "read";
  let visible = true;
  let enabled = true;
  let idle = false;
  let now = 1000;
  let callId = "call-1";
  let inputId = "input-1";
  let abort = new AbortController();
  let wait: SessionComputerWait = { inputId, callId, accessRevision: 1, signal: abort.signal };
  const updates: ComputerGuideRequestSnapshot[] = [];
  const observation: ComputerObservation = {
    target: window.target,
    observationId: "obs",
    captureStartedAtMs: 1000,
    capturedAtMs: 1001,
    geometry: { bounds: window.bounds, dpi: 96, width: 800, height: 600 },
    image: { mimeType: "image/jpeg", base64: "/9j/" },
    elements: [],
  };
  const backend = {
    windows: vi.fn(async () => [structuredClone(window)]),
    guideWindows: vi.fn(async (_signal: AbortSignal) => ({
      windows: [structuredClone(window)],
      complete: true,
    })),
    observe: vi.fn(async (_target: ComputerWindow["target"]) => structuredClone(observation)),
    act: vi.fn(),
    stop: vi.fn(),
  };
  const owner = vi.fn(async () => ({
    token,
    permission: permission ?? "read",
    idle,
    vision: true,
    modelLabel: "Actual vision model",
    guideAvailable: true,
  }));
  const broker = new ComputerTaskBroker({
    backend,
    owner,
    access: async () => permission,
    currentToken: () => token,
    enabled: () => enabled,
    visible: () => visible,
    changed: vi.fn(),
    guideWait: (binding) =>
      binding.token === token && binding.inputId === wait.inputId && binding.callId === wait.callId
        ? wait
        : null,
    guideChanged: (snapshot) => updates.push(snapshot),
    now: () => now,
  });
  brokers.push(broker);
  const request = () => broker.run("s", token, { action: "requestGuide", inputId, callId, query });
  const approve = () => {
    const s = updates.at(-1);
    if (!s) throw new Error("Missing snapshot");
    return broker.guideRequests.decide({
      sessionId: "s",
      requestId: s.requestId,
      action: "approve",
      choiceId: s.choices[0].choiceId,
    });
  };
  return {
    broker,
    backend,
    owner,
    updates,
    request,
    approve,
    token: () => token,
    wait: () => wait,
    access: (value: ComputerPermission | null) => {
      permission = value;
    },
    idle: () => {
      idle = true;
    },
    hide: () => {
      visible = false;
    },
    disable: () => {
      enabled = false;
    },
    replace: () => {
      token = {};
    },
    expire: () => {
      now += LIMIT.waitMs;
    },
    abort: () => abort.abort(),
    next: (sameInput = false) => {
      if (!sameInput) inputId += "x";
      callId += "x";
      abort = new AbortController();
      wait = { inputId, callId, accessRevision: 2, signal: abort.signal };
    },
    run: () => broker.run("s", token, { action: "observe", inputId }),
  };
}
it("waits during a busy accepted tool, then binds the read grant to the original input with no capture before consent", async () => {
  const f = fixture();
  f.access("write");
  const result = f.request();
  await flush();
  expect(f.updates.at(-1)).toMatchObject({
    state: "choosing",
    modelLabel: "Actual vision model",
    choices: [{ application: "Microsoft Excel", title: window.title }],
  });
  expect(f.backend.observe).not.toHaveBeenCalled();
  await expect(f.broker.choices("s")).rejects.toThrow("COMPUTER_BUSY");
  await f.approve();
  await expect(result).resolves.toMatchObject({
    kind: "guideRequest",
    status: "shared",
    permission: "read",
    technique: "foreground",
    reused: false,
  });
  expect(f.broker.snapshot("s")).toMatchObject({ state: "active", permission: "read" });
  await expect(f.run()).resolves.toMatchObject({ kind: "observation", permission: "read" });
  await expect(
    f.broker.run("s", f.token(), {
      action: "act",
      inputId: "input-1",
      callId: "act",
      step: { observationId: "obs", description: "Write", action: { kind: "click", x: 1, y: 1 } },
    }),
  ).rejects.toThrow("COMPUTER_PERMISSION");
  expect(f.backend.act).not.toHaveBeenCalled();
  expect(JSON.stringify(await result)).not.toMatch(/hwnd|created|choiceId|requestId/);
  f.broker.activity({ kind: "settled", sessionId: "s", token: f.token() });
  await expect(f.run()).rejects.toThrow("COMPUTER_AUTHORITY");
});
it("keeps unselected candidates local, including literal hostile titles and incomplete enumeration", async () => {
  const f = fixture();
  const privateTitle = "<script>unselected secret</script>";
  f.backend.guideWindows.mockResolvedValue({
    windows: [
      window,
      { ...window, target: { ...window.target, hwnd: "201" }, title: privateTitle },
    ],
    complete: false,
  });
  const result = f.request();
  await flush();
  expect(f.updates.at(-1)).toMatchObject({
    complete: false,
    choices: [{ match: "strong" }, { match: "strong", title: privateTitle }],
  });
  await f.approve();
  const shared = await result;
  expect(JSON.stringify(shared)).not.toContain(privateTitle);
  expect(f.updates.at(-1)?.choices).toEqual([]);
});
it("keeps no-match search pending for a local refresh without starting another SDK turn", async () => {
  const f = fixture();
  f.backend.guideWindows.mockResolvedValueOnce({ windows: [], complete: true });
  const result = f.request();
  await flush();
  const missing = f.updates.at(-1);
  expect(missing?.state).toBe("notFound");
  await f.broker.guideRequests.decide({
    sessionId: "s",
    requestId: missing?.requestId ?? "",
    action: "refresh",
  });
  expect(f.updates.at(-1)?.state).toBe("choosing");
  await f.approve();
  await expect(result).resolves.toMatchObject({ status: "shared" });
});
it("refreshes complete candidates, clears old target-change notice and rejects removed choices", async () => {
  const f = fixture();
  const result = f.request();
  await flush();
  const old = f.updates.at(-1);
  if (!old) throw new Error("Missing snapshot");
  f.backend.guideWindows.mockResolvedValue({
    windows: [{ ...window, title: "Renamed.xlsx - Excel" }],
    complete: true,
  });
  await f.approve();
  expect(f.updates.at(-1)?.reason).toBe("target_changed");
  await f.broker.guideRequests.decide({
    sessionId: "s",
    requestId: old.requestId,
    action: "refresh",
  });
  expect(f.updates.at(-1)).toMatchObject({ state: "choosing", reason: undefined });
  await expect(
    f.broker.guideRequests.decide({
      sessionId: "s",
      requestId: old.requestId,
      action: "approve",
      choiceId: old.choices[0].choiceId,
    }),
  ).rejects.toThrow("COMPUTER_SELECTION");
  await f.approve();
  await expect(result).resolves.toMatchObject({ status: "shared", title: "Renamed.xlsx - Excel" });
});

it("closed selection never falls through to another same-title window", async () => {
  const f = fixture();
  const other = { ...window, target: { ...window.target, hwnd: "999" } };
  f.backend.guideWindows.mockResolvedValueOnce({ windows: [window, other], complete: true });
  const result = f.request();
  await flush();
  f.backend.guideWindows.mockResolvedValue({ windows: [other], complete: true });
  await f.approve();
  expect(f.broker.snapshot("s")).toBeNull();
  expect(f.updates.at(-1)).toMatchObject({ state: "choosing", reason: "target_changed" });
  expect(f.backend.observe).not.toHaveBeenCalled();
  await f.approve();
  await result;
  f.backend.observe.mockImplementationOnce(async () => ({
    target: other.target,
    observationId: "other-observation",
    captureStartedAtMs: 1000,
    capturedAtMs: 1001,
    geometry: { bounds: other.bounds, dpi: other.dpi, width: 800, height: 600 },
    image: { mimeType: "image/jpeg", base64: "/9j/" },
    elements: [],
  }));
  expect((await f.run()).kind).toBe("observation");
  expect(f.backend.observe.mock.calls[0][0]).toEqual(other.target);
});
it("deduplicates the exact tool call and double approval, and reuses only the same input's target", async () => {
  const f = fixture();
  const first = f.request();
  const repeated = f.request();
  await flush();
  expect(f.backend.guideWindows).toHaveBeenCalledOnce();
  const decision = {
    sessionId: "s",
    requestId: f.updates.at(-1)?.requestId ?? "",
    action: "approve" as const,
    choiceId: f.updates.at(-1)?.choices[0].choiceId ?? "",
  };
  await Promise.all([f.approve(), f.approve()]);
  expect(await first).toEqual(await repeated);
  await expect(f.broker.guideRequests.decide(decision)).resolves.toBeUndefined();
  await expect(
    f.broker.guideRequests.decide({ ...decision, choiceId: "another-choice" }),
  ).rejects.toThrow("COMPUTER_GUIDE_REQUEST");
  expect(f.backend.guideWindows).toHaveBeenCalledTimes(2);
  const taskId = f.broker.snapshot("s")?.id;
  f.next(true);
  await expect(f.request()).resolves.toMatchObject({ status: "shared", taskId, reused: true });
  expect(f.backend.guideWindows).toHaveBeenCalledTimes(2);
  f.next();
  await expect(f.request()).resolves.toMatchObject({ status: "busy" });
  expect(f.broker.snapshot("s")?.id).toBe(taskId);
});
it("rejects forged, stale and nonwaiting tool identities before enumerating", async () => {
  const f = fixture();
  for (const request of [
    { inputId: "forged", callId: "call-1" },
    { inputId: "input-1", callId: "old" },
  ])
    await expect(
      f.broker.run("s", f.token(), { action: "requestGuide", query, ...request }),
    ).rejects.toThrow("COMPUTER_AUTHORITY");
  await expect(
    f.broker.run("s", {}, { action: "requestGuide", inputId: "input-1", callId: "call-1", query }),
  ).rejects.toThrow("COMPUTER_AUTHORITY");
  expect(f.backend.guideWindows).not.toHaveBeenCalled();
});
it.each([
  "cancel",
  "timeout",
  "abort",
  "hidden",
  "runtime",
  "access",
  "model",
  "settled",
  "reload",
  "exit",
])("%s settles once and cannot be revived by a late approval", async (kind) => {
  vi.useFakeTimers();
  const f = fixture();
  const result = f.request();
  await flush();
  const old = f.updates.at(-1);
  if (!old) throw new Error("Missing snapshot");
  if (kind === "cancel")
    await f.broker.guideRequests.decide({
      sessionId: "s",
      requestId: old.requestId,
      action: "cancel",
    });
  else if (kind === "timeout") await vi.advanceTimersByTimeAsync(LIMIT.waitMs);
  else if (kind === "abort") f.abort();
  else if (kind === "hidden") {
    f.hide();
    f.broker.invalidate("window_hidden");
  } else if (kind === "runtime") {
    f.replace();
    f.broker.invalidate("exit");
  } else if (kind === "access") f.broker.activity({ sessionId: "s", kind: "access" });
  else
    f.broker.activity({
      sessionId: "s",
      token: f.token(),
      kind: kind as "model" | "settled" | "reload" | "exit",
    });
  expect((await result).kind).toBe("guideRequest");
  await expect(
    f.broker.guideRequests.decide({
      sessionId: "s",
      requestId: old.requestId,
      action: "approve",
      choiceId: old.choices[0].choiceId,
    }),
  ).rejects.toThrow("COMPUTER_GUIDE_REQUEST");
  expect(f.broker.holds("s")).toBe(false);
  expect(f.backend.observe).not.toHaveBeenCalled();
});
it("invalidates old choice ids when the title, process or HWND changes before approval", async () => {
  for (const updated of [
    { ...window, title: "Other.xlsx - Excel" },
    { ...window, target: { ...window.target, created: "101" } },
    { ...window, application: { executable: "notepad.exe" } },
  ]) {
    const f = fixture();
    const result = f.request();
    await flush();
    const old = f.updates.at(-1);
    if (!old) throw new Error("Missing snapshot");
    f.backend.guideWindows.mockResolvedValue({ windows: [updated], complete: true });
    await f.approve();
    expect(f.broker.snapshot("s")).toBeNull();
    expect(f.updates.at(-1)?.reason).toBe("target_changed");
    await expect(
      f.broker.guideRequests.decide({
        sessionId: "s",
        requestId: old.requestId,
        action: "approve",
        choiceId: old.choices[0].choiceId,
      }),
    ).rejects.toThrow("COMPUTER_SELECTION");
    f.broker.stop("s");
    await result;
  }
});
it("cancels during native startup and isolates late results from a new request's helper", async () => {
  const f = fixture();
  const first = f.request();
  await flush();
  const gate = deferred<{ windows: ComputerWindow[]; complete: boolean }>();
  f.backend.guideWindows.mockReturnValueOnce(gate.promise);
  const approval = f.approve();
  await flush();
  f.broker.stop("s");
  await first;
  f.next();
  const second = f.request();
  await flush();
  const stops = f.backend.stop.mock.calls.length;
  gate.resolve({ windows: [window], complete: true });
  await approval;
  expect(f.backend.stop).toHaveBeenCalledTimes(stops);
  expect(f.updates.at(-1)?.state).toBe("choosing");
  await f.approve();
  await expect(second).resolves.toMatchObject({ status: "shared" });
});
it("preserves manual sharing and its idle check when the guide request cannot take the global slot", async () => {
  const f = fixture();
  await expect(f.broker.choices("s")).rejects.toThrow("COMPUTER_SESSION");
  f.backend.stop.mockClear();
  f.idle();
  const selection = await f.broker.choices("s");
  const result = f.request();
  await flush();
  await expect(result).resolves.toMatchObject({ status: "busy" });
  expect(f.backend.stop).not.toHaveBeenCalled();
  await f.broker.begin("s", selection.choices[0].id, "foreground", "read");
  expect(f.broker.snapshot("s")?.state).toBe("armed");
});
it.each(["vision", "tools", "disabled", "helper", "access"])(
  "reports %s without a screenshot or a grant",
  async (reason) => {
    const f = fixture();
    if (reason === "vision")
      f.owner.mockResolvedValueOnce({
        token: f.token(),
        permission: "read",
        idle: false,
        vision: false,
        modelLabel: "Text",
        guideAvailable: true,
      });
    if (reason === "tools")
      f.owner.mockResolvedValueOnce({
        token: f.token(),
        permission: "read",
        idle: false,
        vision: true,
        modelLabel: "Vision",
        guideAvailable: false,
      });
    if (reason === "disabled") f.disable();
    if (reason === "helper")
      f.backend.guideWindows.mockRejectedValueOnce(new Error("COMPUTER_HELPER"));
    if (reason === "access") f.owner.mockRejectedValueOnce(new Error("COMPUTER_ACCESS_UNRESOLVED"));
    await expect(f.request()).resolves.toMatchObject({ status: "unavailable", reason });
    expect(f.backend.observe).not.toHaveBeenCalled();
    expect(f.broker.snapshot("s")).toBeNull();
    f.next(true);
    await expect(f.request()).resolves.toMatchObject({ reason: "already_requested" });
  },
);
it("returns native startup failure and refuses the first capture after capability loss", async () => {
  const f = fixture();
  const result = f.request();
  await flush();
  f.backend.guideWindows.mockRejectedValueOnce(new Error("Disconnected"));
  await f.approve();
  await expect(result).resolves.toMatchObject({ status: "failed" });
  f.next();
  const next = f.request();
  await flush();
  await f.approve();
  await next;
  f.access(null);
  await expect(f.run()).rejects.toThrow("COMPUTER_PERMISSION");
  expect(f.backend.observe).not.toHaveBeenCalled();
});
it("retains each session's denial when another session requests the global slot", async () => {
  const f = fixture();
  const first = f.request();
  await flush();
  const cancel = async (sessionId: string) => {
    const snapshot = f.broker.guideRequests.snapshot(sessionId);
    if (!snapshot) throw new Error("Missing snapshot");
    await f.broker.guideRequests.decide({
      sessionId,
      requestId: snapshot.requestId,
      action: "cancel",
    });
  };
  await cancel("s");
  await first;
  const other = f.broker.run("other", f.token(), {
    action: "requestGuide",
    inputId: "input-1",
    callId: "call-1",
    query,
  });
  await flush();
  await cancel("other");
  await other;
  const searches = f.backend.guideWindows.mock.calls.length;
  f.next(true);
  await expect(f.request()).resolves.toMatchObject({
    status: "unavailable",
    reason: "already_requested",
  });
  expect(f.backend.guideWindows).toHaveBeenCalledTimes(searches);
});
