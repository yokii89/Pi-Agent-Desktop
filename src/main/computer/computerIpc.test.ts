import { beforeEach, expect, it, vi } from "vitest";
import { COMPUTER_IPC } from "../../shared/computer/tasks";

const f = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, request: unknown) => Promise<unknown>>(),
  broker: {
    choices: vi.fn(),
    begin: vi.fn(),
    snapshot: vi.fn(),
    stop: vi.fn(),
    confirm: vi.fn(),
    guideRequests: { decide: vi.fn(), snapshot: vi.fn() },
  },
  frame: {},
  childFrame: {},
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, request: unknown) => Promise<unknown>) =>
      f.handlers.set(channel, handler),
  },
}));
vi.mock("./computerHost", () => ({ getComputerHost: () => ({ broker: f.broker }) }));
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
    COMPUTER_IPC.confirm,
    COMPUTER_IPC.guideSnapshot,
    COMPUTER_IPC.guideDecide,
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
  expect(f.broker.guideRequests.decide).not.toHaveBeenCalled();
  expect(f.broker.guideRequests.snapshot).not.toHaveBeenCalled();
});
it("accepts only opaque Guide decision references and returns the standard envelope", async () => {
  const request = { sessionId: "s", requestId: "r", action: "approve", choiceId: "c" };
  for (const addition of [
    { target: { pid: 1 } },
    { permission: "write" },
    { action: "cancel" },
    { action: "approve", choiceId: "" },
  ])
    await expect(
      call(COMPUTER_IPC.guideDecide, { ...request, ...addition }),
    ).resolves.toMatchObject({ ok: false });
  expect(f.broker.guideRequests.decide).not.toHaveBeenCalled();
  await expect(call(COMPUTER_IPC.guideDecide, request)).resolves.toEqual({
    ok: true,
    data: undefined,
  });
  expect(f.broker.guideRequests.decide).toHaveBeenCalledWith(request);
  for (const action of ["refresh", "cancel"])
    await expect(
      call(COMPUTER_IPC.guideDecide, { sessionId: "s", requestId: "r", action }),
    ).resolves.toMatchObject({ ok: true });
  f.broker.guideRequests.snapshot.mockReturnValue(null);
  await expect(call(COMPUTER_IPC.guideSnapshot, "s")).resolves.toEqual({ ok: true, data: null });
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
it("accepts foreground only from explicit local begin and validates confirmation responses", async () => {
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
  for (const approve of [undefined, "true", 1])
    await expect(
      call(COMPUTER_IPC.confirm, { sessionId: "s", confirmationId: "id", approve }),
    ).resolves.toMatchObject({ ok: false });
  await call(COMPUTER_IPC.confirm, { sessionId: "s", confirmationId: "id", approve: false });
  expect(f.broker.confirm).toHaveBeenCalledWith("s", "id", false);
});
