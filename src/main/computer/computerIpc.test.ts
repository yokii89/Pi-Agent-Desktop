import { beforeEach, expect, it, vi } from "vitest";
import { COMPUTER_IPC } from "../../shared/computer/tasks";

const f = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, request: unknown) => Promise<unknown>>(),
  broker: {
    choices: vi.fn(),
    begin: vi.fn(),
    snapshot: vi.fn(),
    stop: vi.fn(),
    pause: vi.fn(),
    active: vi.fn(),
    invalidate: vi.fn(),
    resume: vi.fn(),
    setTechnique: vi.fn(),
    getTechnique: vi.fn(),
  },
  consent: { snapshot: vi.fn(), request: vi.fn(), decide: vi.fn(), reset: vi.fn() },
  interrupt: vi.fn(),
  frame: {},
  childFrame: {},
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, request: unknown) => Promise<unknown>) =>
      f.handlers.set(channel, handler),
  },
}));
vi.mock("./computerHost", () => ({
  getComputerHost: () => ({ broker: f.broker, consent: f.consent }),
}));
vi.mock("../session/piSession", () => ({ interruptSession: f.interrupt }));
const sender = { mainFrame: f.frame };
vi.mock("../window/createMainWindow", () => ({
  getMainWindow: () => ({ isDestroyed: () => false, webContents: sender }),
}));

import { registerComputerIpc } from "./computerIpc";

beforeEach(() => {
  vi.clearAllMocks();
  f.handlers.clear();
  registerComputerIpc();
});
const call = (
  channel: string,
  request: unknown,
  event: unknown = { sender, senderFrame: f.frame },
) => {
  const handler = f.handlers.get(channel);
  if (!handler) throw new Error("Missing handler");
  return handler(event, request);
};

