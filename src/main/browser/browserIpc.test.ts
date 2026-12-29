import { beforeEach, describe, expect, it, vi } from "vitest";
import { BROWSER_IPC } from "../../shared/ipc";

const f = vi.hoisted(() => ({
  handle: vi.fn(),
  metadata: vi.fn(),
  respond: vi.fn(),
  viewport: vi.fn(),
  pages: vi.fn(),
  sender: { mainFrame: {} },
}));
vi.mock("../window/createMainWindow", () => ({
  getMainWindow: () => ({ isDestroyed: () => false, webContents: f.sender }),
}));
vi.mock("electron", () => ({ ipcMain: { handle: f.handle } }));
vi.mock("./browserView", () => ({
  readBrowserPageMetadata: f.metadata,
  respondBrowserPermission: f.respond,
  setBrowserViewport: f.viewport,
  ensureDefaultInstance: vi.fn(),
  getBrowserPagesSnapshot: f.pages,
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

describe("browser viewport IPC", () => {
  function handler() {
    registerBrowserIpc();
    const registered = f.handle.mock.calls.find(([channel]) => channel === BROWSER_IPC.setViewport);
    if (!registered) throw new Error("Missing viewport handler");
    return registered[1] as (event: unknown, request: unknown) => unknown;
  }

  it("passes the originating page id alongside its viewport", () => {
    expect(handler()({}, { id: "page-a", width: 375, height: 812 })).toEqual({
      ok: true,
      data: null,
    });
    expect(f.viewport).toHaveBeenCalledExactlyOnceWith("page-a", 375, 812);
  });

  it("returns a failure envelope for a closed target instead of falling back to the active page", () => {
    f.viewport.mockImplementationOnce(() => {
      throw new Error("浏览器页面不存在");
    });
    expect(handler()({}, { id: "closed", width: null })).toEqual({
      ok: false,
      error: "浏览器页面不存在",
    });
  });

  it("returns active-page identity and all page viewports in the same snapshot", () => {
    const snapshot = {
      activePageId: "b",
      pages: [
        { id: "a", url: "", title: "", started: false, viewport: { width: null, height: null } },
        { id: "b", url: "", title: "", started: false, viewport: { width: 375, height: 812 } },
      ],
    };
    f.pages.mockReturnValueOnce(snapshot);
    registerBrowserIpc();
    const registered = f.handle.mock.calls.find(
      ([channel]) => channel === BROWSER_IPC.listInstances,
    );
    if (!registered) throw new Error("Missing pages handler");
    expect(registered[1]()).toEqual({ ok: true, data: snapshot });
  });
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
