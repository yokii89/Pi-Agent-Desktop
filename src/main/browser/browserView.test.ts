import type { Session, WebContents } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserPushMessage } from "../../shared/ipc";
import { sanitizeRecentUrls } from "../settings/schema";
import { getSettings, updateSettings } from "../settings/settings";
import { getBrowserDocumentVersion } from "./browserDocument";

const f = vi.hoisted(() => ({
  send: vi.fn<(channel: string, message: BrowserPushMessage) => void>(),
  permissions: vi.fn<Session["setPermissionRequestHandler"]>(),
  checks: vi.fn<Session["setPermissionCheckHandler"]>(),
  contents: [] as WebContents[],
  bounds: vi.fn(),
  push: vi.fn<(message: BrowserPushMessage) => void>(),
  retire: vi.fn<(...args: unknown[]) => Promise<void>>(),
  clearRetired: vi.fn<(...args: unknown[]) => Promise<void>>(),
  capture: vi.fn(),
  metadata: vi.fn(),
  save: vi.fn(() => "image.png"),
  stopPick: vi.fn(async () => {}),
  reload: vi.fn(),
}));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  class View {
    webContents: WebContents;
    constructor() {
      let url = "";
      let destroyed = false;
      const contents = Object.assign(new EventEmitter(), {
        debugger: new EventEmitter(),
        enableDeviceEmulation: vi.fn(),
        disableDeviceEmulation: vi.fn(),
        getURL: () => url,
        getTitle: () => "test page",
        isDestroyed: () => destroyed,
        isLoading: () => false,
        isLoadingMainFrame: () => false,
        navigationHistory: { canGoBack: () => false, canGoForward: () => false },
        reload: () => f.reload(),
        loadURL: async (next: string) => {
          url = next;
        },
        close: () => {
          destroyed = true;
          contents.emit("destroyed");
        },
      });
      this.webContents = contents as unknown as WebContents;
      f.contents.push(this.webContents);
    }
    setBounds = f.bounds;
    setVisible() {}
  }
  return { app: {}, shell: {}, WebContentsView: View };
});
vi.mock("../settings/settings", () => ({
  getSettings: vi.fn(() => ({ browserRecentUrls: [] })),
  updateSettings: vi.fn(),
}));
vi.mock("../window/createMainWindow", () => ({
  getMainWindow: () => ({
    isVisible: () => true,
    isMinimized: () => false,
    isDestroyed: () => false,
    webContents: { getZoomFactor: () => 1, send: f.send, isDestroyed: () => false },
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
  }),
}));
vi.mock("../window/inspectorWindow", () => ({ broadcastBrowserOutput: f.push }));
vi.mock("./browserPolicy", () => ({
  getBrowserSession: () => ({
    on: vi.fn(),
    setPermissionRequestHandler: f.permissions,
    setPermissionCheckHandler: f.checks,
  }),
}));
vi.mock("./browserPick", () => ({
  bindDebugger: vi.fn(),
  registerPickPopups: vi.fn(),
  detachDebugger: vi.fn(),
  isPickActive: () => false,
  setPickCallbacks: vi.fn(),
  stopPick: f.stopPick,
  captureViewport: f.capture,
  invalidatePickForNavigation: vi.fn(),
  readPageMetadata: f.metadata,
  savePng: f.save,
}));
vi.mock("./inspector", () => ({
  bindInspector: vi.fn(),
  setInspectorCallbacks: vi.fn(),
  invalidateInspector: vi.fn(),
  stopInspectorSession: vi.fn(async () => {}),
}));
vi.mock("./inspectorEdit", () => ({
  retireStylePatches: f.retire,
  clearRetiredStylePatches: f.clearRetired,
  resetStylePatches: vi.fn(),
}));

import {
  captureBrowserScreenshot,
  closeBrowserInstance,
  createBrowserInstance,
  destroyBrowser,
  getBrowserPagesSnapshot,
  getBrowserUrl,
  navigateBrowser,
  readBrowserPageMetadata,
  reloadBrowserForReview,
  respondBrowserPermission,
  setActiveBrowserInstance,
  setBrowserBounds,
  setBrowserOverlaySuppressed,
  setBrowserViewport,
} from "./browserView";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