it("rejects other webContents and same-window iframes before touching the broker", async () => {
  for (const channel of [
    COMPUTER_IPC.begin,
    COMPUTER_IPC.choices,
    COMPUTER_IPC.snapshot,
    COMPUTER_IPC.stop,
    COMPUTER_IPC.consentSnapshot,
    COMPUTER_IPC.requestConsent,
    COMPUTER_IPC.decideConsent,
    COMPUTER_IPC.resetConsent,
    COMPUTER_IPC.active,
    COMPUTER_IPC.pause,
    COMPUTER_IPC.endForAdjustment,
    COMPUTER_IPC.resume,
    COMPUTER_IPC.technique,
  ]) {
    await expect(call(channel, "s", { sender: {}, senderFrame: f.frame })).resolves.toMatchObject({
      ok: false,
      error: "UNTRUSTED_SENDER",
    });
    await expect(call(channel, "s", { sender, senderFrame: f.childFrame })).resolves.toMatchObject({
      ok: false,
      error: "UNTRUSTED_SENDER",
    });
  }
  expect(f.broker.choices).not.toHaveBeenCalled();
  expect(f.broker.begin).not.toHaveBeenCalled();
  expect(f.consent.request).not.toHaveBeenCalled();
  expect(f.consent.decide).not.toHaveBeenCalled();
  expect(f.consent.reset).not.toHaveBeenCalled();
  expect(f.broker.invalidate).not.toHaveBeenCalled();
  expect(f.broker.resume).not.toHaveBeenCalled();
  expect(f.broker.pause).not.toHaveBeenCalled();
  expect(f.interrupt).not.toHaveBeenCalled();
  expect(f.broker.setTechnique).not.toHaveBeenCalled();
  expect(f.broker.getTechnique).not.toHaveBeenCalled();
});
it("accepts only bounded first-use decisions and preserves the saved consent response", async () => {
  for (const value of [
    null,
    {},
    { requestId: "", accept: true },
    { requestId: "r".repeat(65), accept: true },
    { requestId: "r", accept: "true" },
    { requestId: "r", accept: true, version: 1 },
    { requestId: "r", accept: true, target: { pid: 1 } },
  ])
    await expect(call(COMPUTER_IPC.decideConsent, value)).resolves.toMatchObject({
      ok: false,
      error: "COMPUTER_CONSENT",
    });
  expect(f.consent.decide).not.toHaveBeenCalled();
  for (const accept of [false, true]) {
    const snapshot = { enabled: accept, accepted: accept };
    f.consent.decide.mockReturnValue(snapshot);
    await expect(call(COMPUTER_IPC.decideConsent, { requestId: "r", accept })).resolves.toEqual({
      ok: true,
      data: snapshot,
    });
    expect(f.consent.decide).toHaveBeenLastCalledWith({ requestId: "r", accept });
  }
  const snapshot = { enabled: true, accepted: true };
  f.consent.snapshot.mockReturnValue(snapshot);
  f.consent.request.mockReturnValue(snapshot);
  for (const channel of [COMPUTER_IPC.consentSnapshot, COMPUTER_IPC.requestConsent])
    await expect(call(channel, undefined)).resolves.toEqual({ ok: true, data: snapshot });
});
it("revokes the active task before resetting persistent consent", async () => {
  f.consent.reset.mockReturnValue({ enabled: false, accepted: false });
  await expect(call(COMPUTER_IPC.resetConsent, undefined)).resolves.toEqual({
    ok: true,
    data: { enabled: false, accepted: false },
  });
  expect(f.broker.invalidate).toHaveBeenCalledWith("consent_reset");
  expect(f.broker.invalidate.mock.invocationCallOrder[0]).toBeLessThan(
    f.consent.reset.mock.invocationCallOrder[0],
  );
});
it("binds pause and adjustment to the exact current task before affecting execution", async () => {
  f.broker.active.mockReturnValue({ id: "t", sessionId: "s", state: "active" });
  for (const value of [
    null,
    [],
    {},
    { sessionId: "s", taskId: "" },
    { sessionId: "s", taskId: "t".repeat(65) },
    { sessionId: "other", taskId: "t" },
    { sessionId: "s", taskId: "old" },
    { sessionId: "s", taskId: "t", permission: "write" },
  ]) {
    for (const channel of [
      COMPUTER_IPC.pause,
      COMPUTER_IPC.endForAdjustment,
      COMPUTER_IPC.stop,
      COMPUTER_IPC.resume,
    ])
      await expect(call(channel, value)).resolves.toMatchObject({ ok: false });
  }
  expect(f.broker.pause).not.toHaveBeenCalled();
  expect(f.broker.stop).not.toHaveBeenCalled();
  expect(f.interrupt).not.toHaveBeenCalled();
  const request = { sessionId: "s", taskId: "t" };
  await expect(call(COMPUTER_IPC.pause, request)).resolves.toMatchObject({ ok: true });
  expect(f.broker.pause).toHaveBeenCalledWith("user_paused");
  await expect(call(COMPUTER_IPC.endForAdjustment, request)).resolves.toMatchObject({
    ok: false,
    error: "COMPUTER_PAUSED",
  });
  f.broker.active.mockReturnValue({ id: "t", sessionId: "s", state: "paused" });
  await expect(call(COMPUTER_IPC.endForAdjustment, request)).resolves.toMatchObject({ ok: true });
  expect(f.broker.stop).toHaveBeenCalledWith("s");
  expect(f.interrupt).toHaveBeenCalledWith("s");
  expect(f.broker.stop.mock.invocationCallOrder[0]).toBeLessThan(
    f.interrupt.mock.invocationCallOrder[0],
  );
  f.broker.active.mockReturnValue({ id: "replacement", sessionId: "s", state: "active" });
  await expect(call(COMPUTER_IPC.pause, request)).resolves.toMatchObject({
    ok: false,
    error: "COMPUTER_AUTHORITY",
  });
  await expect(call(COMPUTER_IPC.endForAdjustment, request)).resolves.toMatchObject({
    ok: false,
    error: "COMPUTER_AUTHORITY",
  });
  expect(f.broker.pause).toHaveBeenCalledOnce();
  expect(f.interrupt).toHaveBeenCalledOnce();
});
it("exposes the global task and validates local resume and technique changes", async () => {
  const task = { id: "t", sessionId: "s", state: "paused" };
  f.broker.active.mockReturnValue(task);
  await expect(call(COMPUTER_IPC.active, undefined)).resolves.toEqual({ ok: true, data: task });
  for (const id of [undefined, null, 1, "", "s".repeat(129)])
    await expect(call(COMPUTER_IPC.resume, id)).resolves.toMatchObject({ ok: false });
  expect(f.broker.resume).not.toHaveBeenCalled();
  await expect(call(COMPUTER_IPC.resume, "s")).resolves.toMatchObject({ ok: true });
  expect(f.broker.resume).toHaveBeenCalledWith("s");
  for (const mode of [null, "drive", "uia", true, { technique: "foreground" }])
    await expect(call(COMPUTER_IPC.technique, mode)).resolves.toMatchObject({ ok: false });
  expect(f.broker.setTechnique).not.toHaveBeenCalled();
  f.broker.getTechnique.mockReturnValue("background");
  await expect(call(COMPUTER_IPC.technique, undefined)).resolves.toEqual({
    ok: true,
    data: "background",
  });
  expect(f.broker.setTechnique).not.toHaveBeenCalled();
  for (const mode of ["foreground", "background"]) {
    f.broker.getTechnique.mockReturnValue(mode);
    await expect(call(COMPUTER_IPC.technique, mode)).resolves.toEqual({ ok: true, data: mode });
    expect(f.broker.setTechnique).toHaveBeenLastCalledWith(mode);
  }
});
it("requires explicit consent and a bounded opaque target reference", async () => {
  for (const consent of [undefined, false, "true", 1])
    await expect(
      call(COMPUTER_IPC.begin, { sessionId: "s", choiceId: "target", consent }),
    ).resolves.toMatchObject({ ok: false });
  await expect(
    call(COMPUTER_IPC.begin, { sessionId: "s", choiceId: "x".repeat(65), consent: true }),
  ).resolves.toMatchObject({ ok: false });
  expect(f.broker.begin).not.toHaveBeenCalled();
  f.broker.begin.mockResolvedValue({ permission: "read", technique: "foreground" });
  await expect(
    call(COMPUTER_IPC.begin, {
      sessionId: "s",
      choiceId: "target",
      consent: true,
      permission: "read",
      technique: "foreground",
    }),
  ).resolves.toEqual({ ok: true, data: { permission: "read", technique: "foreground" } });
  expect(f.broker.begin).toHaveBeenCalledWith("s", "target", "foreground", "read");
});
it("accepts foreground write and background read only through explicit local sharing", async () => {
  await call(COMPUTER_IPC.begin, {
    sessionId: "s",
    choiceId: "target",
    consent: true,
    technique: "foreground",
    permission: "write",
  });
  expect(f.broker.begin).toHaveBeenCalledWith("s", "target", "foreground", "write");
  await call(COMPUTER_IPC.begin, {
    sessionId: "s",
    choiceId: "target",
    consent: true,
    technique: "background",
    permission: "read",
  });
  expect(f.broker.begin).toHaveBeenCalledWith("s", "target", "background", "read");
  for (const mode of ["drive", "uia", true])
    await expect(
      call(COMPUTER_IPC.begin, { sessionId: "s", choiceId: "target", consent: true, mode }),
    ).resolves.toMatchObject({ ok: false });
  expect(f.handlers.has("pidesk:computer:confirm")).toBe(false);
});
