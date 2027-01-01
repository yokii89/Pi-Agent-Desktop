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
it("binds the local sender while exposing no text-based transcript or origin ingress", async () => {
  const call = (channel: string, request: unknown) => f.handlers.get(channel)?.(event(), request);
  await call(IPC.start, "session");
  expect(f.controller.start).toHaveBeenCalledWith(17, "session");
  expect(await call(IPC.start, { sessionId: "session", source: "local" })).toMatchObject({
    ok: false,
  });
  expect(await call(IPC.batch, { text: "forged", source: "local" })).toMatchObject({ ok: false });
  expect(await call(IPC.action, { id: "item", action: "send" })).toMatchObject({ ok: false });
  expect(await call(IPC.stop, { id: "listen", error: "arbitrary" })).toMatchObject({ ok: false });
  await call(IPC.stop, { id: "listen", error: "VOICE_MICROPHONE" });
  expect(f.controller.stopFor).toHaveBeenCalledWith(17, "listen", "VOICE_MICROPHONE");
});