async function pages() {
  const a = createBrowserInstance();
  await navigateBrowser("https://a.test/");
  const b = createBrowserInstance();
  await navigateBrowser("https://b.test/");
  f.retire.mockClear();
  return { a, b };
}

function lastPages() {
  const message = f.push.mock.calls
    .map(([entry]) => entry)
    .filter((entry) => entry.type === "pagesChanged")
    .at(-1);
  if (message?.type !== "pagesChanged") throw new Error("Missing pagesChanged");
  return message.payload;
}

beforeEach(() => {
  destroyBrowser();
  vi.clearAllMocks();
  f.contents.length = 0;
  f.reload.mockReset();
  f.retire.mockResolvedValue();
  f.clearRetired.mockResolvedValue();
  f.capture.mockResolvedValue({ base64: "image", width: 800, height: 600 });
  f.metadata.mockResolvedValue({
    url: "https://b.test/",
    at: 1,
    viewport: { width: 800, height: 600 },
  });
});

describe("browser permissions", () => {
  async function setup() {
    setBrowserBounds({ x: 50, y: 20, width: 300, height: 700, visible: true });
    await pages();
    const [background, wc] = f.contents;
    const handler = f.permissions.mock.calls.at(-1)?.[0];
    const check = f.checks.mock.calls.at(-1)?.[0];
    if (!handler || !check) throw new Error("Missing permission handlers");
    function request(
      permission: Parameters<NonNullable<typeof handler>>[1],
      details: Partial<Electron.MediaAccessPermissionRequest> = {},
      page = wc,
    ) {
      const callback = vi.fn();
      handler?.(page, permission, callback, {
        isMainFrame: true,
        requestingUrl: page.getURL(),
        ...details,
      });
      return callback;
    }
    function prompt() {
      const msg = f.send.mock.calls.at(-1)?.[1];
      if (msg?.type !== "permission" || !msg.payload) throw new Error("Missing prompt");
      return msg.payload;
    }
    const allowed = (mediaType: "audio" | "video") =>
      check(wc, "media", wc.getURL(), { isMainFrame: true, mediaType });
    return { wc, background, request, allowed, prompt };
  }

  it("queues requests, ignores stale answers and checks only approved media", async () => {
    const { wc, request, prompt, allowed } = await setup();
    const audio = request("media", { mediaTypes: ["audio"] });
    const first = prompt();
    expect(first.origin).toBe("https://b.test");
    const location = request("geolocation");
    expect(prompt()).toEqual(first);
    expect(allowed("audio")).toBe(false);
    respondBrowserPermission(first.requestId, true);
    expect(audio).toHaveBeenCalledWith(true);
    expect(allowed("audio")).toBe(true);
    expect(allowed("video")).toBe(false);
    expect(prompt().label).not.toBe(first.label);
    respondBrowserPermission(first.requestId, true);
    expect(location).not.toHaveBeenCalled();
    respondBrowserPermission(prompt().requestId, false);
    expect(location).toHaveBeenCalledWith(false);
    wc.emit("did-navigate", {}, wc.getURL());
    expect(allowed("audio")).toBe(false);
  });

  it.each([
    "notifications",
    "clipboard-read",
    "fullscreen",
    "pointerLock",
    "display-capture",
  ] as const)("asks before granting %s", async (permission) => {
    const { request, prompt } = await setup();
    const callback = request(permission);
    expect(callback).not.toHaveBeenCalled();
    respondBrowserPermission(prompt().requestId, true);
    expect(callback).toHaveBeenCalledWith(true);
  });

  it("shows both origins for embedded requests and rejects invalid or hidden requests", async () => {
    const { background, request, prompt, allowed } = await setup();
    expect(request("notifications", {}, background)).toHaveBeenCalledWith(false);
    expect(request("notifications", { requestingUrl: "https://other.test/" })).toHaveBeenCalledWith(
      false,
    );
    expect(f.send).not.toHaveBeenCalled();
    const mixed = request("media", {
      isMainFrame: false,
      requestingUrl: "https://other.test/path",
      mediaTypes: ["audio", "video"],
    });
    expect(prompt()).toMatchObject({ origin: "https://other.test", embeddedIn: "https://b.test" });
    respondBrowserPermission(prompt().requestId, true);
    expect(mixed).toHaveBeenCalledWith(true);
    expect(allowed("audio")).toBe(false);
    const unknown = request("unknown");
    expect(prompt().canAllow).toBe(false);
    respondBrowserPermission(prompt().requestId, true);
    expect(unknown).toHaveBeenCalledWith(false);
  });

  it("recognizes Electron 41 display media without granting camera or microphone", async () => {
    const { request, prompt, allowed } = await setup();
    const capture = request("media", { mediaTypes: [] });
    const first = prompt();
    respondBrowserPermission(first.requestId, true);
    expect(capture).toHaveBeenCalledWith(true);
    expect(allowed("audio")).toBe(false);
    expect(allowed("video")).toBe(false);
    request("display-capture");
    expect(prompt().label).toEqual(first.label);
    respondBrowserPermission(prompt().requestId, false);
  });

  it("settles the entire queue once on reload or hide", async () => {
    const { wc, request, prompt } = await setup();
    const first = request("notifications");
    const second = request("clipboard-read");
    const id = prompt().requestId;
    wc.emit("did-navigate", {}, wc.getURL());
    respondBrowserPermission(id, true);
    expect(first).toHaveBeenCalledOnce();
    expect(first).toHaveBeenCalledWith(false);
    expect(second).toHaveBeenCalledWith(false);
    const camera = request("media", { mediaTypes: ["video"] });
    setBrowserBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
    expect(camera).toHaveBeenCalledWith(false);
  });
});

