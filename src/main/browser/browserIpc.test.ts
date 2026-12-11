import { beforeEach, describe, expect, it, vi } from "vitest";
import { BROWSER_IPC } from "../../shared/ipc";

const f = vi.hoisted(() => ({ handle: vi.fn(), metadata: vi.fn() }));
vi.mock("electron", () => ({ ipcMain: { handle: f.handle } }));
vi.mock("./browserView", () => ({ readBrowserPageMetadata: f.metadata }));

import { registerBrowserIpc } from "./browserIpc";

beforeEach(() => {
  vi.clearAllMocks();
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
