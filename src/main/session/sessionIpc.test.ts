import { describe, expect, it, vi } from "vitest";
import { AUTH_IPC, SESSION_IPC } from "../../shared/ipc";

const fixture = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, req: unknown) => unknown>(),
  contents: { mainFrame: {} },
  reveal: vi.fn(),
  prompt: vi.fn(),
  staticCommands: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (key: string, handler: (event: unknown, req: unknown) => unknown) =>
      fixture.handlers.set(key, handler),
  },
}));
vi.mock("../window/createMainWindow", () => ({
  getMainWindow: () => ({ webContents: fixture.contents, isDestroyed: () => false }),
}));
vi.mock("./piCredentials", () => ({ revealCredentialApiKey: fixture.reveal }));
vi.mock("./disposeIdleSession", () => ({}));
vi.mock("./piSession", () => ({ promptSession: fixture.prompt }));
vi.mock("./runtimeCoordinator", () => ({
  assertNoModeTransition: vi.fn(),
  isRuntimeReady: () => false,
}));
vi.mock("./staticSlashCommands", () => ({ listStaticSlashCommands: fixture.staticCommands }));

import { registerSessionIpc } from "./sessionIpc";

it("cold command reads only scan for the trusted main frame and never prepare a Runtime", async () => {
  registerSessionIpc();
  const get = fixture.handlers.get(SESSION_IPC.getStaticCommands);
  const event = { sender: fixture.contents, senderFrame: fixture.contents.mainFrame };
  fixture.staticCommands.mockReturnValueOnce([{ name: "review", source: "prompt" }]);
  expect(await get?.(event, { cwd: "D:/project" })).toEqual({
    ok: true,
    data: [{ name: "review", source: "prompt" }],
  });
  expect(fixture.staticCommands).toHaveBeenCalledExactlyOnceWith("D:/project");
  expect(await get?.({ ...event, senderFrame: {} }, { cwd: "D:/project" })).toEqual({
    ok: false,
    error: "UNTRUSTED_SENDER",
  });
  expect(await get?.(event, { cwd: 42 })).toEqual({
    ok: false,
    error: "Invalid command directory",
  });
  expect(fixture.staticCommands).toHaveBeenCalledTimes(1);
});

describe("AUTH_IPC.revealApiKey", () => {
  it("仅允许主窗口顶层 frame 按凭据 id 查看，拒绝时不读取明文", () => {
    registerSessionIpc();
    const reveal = fixture.handlers.get(AUTH_IPC.revealApiKey);
    const event = { sender: fixture.contents, senderFrame: fixture.contents.mainFrame };
    const request = { id: "local-id" };
    const denied = { ok: false, error: "UNTRUSTED_SENDER" };
    expect(reveal?.({ ...event, sender: {} }, request)).toEqual(denied);
    expect(reveal?.({ ...event, senderFrame: {} }, request)).toEqual(denied);
    expect(fixture.reveal).not.toHaveBeenCalled();
    fixture.reveal.mockReturnValueOnce("fixture-key");
    expect(reveal?.(event, request)).toEqual({ ok: true, data: "fixture-key" });
    expect(fixture.reveal).toHaveBeenCalledWith("local-id");
  });
});

it("only the trusted main frame receives local provenance, regardless of renderer supplied source", async () => {
  registerSessionIpc();
  const prompt = fixture.handlers.get(SESSION_IPC.prompt);
  fixture.prompt.mockResolvedValue("started");
  const request = { sessionId: "s", text: "task", source: "local" };
  const event = { sender: fixture.contents, senderFrame: fixture.contents.mainFrame };
  for (const sender of [event, { ...event, senderFrame: {} }, { sender: {}, senderFrame: {} }]) {
    await prompt?.(sender, request);
  }
  expect(fixture.prompt.mock.calls.map(([, , options]) => options.source)).toEqual([
    "local",
    "unknown",
    "unknown",
  ]);
});