describe("browser recent addresses", () => {
  it("keeps local and external pages together beyond twenty addresses and moves revisits to the front", async () => {
    await pages();
    const [background, active] = f.contents;
    const recent = Array.from({ length: 20 }, (_, i) => ({
      url: `http://localhost:5173/${i}`,
      at: 20 - i,
    }));
    vi.mocked(getSettings).mockReturnValueOnce({ ...getSettings(), browserRecentUrls: recent });
    background.emit("did-navigate", {}, background.getURL());
    const page = { url: background.getURL(), at: expect.any(Number) };
    expect(updateSettings).toHaveBeenLastCalledWith({ browserRecentUrls: [page, ...recent] });

    const saved = [{ url: background.getURL(), at: 21 }, ...recent];
    vi.mocked(getSettings).mockReturnValueOnce({ ...getSettings(), browserRecentUrls: saved });
    active.emit("did-navigate", {}, recent[19].url);
    expect(updateSettings).toHaveBeenLastCalledWith({
      browserRecentUrls: [{ url: recent[19].url, at: expect.any(Number) }, ...saved.slice(0, -1)],
    });
  });

  it("records main-frame SPA routes but not titles, subframes or non-web pages", async () => {
    await pages();
    const wc = f.contents[1];
    const route = `${wc.getURL()}docs#intro`;
    wc.emit("did-navigate-in-page", {}, route, true);
    wc.emit("did-navigate-in-page", {}, "https://frame.test/", false);
    wc.emit("page-title-updated", {}, "new title");
    wc.emit("did-navigate", {}, "file:///D:/preview.html");
    wc.emit("did-navigate-in-page", {}, "file:///D:/preview.html#intro", true);
    expect(updateSettings).toHaveBeenCalledExactlyOnceWith({
      browserRecentUrls: [{ url: route, at: expect.any(Number) }],
    });
  });

  it("restores the newest occurrence of each web address in time order", () => {
    const local = { url: "http://127.0.0.1:3000/", at: 2 };
    const remote = { url: "https://example.test/", at: 3 };
    expect(
      sanitizeRecentUrls([local, remote, null, { url: "about:blank" }, { ...remote, at: 1 }]),
    ).toEqual([remote, local]);
  });
});

