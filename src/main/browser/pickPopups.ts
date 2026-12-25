import type { BrowserWindow, WebContents } from "electron";

interface PopupEvents {
  ready: (wc: WebContents) => void;
  invalidated: (wc: WebContents) => void;
  detached: (wc: WebContents) => void;
  message: (wc: WebContents, event: Electron.Event, method: string, params: unknown) => void;
  key: (event: Electron.Event, input: Electron.Input) => void;
}

const byOwner = new WeakMap<WebContents, Set<WebContents>>();

/** 仅从活跃页实际创建的窗口建立归属。共享浏览器分区不代表同一页签。 */
export function watchPickPopups(owner: WebContents, events: PopupEvents): void {
  if (byOwner.has(owner)) return;
  const children = new Set<WebContents>();
  byOwner.set(owner, children);
  const cleanups = new Set<() => void>();
  const created = (window: BrowserWindow): void => {
    const wc = window.webContents;
    if (wc.isDestroyed() || wc.session !== owner.session || children.has(wc)) return;
    children.add(wc);
    const ready = (): void => events.ready(wc);
    const invalidated = (): void => events.invalidated(wc);
    const message = (event: Electron.Event, method: string, params: unknown): void => {
      if (method === "DOM.documentUpdated") invalidated();
      else if (method === "Runtime.bindingCalled") events.message(wc, event, method, params);
    };
    const debug = wc.debugger;
    const detached = (): void => {
      events.detached(wc);
      invalidated();
    };
    const cleanup = (): void => {
      children.delete(wc);
      cleanups.delete(cleanup);
      wc.removeListener("did-create-window", created);
      wc.removeListener("before-input-event", events.key);
      wc.removeListener("dom-ready", ready);
      wc.removeListener("did-finish-load", ready);
      wc.removeListener("did-navigate", invalidated);
      wc.removeListener("destroyed", cleanup);
      debug.removeListener("message", message);
      debug.removeListener("detach", detached);
      invalidated();
    };
    cleanups.add(cleanup);
    wc.on("did-create-window", created);
    wc.on("before-input-event", events.key);
    wc.on("dom-ready", ready);
    // 首次导航的 DOM.documentUpdated 有时晚于 dom-ready，会作废正在安装的监听。
    wc.on("did-finish-load", ready);
    wc.on("did-navigate", invalidated);
    wc.once("destroyed", cleanup);
    debug.on("message", message);
    debug.on("detach", detached);
    if (wc.getURL() && !wc.isLoadingMainFrame()) ready();
  };
  owner.on("did-create-window", created);
  owner.once("destroyed", () => {
    for (const cleanup of cleanups) cleanup();
    byOwner.delete(owner);
  });
}

/** 取快照，避免异步清理途中增删窗口改变本次操作范围。 */
export function pickPopups(owner: WebContents): WebContents[] {
  return [...(byOwner.get(owner) ?? [])].filter((wc) => !wc.isDestroyed());
}

/** 只接受当前页或其仍存活的显式弹窗。 */
export function isPickSource(owner: WebContents | null, wc: WebContents): boolean {
  return !!owner && !wc.isDestroyed() && (owner === wc || byOwner.get(owner)?.has(wc) === true);
}
