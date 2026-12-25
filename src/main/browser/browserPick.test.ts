import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isNestedBrowserNode } from "../../shared/browserLimits";
import type { BrowserPickedElement } from "../../shared/ipc";

const fakes = vi.hoisted(() => ({
  send: vi.fn(),
  resolveNodeId: vi.fn(async () => 5),
}));
vi.mock("electron", () => ({ app: { getPath: () => "." } }));
vi.mock("./cdp", () => ({ sendCommand: fakes.send }));
vi.mock("./inspectorCdp", () => ({ resolveNodeId: fakes.resolveNodeId }));
vi.mock("./pickHighlight", () => ({
  buildTargetAtExpression: () => "targetAt",
  clearPickSelection: vi.fn(async () => {}),
  disablePickHitBinding: vi.fn(async () => {}),
  enablePickHitBinding: vi.fn(async () => {}),
  installPickHighlight: vi.fn(async () => {}),
  PICK_HIT_BINDING: "pickHit",
  parsePickHit: (value: unknown) => value as { x: number; y: number },
  removePickHighlight: vi.fn(async () => {}),
  selectAtSurfacePoint: vi.fn(async () => {}),
  setPickHighlightMode: vi.fn(async () => {}),
  toDocumentHitPoint: (hit: { x: number; y: number }) => hit,
}));

import {
  bindDebugger,
  captureViewport,
  detachDebugger,
  invalidatePickForNavigation,
  isPickActive,
  readPageMetadata,
  registerPickPopups,
  setPickCallbacks,
  setPickMode,
  startPick,
  stopPick,
} from "./browserPick";
import {
  disablePickHitBinding,
  enablePickHitBinding,
  installPickHighlight,
  removePickHighlight,
  selectAtSurfacePoint,
} from "./pickHighlight";
import { resolveInspectorNode } from "./pickTarget";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function fakeWebContents(): {
  wc: WebContents;
  debugger: EventEmitter & { isAttached: () => boolean };
} {
  const emitter = new EventEmitter() as EventEmitter & { isAttached: () => boolean };
  let attached = false;
  Object.assign(emitter, {
    isAttached: () => attached,
    attach: () => {
      attached = true;
    },
    detach: () => {
      attached = false;
    },
  });
  const wc = Object.assign(new EventEmitter(), {
    debugger: emitter,
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    getURL: () => "https://example.test/",
    getZoomFactor: () => 1,
    capturePage: async () => ({ isEmpty: () => true }),
  }) as unknown as WebContents;
  return { wc, debugger: emitter };
}

const info = {
  tag: "button",
  id: "target",
  classes: "primary",
  selector: "button#target",
  outerHTML: '<button id="target">ok</button>',
  text: "ok",
  rect: { x: 1, y: 2, width: 20, height: 10 },
  viewport: { width: 800, height: 600, dpr: 1 },
  styles: {},
  role: null,
  name: null,
} satisfies Record<string, unknown>;

function emitHit(emitter: EventEmitter): void {
  emitter.emit("message", {}, "Runtime.bindingCalled", {
    name: "pickHit",
    payload: JSON.stringify({ x: 10, y: 20 }),
  });
}

function collectCalls(): Array<unknown[]> {
  return fakes.send.mock.calls.filter((call) => {
    const params = call[2] as { functionDeclaration?: string } | undefined;
    return (
      call[1] === "Runtime.callFunctionOn" && params?.functionDeclaration?.includes("collect()")
    );
  });
}

function defaultCdp(collected: unknown = info): void {
  fakes.send.mockReset();
  fakes.send.mockImplementation(async (_wc: WebContents, method: string) => {
    if (method === "Runtime.evaluate") return { result: { objectId: "target" } };
    if (method === "DOM.describeNode") return { node: { backendNodeId: 123 } };
    if (method === "DOM.resolveNode") return { object: { objectId: "target" } };
    if (method === "Runtime.callFunctionOn")
      return { result: { type: "object", value: collected } };
    return {};
  });
}

afterEach(() => {
  fakes.send.mockReset();
  vi.mocked(installPickHighlight).mockReset().mockResolvedValue();
  vi.mocked(enablePickHitBinding).mockReset().mockResolvedValue();
  vi.mocked(removePickHighlight).mockReset().mockResolvedValue();
  vi.mocked(disablePickHitBinding).mockReset().mockResolvedValue();
});