describe("browser viewport lifecycle", () => {
  const host = { x: 50, y: 20, width: 300, height: 700, visible: true };

  it("starts each page in follow-panel mode and distinguishes phones of the same width", async () => {
    setBrowserBounds(host);
    const a = getBrowserPagesSnapshot().activePageId;
    await navigateBrowser("https://a.test/");
    const first = f.contents[0];
    first.emit("did-navigate", {}, first.getURL());
    expect(first.enableDeviceEmulation).not.toHaveBeenCalled();
    setBrowserViewport(a, 375, 667);
    expect(first.enableDeviceEmulation).toHaveBeenCalledWith(
      expect.objectContaining({ viewSize: { width: 375, height: 667 } }),
    );
    setBrowserViewport(a, 375, 667);
    expect(first.enableDeviceEmulation).toHaveBeenCalledOnce();

    const b = createBrowserInstance();
    // 同一网址的新页签也不能继承另一页的尺寸。
    await navigateBrowser("https://a.test/");
    const second = f.contents[1];
    second.emit("did-navigate", {}, second.getURL());
    expect(second.enableDeviceEmulation).not.toHaveBeenCalled();
    expect(getBrowserPagesSnapshot()).toMatchObject({
      activePageId: b,
      pages: [
        { id: a, viewport: { width: 375, height: 667 } },
        { id: b, viewport: { width: null, height: null } },
      ],
    });
    setBrowserViewport(b, 375, 812);
    expect(second.enableDeviceEmulation).toHaveBeenLastCalledWith(
      expect.objectContaining({ viewSize: { width: 375, height: 812 } }),
    );
    await setActiveBrowserInstance(a);
    expect(first.enableDeviceEmulation).toHaveBeenCalledOnce();
    expect(lastPages().pages[0].viewport).toEqual({ width: 375, height: 667 });
  });

  it("waits for the first committed frame, reapplies after navigation and exits on width-only requests", async () => {
    setBrowserBounds(host);
    const id = getBrowserPagesSnapshot().activePageId;
    setBrowserViewport(id, 390, 844);
    await navigateBrowser("https://a.test/");
    const wc = f.contents[0];
    expect(wc.enableDeviceEmulation).not.toHaveBeenCalled();
    wc.emit("did-navigate", {}, wc.getURL());
    expect(wc.enableDeviceEmulation).toHaveBeenCalledWith(
      expect.objectContaining({
        screenPosition: "mobile",
        screenSize: { width: 390, height: 844 },
        viewSize: { width: 390, height: 844 },
      }),
    );
    setBrowserBounds({ ...host, x: 80 });
    expect(wc.enableDeviceEmulation).toHaveBeenCalledOnce();
    wc.emit("render-process-gone");
    setBrowserBounds({ ...host, width: 200 });
    expect(wc.enableDeviceEmulation).toHaveBeenCalledOnce();
    wc.emit("did-navigate", {}, wc.getURL());
    expect(wc.enableDeviceEmulation).toHaveBeenCalledTimes(2);
    setBrowserBounds({ ...host, width: 195 });
    expect(wc.enableDeviceEmulation).toHaveBeenLastCalledWith(
      expect.objectContaining({ scale: 0.5 }),
    );
    setBrowserViewport(id, 390);
    expect(wc.disableDeviceEmulation).toHaveBeenCalledOnce();
    expect(f.bounds).toHaveBeenLastCalledWith({ x: 50, y: 20, width: 195, height: 700 });
  });

  it("applies the final menu choice only when visible without overwriting other tabs", async () => {
    const { a, b } = await pages();
    setBrowserBounds(host);
    const [first, second] = f.contents;
    for (const wc of f.contents) wc.emit("did-navigate", {}, wc.getURL());
    setBrowserOverlaySuppressed(true, "moreMenu");
    setBrowserViewport(b, 375, 667);
    setBrowserViewport(b, 412, 915);
    expect(second.enableDeviceEmulation).not.toHaveBeenCalled();
    setBrowserOverlaySuppressed(false, "moreMenu");
    expect(second.enableDeviceEmulation).toHaveBeenCalledWith(
      expect.objectContaining({ viewSize: { width: 412, height: 915 } }),
    );
    expect(first.enableDeviceEmulation).not.toHaveBeenCalled();
    await setActiveBrowserInstance(a);
    expect(first.enableDeviceEmulation).not.toHaveBeenCalled();
    setBrowserViewport(a, 390, 844);
    setBrowserViewport(a, null);
    expect(first.disableDeviceEmulation).toHaveBeenCalledOnce();
    expect(second.disableDeviceEmulation).not.toHaveBeenCalled();
    await setActiveBrowserInstance(b);
    expect(second.disableDeviceEmulation).not.toHaveBeenCalled();
    expect(second.enableDeviceEmulation).toHaveBeenCalledOnce();
    expect(lastPages().pages.map((page) => page.viewport)).toEqual([
      { width: null, height: null },
      { width: 412, height: 915 },
    ]);
  });

  it("targets the original page even when its viewport request arrives after switching tabs", async () => {
    const { a, b } = await pages();
    setBrowserBounds(host);
    const [first, second] = f.contents;
    for (const wc of f.contents) wc.emit("did-navigate", {}, wc.getURL());
    setBrowserViewport(a, 390, 844);
    expect(first.enableDeviceEmulation).not.toHaveBeenCalled();
    expect(second.enableDeviceEmulation).not.toHaveBeenCalled();
    expect(lastPages().activePageId).toBe(b);
    await setActiveBrowserInstance(a);
    expect(first.enableDeviceEmulation).toHaveBeenCalledWith(
      expect.objectContaining({ viewSize: { width: 390, height: 844 } }),
    );
    closeBrowserInstance(a);
    expect(() => setBrowserViewport(a, 375, 667)).toThrow("页面不存在");
    expect(() => setBrowserViewport("", 375, 667)).toThrow("页面不存在");
    expect(getBrowserPagesSnapshot()).toMatchObject({
      activePageId: b,
      pages: [{ id: b, viewport: { width: null, height: null } }],
    });
    expect(second.enableDeviceEmulation).not.toHaveBeenCalled();
  });

  it("preserves page sizes on navigation and active-page close but not for replacement tabs", async () => {
    const { a, b } = await pages();
    setBrowserBounds(host);
    for (const wc of f.contents) wc.emit("did-navigate", {}, wc.getURL());
    setBrowserViewport(a, 768);
    setBrowserViewport(b, 375, 812);
    await navigateBrowser("https://b.test/next");
    f.contents[1].emit("did-navigate", {}, f.contents[1].getURL());
    expect(f.contents[1].enableDeviceEmulation).toHaveBeenLastCalledWith(
      expect.objectContaining({ viewSize: { width: 375, height: 812 } }),
    );
    closeBrowserInstance(b);
    expect(lastPages()).toMatchObject({
      activePageId: a,
      pages: [{ id: a, viewport: { width: 768, height: null } }],
    });
    const c = createBrowserInstance();
    expect(lastPages().pages.find((page) => page.id === c)?.viewport).toEqual({
      width: null,
      height: null,
    });
    expect(updateSettings).not.toHaveBeenCalledWith(
      expect.objectContaining({ browserViewportWidth: expect.anything() }),
    );
  });
});

