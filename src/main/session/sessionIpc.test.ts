import { describe, expect, it, vi } from "vitest";
import { AUTH_IPC } from "../../shared/ipc";

const fixture = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, req: unknown) => unknown>(),
  contents: { mainFrame: {} },
  reveal: vi.fn(),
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
vi.mock("./piSession", () => ({}));
vi.mock("./runtimeCoordinator", () => ({}));

import { registerSessionIpc } from "./sessionIpc";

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