describe("browser picker async generation", () => {
  it("maps the selected element to the scaled phone surface, including the page's own scale", async () => {
    defaultCdp({
      ...info,
      rect: { x: 128, y: 148, width: 80, height: 40 },
      visualViewport: { x: 20, y: 40, width: 600, height: 900, scale: 0.5 },
    });
    const { wc, debugger: emitter } = fakeWebContents();
    const capture = vi.spyOn(wc, "capturePage");
    setPickCallbacks({
      onPicked: vi.fn(),
      onPickState: vi.fn(),
      onPickError: vi.fn(),
      getRecentErrors: () => [],
      getEmulationScale: () => 0.5,
    });
    await startPick(wc);
    emitHit(emitter);
    await vi.waitFor(() =>
      expect(capture).toHaveBeenCalledWith({ x: 25, y: 25, width: 24, height: 14 }),
    );
    await stopPick(wc);
    detachDebugger(wc);
  });

  it("does not publish a hit after stopPick", async () => {
    defaultCdp();
    const capture = deferred<{ result: { type: string; value: typeof info } }>();
    fakes.send.mockImplementation(
      async (_wc: WebContents, method: string, params?: Record<string, unknown>) => {
        if (
          method === "Runtime.callFunctionOn" &&
          String(params?.functionDeclaration).includes("collect()")
        ) {
          return capture.promise;
        }
        if (method === "Runtime.evaluate") return { result: { objectId: "target" } };
        if (method === "DOM.describeNode") return { node: { backendNodeId: 123 } };
        if (method === "DOM.resolveNode") return { object: { objectId: "target" } };
        return {};
      },
    );
    const { wc, debugger: debuggerEmitter } = fakeWebContents();
    const onPicked = vi.fn<(element: BrowserPickedElement) => void>();
    setPickCallbacks({
      onPicked,
      onPickState: vi.fn(),
      onPickError: vi.fn(),
      getRecentErrors: () => [],
    });
    await startPick(wc);
    emitHit(debuggerEmitter);
    await vi.waitFor(() => expect(collectCalls()).toHaveLength(1));

    await stopPick(wc);
    capture.resolve({ result: { type: "object", value: info } });
    await vi.waitFor(() => expect(fakes.send).toHaveBeenCalled());
    expect(onPicked).not.toHaveBeenCalled();
    detachDebugger(wc);
  });

  it("does not publish a hit from a document replaced during collection", async () => {
    defaultCdp();
    const capture = deferred<{ result: { type: string; value: typeof info } }>();
    fakes.send.mockImplementation(
      async (_wc: WebContents, method: string, params?: Record<string, unknown>) => {
        if (
          method === "Runtime.callFunctionOn" &&
          String(params?.functionDeclaration).includes("collect()")
        ) {
          return capture.promise;
        }
        if (method === "Runtime.evaluate") return { result: { objectId: "target" } };
        if (method === "DOM.describeNode") return { node: { backendNodeId: 123 } };
        if (method === "DOM.resolveNode") return { object: { objectId: "target" } };
        return {};
      },
    );
    const { wc, debugger: debuggerEmitter } = fakeWebContents();
    const onPicked = vi.fn<(element: BrowserPickedElement) => void>();
    setPickCallbacks({
      onPicked,
      onPickState: vi.fn(),
      onPickError: vi.fn(),
      getRecentErrors: () => [],
    });
    await startPick(wc);
    emitHit(debuggerEmitter);
    await vi.waitFor(() => expect(collectCalls()).toHaveLength(1));

    invalidatePickForNavigation(wc);
    capture.resolve({ result: { type: "object", value: info } });
    await vi.waitFor(() => expect(fakes.send).toHaveBeenCalled());
    expect(onPicked).not.toHaveBeenCalled();
    await stopPick(wc);
    detachDebugger(wc);
  });

  it("scopes popup hits and inspection handles to the current opener", async () => {
    defaultCdp();
    const owner = fakeWebContents();
    const popup = fakeWebContents();
    const background = fakeWebContents();
    const onPicked = vi.fn<(element: BrowserPickedElement) => void>();
    const onNestedClosed = vi.fn();
    setPickCallbacks({
      onPicked,
      onNestedClosed,
      onPickState: vi.fn(),
      onPickError: vi.fn(),
      getRecentErrors: () => [],
    });
    registerPickPopups(owner.wc, vi.fn());
    await startPick(owner.wc);
    owner.wc.emit("did-create-window", { webContents: popup.wc });
    await vi.waitFor(() => expect(installPickHighlight).toHaveBeenCalledWith(popup.wc));
    emitHit(background.debugger);
    emitHit(popup.debugger);
    await vi.waitFor(() => expect(onPicked).toHaveBeenCalledOnce());
    const handle = onPicked.mock.calls[0][0].nodeId;
    expect(isNestedBrowserNode(handle)).toBe(true);
    if (handle === null) throw new Error("Missing popup handle");
    const target = resolveInspectorNode(owner.wc, handle);
    expect(target).toMatchObject({ wc: popup.wc, nodeId: 5 });
    expect(() => resolveInspectorNode(background.wc, handle)).toThrow("已失效");

    popup.wc.emit("destroyed");
    expect(onNestedClosed).toHaveBeenCalledOnce();
    expect(() => resolveInspectorNode(owner.wc, handle)).toThrow("已失效");
    emitHit(popup.debugger);
    await stopPick(owner.wc);
    expect(onPicked).toHaveBeenCalledOnce();
    detachDebugger(owner.wc);
  });

  it("intercepts native mouse presses only in select mode and cleans up a live popup", async () => {
    defaultCdp();
    const owner = fakeWebContents();
    const popup = fakeWebContents();
    registerPickPopups(owner.wc, vi.fn());
    owner.wc.emit("did-create-window", { webContents: popup.wc });
    await startPick(owner.wc);
    const preventDefault = vi.fn();
    const mouse = { type: "mouseDown", button: "left", x: 12, y: 14 };
    popup.wc.emit("before-mouse-event", { preventDefault }, mouse);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(selectAtSurfacePoint).toHaveBeenCalledWith(popup.wc, 12, 14, null);

    await setPickMode(owner.wc, "browse");
    preventDefault.mockClear();
    popup.wc.emit("before-mouse-event", { preventDefault }, mouse);
    expect(preventDefault).not.toHaveBeenCalled();
    await stopPick(owner.wc);
    expect(removePickHighlight).toHaveBeenCalledWith(popup.wc);
    expect(popup.debugger.isAttached()).toBe(false);
    expect(popup.wc.listenerCount("before-mouse-event")).toBe(0);
    detachDebugger(owner.wc);
  });

  it("ignores detach of an unrelated background WebContents", async () => {
    defaultCdp();
    const active = fakeWebContents();
    const background = fakeWebContents();
    const onPickState = vi.fn();
    setPickCallbacks({
      onPicked: vi.fn(),
      onPickState,
      onPickError: vi.fn(),
      getRecentErrors: () => [],
    });
    bindDebugger(active.wc);
    await startPick(active.wc);
    const stateCallsBefore = onPickState.mock.calls.length;

    detachDebugger(background.wc);

    expect(isPickActive()).toBe(true);
    expect(active.debugger.isAttached()).toBe(true);
    expect(onPickState).toHaveBeenCalledTimes(stateCallsBefore);
    await stopPick(active.wc);
    detachDebugger(active.wc);
  });

  it.each(["Page.enable", "DOM.enable", "Runtime.enable"])(
    "cancels a start stopped during %s",
    async (method) => {
      defaultCdp();
      const blocked = deferred<Record<string, never>>();
      fakes.send.mockImplementation(async (_wc: WebContents, command: string) =>
        command === method ? blocked.promise : {},
      );
      const { wc } = fakeWebContents();
      const starting = startPick(wc);
      const rejected = expect(starting).rejects.toThrow("已变更");
      await vi.waitFor(() => expect(fakes.send).toHaveBeenCalledWith(wc, method, undefined));
      const stopping = stopPick(wc);
      blocked.resolve({});
      await Promise.all([rejected, stopping]);
      expect(isPickActive()).toBe(false);
      expect(installPickHighlight).not.toHaveBeenCalled();
      detachDebugger(wc);
    },
  );

  it("cancels a start when navigation occurs before Page.enable returns", async () => {
    defaultCdp();
    const blocked = deferred<Record<string, never>>();
    fakes.send.mockImplementation(async (_wc: WebContents, command: string) =>
      command === "Page.enable" ? blocked.promise : {},
    );
    const { wc } = fakeWebContents();
    const rejected = expect(startPick(wc)).rejects.toThrow("已变更");
    invalidatePickForNavigation(wc);
    blocked.resolve({});
    await rejected;
    expect(installPickHighlight).not.toHaveBeenCalled();
    expect(isPickActive()).toBe(false);
    detachDebugger(wc);
  });

  it("does not tear down the new page when an old install completes late", async () => {
    defaultCdp();
    const old = fakeWebContents();
    const next = fakeWebContents();
    const installed = deferred<void>();
    vi.mocked(installPickHighlight).mockImplementation(async (wc) => {
      if (wc === old.wc) await installed.promise;
    });
    const rejected = expect(startPick(old.wc)).rejects.toThrow("已变更");
    await vi.waitFor(() => expect(installPickHighlight).toHaveBeenCalledWith(old.wc));
    bindDebugger(next.wc);
    await startPick(next.wc);
    installed.resolve();
    await rejected;
    expect(removePickHighlight).not.toHaveBeenCalledWith(next.wc);
    expect(disablePickHitBinding).not.toHaveBeenCalledWith(next.wc);
    expect(isPickActive()).toBe(true);
    await stopPick(next.wc);
    detachDebugger(next.wc);
  });

  it("serializes a cancelled install before a new start in the same page", async () => {
    defaultCdp();
    const { wc } = fakeWebContents();
    const installed = deferred<void>();
    vi.mocked(installPickHighlight).mockImplementationOnce(() => installed.promise);
    const rejected = expect(startPick(wc)).rejects.toThrow("已变更");
    await vi.waitFor(() => expect(installPickHighlight).toHaveBeenCalledTimes(1));
    const stopping = stopPick(wc);
    const next = startPick(wc);
    installed.resolve();
    await Promise.all([rejected, stopping, next]);
    expect(isPickActive()).toBe(true);
    expect(installPickHighlight).toHaveBeenCalledTimes(2);
    const lastRemoval = vi.mocked(removePickHighlight).mock.invocationCallOrder.at(-1) ?? 0;
    expect(lastRemoval).toBeLessThan(
      vi.mocked(installPickHighlight).mock.invocationCallOrder.at(-1) ?? 0,
    );
    await stopPick(wc);
    detachDebugger(wc);
  });
});