describe("browser instance switch ownership", () => {
  it("keeps the original active page when the pending target is closed", async () => {
    const { a, b } = await pages();
    const cleanup = deferred<void>();
    f.retire.mockReturnValueOnce(cleanup.promise);
    const rejected = expect(setActiveBrowserInstance(a)).rejects.toThrow("切换已失效");
    await vi.waitFor(() => expect(f.retire).toHaveBeenCalledTimes(1));
    closeBrowserInstance(a);
    cleanup.resolve();
    await rejected;
    expect(lastPages().activePageId).toBe(b);
    expect(lastPages().pages.map((page) => page.id)).toEqual([b]);
    expect(getBrowserUrl()).toBe("https://b.test/");
  });

  it("does not overwrite a synchronously created active page", async () => {
    const { a } = await pages();
    const cleanup = deferred<void>();
    f.retire.mockReturnValueOnce(cleanup.promise);
    const rejected = expect(setActiveBrowserInstance(a)).rejects.toThrow("切换已失效");
    await vi.waitFor(() => expect(f.retire).toHaveBeenCalledTimes(1));
    const c = createBrowserInstance();
    cleanup.resolve();
    await rejected;
    expect(lastPages().activePageId).toBe(c);
  });

  it("lets a subsequent request to remain on the active page cancel an old switch", async () => {
    const { a, b } = await pages();
    const cleanup = deferred<void>();
    f.retire.mockReturnValueOnce(cleanup.promise);
    const rejected = expect(setActiveBrowserInstance(a)).rejects.toThrow("切换已失效");
    await vi.waitFor(() => expect(f.retire).toHaveBeenCalledTimes(1));
    await setActiveBrowserInstance(b);
    cleanup.resolve();
    await rejected;
    expect(getBrowserUrl()).toBe("https://b.test/");
  });

  it("does not let an older switch overwrite a completed newer switch", async () => {
    const { a, b } = await pages();
    const c = createBrowserInstance();
    await navigateBrowser("https://c.test/");
    const cleanup = deferred<void>();
    f.retire.mockClear().mockReturnValueOnce(cleanup.promise);
    const rejected = expect(setActiveBrowserInstance(a)).rejects.toThrow("切换已失效");
    await vi.waitFor(() => expect(f.retire).toHaveBeenCalledTimes(1));
    await setActiveBrowserInstance(b);
    cleanup.resolve();
    await rejected;
    expect(lastPages().activePageId).toBe(b);
    expect(lastPages().activePageId).not.toBe(c);
  });

  it("rechecks a target closed during its own retired-sheet cleanup", async () => {
    const { a, b } = await pages();
    const cleanup = deferred<void>();
    f.clearRetired.mockReturnValueOnce(cleanup.promise);
    const rejected = expect(setActiveBrowserInstance(a)).rejects.toThrow("切换已失效");
    await vi.waitFor(() => expect(f.clearRetired).toHaveBeenCalledTimes(1));
    closeBrowserInstance(a);
    cleanup.resolve();
    await rejected;
    expect(lastPages().activePageId).toBe(b);
  });

  it("preserves the active page if real cleanup fails", async () => {
    const { a, b } = await pages();
    f.retire.mockRejectedValueOnce(new Error("write failed"));
    await expect(setActiveBrowserInstance(a)).rejects.toThrow("write failed");
    expect(lastPages().activePageId).toBe(b);
    expect(getBrowserUrl()).toBe("https://b.test/");
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("review reload identity", () => {
  function start(wc: WebContents): void {
    wc.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  }
  function finish(wc: WebContents): void {
    wc.emit("did-navigate", {}, wc.getURL());
    wc.emit("did-finish-load");
  }

  it("ignores old finish and loading:false until this reload starts", async () => {
    const { b } = await pages();
    const wc = f.contents[1];
    f.reload.mockImplementation(() => {
      wc.emit("did-finish-load");
      wc.emit("did-stop-loading");
    });
    const result = reloadBrowserForReview(b);
    await Promise.resolve();
    expect(f.capture).not.toHaveBeenCalled();
    start(wc);
    finish(wc);
    expect(await result).toMatchObject({ url: "https://b.test/", base64: "image" });
    expect(wc.listenerCount("did-finish-load")).toBe(0);
  });

  it("waits for the main-frame loading flag to clear after a successful finish", async () => {
    const { b } = await pages();
    const wc = f.contents[1];
    const loading = vi.spyOn(wc, "isLoadingMainFrame").mockReturnValue(false);
    const result = reloadBrowserForReview(b);
    loading.mockReturnValue(true);
    start(wc);
    finish(wc);
    await Promise.resolve();
    expect(f.capture).not.toHaveBeenCalled();
    loading.mockReturnValue(false);
    wc.emit("did-stop-loading");
    expect(await result).toMatchObject({ url: "https://b.test/", base64: "image" });
    expect(wc.listenerCount("did-finish-load")).toBe(0);
    expect(wc.listenerCount("did-stop-loading")).toBe(1);
  });

  it("rejects main-frame load failure even if a finish event follows", async () => {
    const { b } = await pages();
    const wc = f.contents[1];
    const rejected = expect(reloadBrowserForReview(b)).rejects.toThrow("页面刷新失败");
    start(wc);
    wc.emit("did-fail-load", {}, -105, "NAME_NOT_RESOLVED", wc.getURL(), true);
    wc.emit("did-finish-load");
    await rejected;
    expect(f.capture).not.toHaveBeenCalled();
  });

  it("rejects an instance switch before reload completion", async () => {
    const { a, b } = await pages();
    const rejected = expect(reloadBrowserForReview(b)).rejects.toThrow("页面已变更");
    start(f.contents[1]);
    await setActiveBrowserInstance(a);
    await rejected;
    expect(f.capture).not.toHaveBeenCalled();
  });

  it("rejects a second main-frame navigation but ignores subframe and inplace starts", async () => {
    const { b } = await pages();
    const wc = f.contents[1];
    const rejected = expect(reloadBrowserForReview(b)).rejects.toThrow("其他导航");
    start(wc);
    wc.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
    wc.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
    start(wc);
    await rejected;
    expect(f.capture).not.toHaveBeenCalled();
  });

  it("rejects additional navigation while the successful load is being captured", async () => {
    const { b } = await pages();
    const wc = f.contents[1];
    const capture = deferred<{ base64: string; width: number; height: number }>();
    f.capture.mockReturnValueOnce(capture.promise);
    const rejected = expect(reloadBrowserForReview(b)).rejects.toThrow("其他导航");
    start(wc);
    finish(wc);
    await vi.waitFor(() => expect(f.capture).toHaveBeenCalledTimes(1));
    start(wc);
    capture.resolve({ base64: "old", width: 800, height: 600 });
    await rejected;
    expect(f.save).not.toHaveBeenCalled();
  });

  it("rejects destruction and removes its listeners", async () => {
    const { b } = await pages();
    const wc = f.contents[1];
    // Document tracking is lazy and outlives one verification request.
    getBrowserDocumentVersion(wc);
    const previous = wc.listenerCount("did-start-navigation");
    const rejected = expect(reloadBrowserForReview(b)).rejects.toThrow("已关闭");
    start(wc);
    wc.close();
    await rejected;
    expect(wc.listenerCount("did-start-navigation")).toBe(previous);
    expect(wc.listenerCount("did-finish-load")).toBe(0);
  });

  it("times out instead of accepting an old finish", async () => {
    const { b } = await pages();
    vi.useFakeTimers();
    const rejected = expect(reloadBrowserForReview(b)).rejects.toThrow("超时");
    f.contents[1].emit("did-finish-load");
    await vi.advanceTimersByTimeAsync(15_000);
    await rejected;
    expect(f.capture).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not reload a background instance", async () => {
    const { a } = await pages();
    await expect(reloadBrowserForReview(a)).rejects.toThrow("页面已变更");
    expect(f.reload).not.toHaveBeenCalled();
  });
});

describe("capture and metadata instance ownership", () => {
  it("returns a coherent screenshot and writes it only after validation", async () => {
    await pages();
    expect(await captureBrowserScreenshot()).toMatchObject({
      url: "https://b.test/",
      width: 800,
      height: 600,
    });
    expect(f.save).toHaveBeenCalledWith("image", "viewport");
  });

  it("rejects a completed capture from a switched page without saving it", async () => {
    const { a } = await pages();
    const capture = deferred<{ base64: string; width: number; height: number }>();
    f.capture.mockReturnValueOnce(capture.promise);
    const rejected = expect(captureBrowserScreenshot()).rejects.toThrow("页面已变更");
    await setActiveBrowserInstance(a);
    capture.resolve({ base64: "old", width: 800, height: 600 });
    await rejected;
    expect(f.save).not.toHaveBeenCalled();
  });

  it("rejects a same-URL document replacement even if the capture helper returns", async () => {
    await pages();
    const capture = deferred<{ base64: string; width: number; height: number }>();
    f.capture.mockReturnValueOnce(capture.promise);
    const rejected = expect(captureBrowserScreenshot()).rejects.toThrow("页面已变更");
    f.contents[1].emit("did-navigate", {}, "https://b.test/");
    capture.resolve({ base64: "old", width: 800, height: 600 });
    await rejected;
    expect(f.save).not.toHaveBeenCalled();
  });

  it("reads current metadata without invoking image capture or save", async () => {
    await pages();
    expect(await readBrowserPageMetadata()).toMatchObject({
      url: "https://b.test/",
      viewport: { width: 800, height: 600 },
    });
    expect(f.capture).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
  });

  it("rejects metadata from a page switched away and back while waiting", async () => {
    const { a, b } = await pages();
    const metadata = deferred<unknown>();
    f.metadata.mockReturnValueOnce(metadata.promise);
    const rejected = expect(readBrowserPageMetadata()).rejects.toThrow("页面已变更");
    await setActiveBrowserInstance(a);
    await setActiveBrowserInstance(b);
    metadata.resolve({ url: "https://b.test/", at: 1, viewport: { width: 800, height: 600 } });
    await rejected;
  });
});
