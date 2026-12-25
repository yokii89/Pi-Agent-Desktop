import type { WebContents } from "electron";

interface DocumentState {
  version: number;
  navigationVersion: number;
}

const documents = new WeakMap<WebContents, DocumentState>();

function documentState(wc: WebContents): DocumentState {
  let state = documents.get(wc);
  if (!state) {
    state = { version: 0, navigationVersion: 0 };
    documents.set(wc, state);
    const tracked = state;
    wc.on("did-start-navigation", (details, _url, isInPlace, isMainFrame) => {
      const mainFrame = details.isMainFrame ?? isMainFrame;
      const sameDocument = details.isSameDocument ?? isInPlace;
      if (mainFrame && !sameDocument) tracked.navigationVersion += 1;
    });
    const replaced = (): void => {
      tracked.version += 1;
      tracked.navigationVersion += 1;
    };
    wc.on("did-navigate", replaced);
    wc.on("destroyed", replaced);
    // CDP 的 nodeId 映射随连接销毁，即使弹窗 URL 没变也必须重新请求文档。
    wc.debugger.on("detach", replaced);
    wc.debugger.on("message", (_event, method) => {
      if (method === "DOM.documentUpdated") replaced();
    });
  }
  return state;
}

/** 文档真正替换后旧样式表才可丢弃；导航开始但失败不能充当清理成功。 */
export function getBrowserDocumentVersion(wc: WebContents): number {
  return documentState(wc).version;
}

/** 导航刚开始就废止采集，覆盖尚未提交和同 URL 刷新。 */
export function getBrowserNavigationVersion(wc: WebContents): number {
  return documentState(wc).navigationVersion;
}

interface DocumentSnapshot {
  wc: WebContents;
  version: number;
  url: string;
}

/** 为异步截图固定文档和 URL，禁止在整页导航期间采集。 */
export function captureBrowserDocument(wc: WebContents): DocumentSnapshot {
  const snapshot = { wc, version: getBrowserNavigationVersion(wc), url: wc.getURL() };
  assertBrowserDocumentCurrent(snapshot);
  return snapshot;
}

/** 截图与尺寸必须仍属于采集开始时的文档。 */
export function assertBrowserDocumentCurrent(snapshot: DocumentSnapshot): void {
  const { wc, version, url } = snapshot;
  if (
    wc.isDestroyed() ||
    wc.isLoadingMainFrame() ||
    getBrowserNavigationVersion(wc) !== version ||
    wc.getURL() !== url
  ) {
    throw new Error("页面已变更，请重新截图或读取页面信息");
  }
}
