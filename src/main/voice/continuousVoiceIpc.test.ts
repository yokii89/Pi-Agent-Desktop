import { beforeEach, expect, it, vi } from "vitest";
import { CONTINUOUS_VOICE_IPC as IPC } from "../../shared/continuousVoice";

const f = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const contents = { id: 17, mainFrame: {} };
  const win = { isDestroyed: () => false, webContents: contents };
  const controller = {
    snapshot: vi.fn(),
    start: vi.fn(),
    stopFor: vi.fn(),
    batch: vi.fn(),
    action: vi.fn(),
    closeFor: vi.fn(),
    finishFor: vi.fn(),
  };
  return { handlers, contents, win, controller };
});
vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      f.handlers.set(channel, handler),
  },
}));
vi.mock("../window/createMainWindow", () => ({ getMainWindow: () => f.win }));
vi.mock("./continuousVoiceHost", () => ({
  getContinuousVoiceHost: () => ({ controller: f.controller }),
}));

import { registerContinuousVoiceIpc } from "./continuousVoiceIpc";

beforeEach(() => {
  vi.clearAllMocks();
  f.handlers.clear();
  registerContinuousVoiceIpc();
});
const event = () => ({ sender: f.contents, senderFrame: f.contents.mainFrame });
it("all continuous voice operations reject subframes and foreign windows", async () => {
  for (const handler of f.handlers.values()) {
    for (const changed of [{ sender: {} }, { senderFrame: {} }])
      expect(await handler({ ...event(), ...changed }, "session")).toEqual({
        ok: false,
        error: "UNTRUSTED_SENDER",
      });
  }
  expect(f.controller.start).not.toHaveBeenCalled();
  expect(f.controller.snapshot).not.toHaveBeenCalled();
});
it("binds the local sender and only edits or sends an existing host-owned item", async () => {
  const call = (channel: string, request: unknown) => f.handlers.get(channel)?.(event(), request);
  await call(IPC.start, "session");
  expect(f.controller.start).toHaveBeenCalledWith(17, "session");
  await call(IPC.close, "listen");
  await call(IPC.finish, "listen");
  expect(f.controller.closeFor).toHaveBeenCalledWith(17, "listen");
  expect(f.controller.finishFor).toHaveBeenCalledWith(17, "listen");
  expect(await call(IPC.start, { sessionId: "session", source: "local" })).toMatchObject({
    ok: false,
  });
  expect(await call(IPC.batch, { text: "forged", source: "local" })).toMatchObject({ ok: false });
  expect(
    await call(IPC.action, { id: "item", action: "send", text: "final correction" }),
  ).toMatchObject({ ok: true });
  expect(f.controller.action).toHaveBeenCalledExactlyOnceWith("item", "send", "final correction");
  expect(await call(IPC.stop, { id: "listen", error: "arbitrary" })).toMatchObject({ ok: false });
  await call(IPC.stop, { id: "listen", error: "VOICE_MICROPHONE" });
  expect(f.controller.stopFor).toHaveBeenCalledWith(17, "listen", "VOICE_MICROPHONE");
});
it("rejects invalid edit text and unsupported actions before invoking the controller", async () => {
  for (const request of [
    { id: "item", action: "edit", text: 123 },
    { id: "item", action: "discard", text: "not an edit" },
    { id: "item", action: "submit", text: "not supported" },
    { id: "", action: "send" },
    { action: "edit", text: "no item" },
  ])
    expect(await f.handlers.get(IPC.action)?.(event(), request)).toMatchObject({ ok: false });
  expect(f.controller.action).not.toHaveBeenCalled();
  for (const action of ["edit", "save", "interrupt"])
    expect(
      await f.handlers.get(IPC.action)?.(event(), { id: "item", action, text: "corrected" }),
    ).toMatchObject({ ok: true });
  expect(f.controller.action).toHaveBeenCalledTimes(3);
});
