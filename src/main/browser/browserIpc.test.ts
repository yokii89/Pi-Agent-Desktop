import { beforeEach, describe, expect, it, vi } from "vitest";
import { BROWSER_IPC } from "../../shared/ipc";

const f = vi.hoisted(() => ({
  handle: vi.fn(),
  metadata: vi.fn(),
  respond: vi.fn(),
  sender: { mainFrame: {} },
}));
vi.mock("../window/createMainWindow", () => ({
  getMainWindow: () => ({ isDestroyed: () => false, webContents: f.sender }),
}));
vi.mock("electron", () => ({ ipcMain: { handle: f.handle } }));
vi.mock("./browserView", () => ({
  readBrowserPageMetadata: f.metadata,
  respondBrowserPermission: f.respond,
}));

import { registerBrowserIpc } from "./browserIpc";

beforeEach(() => {
  vi.clearAllMocks();
});

it("only accepts boolean decisions from the main window top frame", () => {
  registerBrowserIpc();
  const handler = f.handle.mock.calls.find(
    ([channel]) => channel === BROWSER_IPC.respondPermission,
  )?.[1];
  const event = { sender: f.sender, senderFrame: f.sender.mainFrame };
  expect(handler({ ...event, senderFrame: {} }, 1, true).ok).toBe(false);
  expect(handler({ ...event, sender: {} }, 1, true).ok).toBe(false);
  expect(handler(event, 1, "true").ok).toBe(false);
  expect(f.respond).not.toHaveBeenCalled();
  expect(handler(event, 1, false).ok).toBe(true);
  expect(f.respond).toHaveBeenCalledWith(1, false);
});

describe("browser metadata IPC", () => {
  function handler(): () => Promise<unknown> {
    registerBrowserIpc();
    const registered = f.handle.mock.calls.find(
      ([channel]) => channel === BROWSER_IPC.pageMetadata,
    );
    if (!registered) throw new Error("Missing metadata handler");
    return registered[1] as () => Promise<unknown>;
  }

  it("returns page metadata through the existing IPC envelope", async () => {
    const metadata = { url: "https://page.test/", at: 123, viewport: { width: 800, height: 600 } };
    f.metadata.mockResolvedValue(metadata);
    expect(await handler()()).toEqual({ ok: true, data: metadata });
  });

  it("returns a failure envelope if the page changed", async () => {
    f.metadata.mockRejectedValue(new Error("页面已变更"));
    expect(await handler()()).toEqual({ ok: false, error: "页面已变更" });
  });
});