describe("page captures", () => {
  it.each(["Page.captureScreenshot", "Page.getLayoutMetrics"])(
    "rejects a same-URL reload during %s",
    async (method) => {
      const { wc } = fakeWebContents();
      const blocked = deferred<unknown>();
      fakes.send.mockImplementation(async (_wc: WebContents, command: string) => {
        if (command === method) return blocked.promise;
        if (command === "Page.captureScreenshot") return { data: "image" };
        return {};
      });
      const rejected = expect(captureViewport(wc)).rejects.toThrow("页面已变更");
      await vi.waitFor(() =>
        expect(fakes.send.mock.calls.some((call) => call[0] === wc && call[1] === method)).toBe(
          true,
        ),
      );
      wc.emit("did-start-navigation", {}, wc.getURL(), false, true);
      blocked.resolve(
        method === "Page.captureScreenshot"
          ? { data: "image" }
          : { cssVisualViewport: { clientWidth: 800, clientHeight: 600 } },
      );
      await rejected;
      detachDebugger(wc);
    },
  );

  it("collects valid current metadata without taking a screenshot", async () => {
    const { wc } = fakeWebContents();
    fakes.send.mockResolvedValue({ cssVisualViewport: { clientWidth: 400, clientHeight: 300 } });
    const before = Date.now();
    const result = await readPageMetadata(wc);
    expect(result).toMatchObject({ url: wc.getURL(), viewport: { width: 400, height: 300 } });
    expect(result.at).toBeGreaterThanOrEqual(before);
    expect(result.at).toBeLessThanOrEqual(Date.now());
    expect(fakes.send.mock.calls.map((call) => call[1])).toEqual([
      "Page.enable",
      "Page.getLayoutMetrics",
    ]);
    detachDebugger(wc);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid metadata dimensions: %s",
    async (width) => {
      const { wc } = fakeWebContents();
      fakes.send.mockResolvedValue({
        cssVisualViewport: { clientWidth: width, clientHeight: 300 },
      });
      await expect(readPageMetadata(wc)).rejects.toThrow("尺寸不可用");
      detachDebugger(wc);
    },
  );

  it("rejects metadata when its document changes while reading metrics", async () => {
    const { wc } = fakeWebContents();
    const metrics = deferred<unknown>();
    fakes.send.mockImplementation(async (_wc: WebContents, command: string) =>
      command === "Page.getLayoutMetrics" ? metrics.promise : {},
    );
    const rejected = expect(readPageMetadata(wc)).rejects.toThrow("页面已变更");
    await vi.waitFor(() =>
      expect(fakes.send).toHaveBeenCalledWith(wc, "Page.getLayoutMetrics", undefined),
    );
    wc.debugger.emit("message", {}, "DOM.documentUpdated", {});
    metrics.resolve({ cssVisualViewport: { clientWidth: 400, clientHeight: 300 } });
    await rejected;
    detachDebugger(wc);
  });
});
