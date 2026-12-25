import fs from "node:fs";
import path from "node:path";
import { app, type WebContents } from "electron";
import type {
  BrowserPageMetadata,
  BrowserPickedElement,
  BrowserPickMode,
  BrowserStyleKey,
} from "../../shared/ipc";
import {
  assertBrowserDocumentCurrent,
  captureBrowserDocument,
  getBrowserNavigationVersion,
} from "./browserDocument";
import { sendCommand } from "./cdp";
import { resolveNodeId } from "./inspectorCdp";
import {
  buildTargetAtExpression,
  clearPickSelection,
  disablePickHitBinding,
  enablePickHitBinding,
  type HitPayload,
  installPickHighlight,
  PICK_HIT_BINDING,
  parsePickHit,
  removePickHighlight,
  selectAtSurfacePoint,
  setPickHighlightMode,
  toDocumentHitPoint,
} from "./pickHighlight";
import { isPickSource, pickPopups, watchPickPopups } from "./pickPopups";
import { forgetNestedPick, publishPickedNode } from "./pickTarget";

/**
 * CDP 拾取与截图（docs/design/05 §1.3、docs/design/06 §6.2）。
 *
 * 悬停视觉：圈选期页内装**临时**高亮层（粉色实线描边 + 左上角 chip + 盒模型色深
 * fill，见 `pickHighlight.ts`）——CDP `Overlay` 的 showInfo 角标形态锁死在 DevTools
 * 白底卡，画不出产品要的样式，故视觉自绘；命中点击仍回主进程走 CDP 采集。
 *
 * 06 的「无持久注入物」边界仍成立：高亮层与 `__pideskPickHit` binding 只在圈选
 * 子模式存活，退出拾取 / 切浏览 / 页面导航即拆除，不恢复 `__pideskPick__` 悬浮卡。
 * 拾取会话分两个子模式（§3.1）：圈选（高亮 on）与浏览（高亮 off）。
 */

const STYLE_KEYS: BrowserStyleKey[] = [
  "display",
  "position",
  "zIndex",
  "margin",
  "padding",
  "color",
  "backgroundColor",
  "fontSize",
  "fontWeight",
  "fontFamily",
  "lineHeight",
  "borderRadius",
  "border",
  "boxShadow",
  "overflow",
  "gap",
  "width",
  "height",
];

/** 元素截图在 bbox 外保留的余量（CSS px），对齐 docs/design/05 §6"含少量余量"。 */
const SHOT_MARGIN = 8;

interface CollectedInfo {
  inFrame: boolean;
  tag: string;
  id: string | null;
  classes: string | null;
  selector: string;
  outerHTML: string;
  text: string;
  rect: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number; dpr: number };
  visualViewport?: { x: number; y: number; width: number; height: number; scale: number };
  styles: Record<string, string>;
  role: string | null;
  name: string | null;
}

interface ResolveNodeResult {
  object: { objectId: string };
}

interface CallFunctionOnResult {
  result: { type: string; value?: unknown };
}

interface CaptureScreenshotResult {
  data: string;
}

interface LayoutMetricsResult {
  cssVisualViewport: { clientWidth: number; clientHeight: number };
}

/** CDP `DOM.getNodeForLocation` 返回体（协议字段是 backendNodeId，不是 backendDOMNodeId）。 */
interface NodeForLocationResult {
  backendNodeId: number;
}

interface EvaluateRemoteResult {
  result?: {
    type?: string;
    subtype?: string;
    objectId?: string;
    value?: unknown;
  };
}

interface DescribeNodeResult {
  node?: { backendNodeId?: number };
}

interface PickCallbacks {
  /** 元素采集完成（payload 含 nodeId / 截图 / 最近控制台错误）。 */
  onPicked: (element: BrowserPickedElement) => void;
  onNestedClosed?: () => void;
  /** 拾取会话状态变化（进入 / 退出 / 子模式切换，含主进程侧 ESC 触发的场景）。 */
  onPickState: (active: boolean, mode: BrowserPickMode) => void;
  /** 手机视口在原生视图中的显示比例；普通页面由 Chromium 的页面缩放决定。 */
  getEmulationScale?: (wc: WebContents) => number | null;
  /** 最近控制台错误（格式化后的单行摘要）。 */
  getRecentErrors: () => string[];
  /** 点选采集失败（用户可见提示；细节只进终端）。 */
  onPickError: (message: string) => void;
}

let callbacks: PickCallbacks | null = null;
/** 当前 debugger 事件绑定的 WebContents；多页面实例切换时需要换绑。 */
let boundWc: WebContents | null = null;
let pickActive = false;
let pickMode: BrowserPickMode = "select";
let pickSeq = 0;
let shotSeq = 0;
let pickGeneration = 0;
let lastHit = 0;
const installed = new WeakMap<WebContents, () => void>();
const popupDocuments = new WeakMap<WebContents, number>();
const ownedPopupDebuggers = new WeakSet<WebContents>();
let startVersion = 0;
let startingWc: WebContents | null = null;
const visualOperations = new WeakMap<WebContents, Promise<void>>();

function enqueueVisual(wc: WebContents, operation: () => Promise<void>): Promise<void> {
  const result = (visualOperations.get(wc) ?? Promise.resolve()).then(operation);
  visualOperations.set(
    wc,
    result.catch(() => {}),
  );
  return result;
}
let boundMessageHandler: ((event: Electron.Event, method: string, params: unknown) => void) | null =
  null;
let boundDetachHandler: (() => void) | null = null;

export function setPickCallbacks(next: PickCallbacks): void {
  callbacks = next;
}

export function isPickActive(): boolean {
  return pickActive;
}

export function getPickMode(): BrowserPickMode {
  return pickMode;
}

function send<T>(wc: WebContents, method: string, params?: Record<string, unknown>): Promise<T> {
  return sendCommand<T>(wc, method, params);
}

function emitState(): void {
  callbacks?.onPickState(pickActive, pickMode);
}

/** 挂 debugger；以目标 wc 自身的 isAttached 为准，支持多实例切换。 */
async function ensureAttached(wc: WebContents): Promise<void> {
  if (boundWc !== wc) bindDebugger(wc);
  if (!wc.debugger.isAttached()) {
    wc.debugger.attach();
  }
  await send(wc, "Page.enable");
}

function onDebuggerMessage(
  wc: WebContents,
  _event: Electron.Event,
  method: string,
  params: unknown,
): void {
  if (!isPickSource(boundWc, wc)) return;
  if (method === "DOM.documentUpdated") {
    invalidatePickForNavigation(wc);
    return;
  }
  if (method === "Runtime.bindingCalled" && installed.has(wc)) {
    const body = params as { name?: unknown; payload?: unknown };
    if (body.name !== PICK_HIT_BINDING) return;
    let parsed: unknown = body.payload;
    if (typeof parsed === "string") {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        return;
      }
    }
    const hit = parsePickHit(parsed);
    if (!hit) return;
    void handleHitRequested(wc, hit);
    return;
  }
}

/** 仅让当前页实际打开的子窗参与拾取，不切换页签或接管子窗导航。 */
export function registerPickPopups(
  owner: WebContents,
  key: (event: Electron.Event, input: Electron.Input) => void,
): void {
  watchPickPopups(owner, {
    key,
    ready: (wc) => void rearmPick(wc),
    message: onDebuggerMessage,
    detached: (wc) => {
      ownedPopupDebuggers.delete(wc);
      if (installed.has(wc)) void removePickHighlight(wc);
    },
    invalidated: (wc) => {
      popupDocuments.set(wc, (popupDocuments.get(wc) ?? 0) + 1);
      releaseMouse(wc);
      if (forgetNestedPick(wc) && boundWc === owner) callbacks?.onNestedClosed?.();
    },
  });
}

function onDebuggerDetach(wc: WebContents): void {
  if (boundWc !== wc) return;
  forgetNestedPick(wc);
  releaseMouse(wc);
  void stopPopups(wc);
  if (boundMessageHandler) wc.debugger.removeListener("message", boundMessageHandler);
  if (boundDetachHandler) wc.debugger.removeListener("detach", boundDetachHandler);
  // DevTools 抢占等场景的被动 detach：先尽量卸掉页内高亮，再对齐拾取状态
  boundWc = null;
  boundMessageHandler = null;
  boundDetachHandler = null;
  pickGeneration += 1;
  startVersion += 1;
  startingWc = null;
  if (pickActive) {
    pickActive = false;
    pickMode = "select";
    if (wc) {
      void removePickHighlight(wc).catch(() => {});
      void disablePickHitBinding(wc).catch(() => {});
    }
    emitState();
  }
}

function unbindDebugger(wc: WebContents | null): void {
  if (!wc || boundWc !== wc) return;
  try {
    if (boundMessageHandler) wc.debugger.removeListener("message", boundMessageHandler);
    if (boundDetachHandler) wc.debugger.removeListener("detach", boundDetachHandler);
    boundMessageHandler = null;
    boundDetachHandler = null;
    // 换绑只撤事件监听；旧页可能仍有串行样式清理，不能提前断开 CDP。
  } catch {
    // webContents 已销毁时忽略
  }
}

/** 创建 WebContentsView / 切换活跃实例时调用：把 CDP 事件流绑到当前实例。 */
export function bindDebugger(wc: WebContents): void {
  if (boundWc === wc) return;
  const previous = boundWc;
  if (previous && pickActive) {
    void stopPick(previous);
    emitState();
  }
  unbindDebugger(previous);
  pickGeneration += 1;
  startVersion += 1;
  startingWc = null;
  boundWc = wc;
  boundMessageHandler = (event, method, params) => onDebuggerMessage(wc, event, method, params);
  boundDetachHandler = () => onDebuggerDetach(wc);
  wc.debugger.on("message", boundMessageHandler);
  wc.debugger.on("detach", boundDetachHandler);
}

/** 页面文档导航会废止已开始但尚未完成的点选采集。 */
export function invalidatePickForNavigation(wc: WebContents): void {
  if (boundWc === wc) {
    releaseMouse(wc);
    forgetNestedPick(wc);
    pickGeneration += 1;
    startVersion += 1;
    startingWc = null;
  }
}

/**
 * 视口点 → backendNodeId。
 * 主路径与悬停高亮同一套 `targetAt`（穿 shadow DOM，必要时藏高亮层）；
 * 兜底走 CDP `DOM.getNodeForLocation`（文档坐标，协议 integer）。
 */
async function resolveBackendNodeIdAt(wc: WebContents, hit: HitPayload): Promise<number> {
  await send(wc, "DOM.enable");
  await send(wc, "Runtime.enable");

  const fromPage = await resolveViaTargetAt(wc, hit.x, hit.y).catch(() => null);
  if (fromPage !== null) return fromPage;

  // getNodeForLocation 要的是文档坐标：内部 DocumentToFrame 会再减一次 scroll
  const doc = toDocumentHitPoint(hit);
  const located = await send<NodeForLocationResult>(wc, "DOM.getNodeForLocation", {
    x: doc.x,
    y: doc.y,
    includeUserAgentShadowDOM: true,
  }).catch(() => null);
  if (typeof located?.backendNodeId === "number" && located.backendNodeId > 0) {
    return located.backendNodeId;
  }

  throw new Error("未命中页面元素");
}

/** 页内 `targetAt`（与悬停 deepTarget 同源）→ objectId → backendNodeId。 */
async function resolveViaTargetAt(
  wc: WebContents,
  viewportX: number,
  viewportY: number,
): Promise<number | null> {
  const evaluated = await send<EvaluateRemoteResult>(wc, "Runtime.evaluate", {
    expression: buildTargetAtExpression(viewportX, viewportY),
    returnByValue: false,
  });
  const objectId = evaluated.result?.objectId;
  if (!objectId || evaluated.result?.subtype === "null" || evaluated.result?.type === "undefined") {
    return null;
  }
  const described = await send<DescribeNodeResult>(wc, "DOM.describeNode", {
    objectId,
    depth: 0,
  });
  const backendNodeId = described.node?.backendNodeId;
  return typeof backendNodeId === "number" && backendNodeId > 0 ? backendNodeId : null;
}

async function handleHitRequested(wc: WebContents, hit: HitPayload): Promise<void> {
  const owner = boundWc;
  if (!owner || !pickActive || pickMode !== "select" || !isPickSource(owner, wc)) return;
  const generation = pickGeneration;
  const sequence = ++lastHit;
  const installedAtHit = installed.get(wc);
  const documentVersion = getBrowserNavigationVersion(wc);
  const isCurrent = (): boolean =>
    generation === pickGeneration &&
    sequence === lastHit &&
    pickActive &&
    pickMode === "select" &&
    boundWc === owner &&
    isPickSource(owner, wc) &&
    installed.get(wc) === installedAtHit &&
    documentVersion === getBrowserNavigationVersion(wc);
  try {
    const backendNodeId = await resolveBackendNodeIdAt(wc, hit);
    if (!isCurrent()) return;
    const { inFrame, ...element } = await collectElement(wc, backendNodeId);
    if (!isCurrent()) return;
    element.nodeId = publishPickedNode(owner, wc, element.nodeId, inFrame);
    for (const other of [owner, ...pickPopups(owner)]) {
      if (other !== wc && installed.has(other)) void clearPickSelection(other);
    }
    callbacks?.onPicked(element);
    // 06 §3.1：选中后**不暂停**圈选，高亮层保持武装以支持连续点选；
    // 需要滚页面时由用户切到「浏览」子模式。
  } catch (err) {
    if (isCurrent()) {
      console.warn("[browser] 元素采集失败", err);
      callbacks?.onPickError("元素采集失败，请重新点选");
      // 选中框保留（所见即所点，D6）；只确保 full 捕获仍在，不重装层
      await enablePickHitBinding(wc).catch(() => {});
    }
  }
}

/**
 * 武装圈选：装高亮层（full：hover + 选中）+ 点击回传 binding。
 * 会重建层并清空选中——只用于 startPick / 导航 rearm，不用于 select↔browse 切换。
 */
async function armInspectMode(wc: WebContents, assertCurrent: () => void): Promise<void> {
  assertCurrent();
  await send(wc, "DOM.enable");
  assertCurrent();
  await send(wc, "Runtime.enable");
  assertCurrent();
  if (wc !== boundWc) {
    await send(wc, "CSS.enable");
    assertCurrent();
  }
  await enablePickHitBinding(wc);
  assertCurrent();
  await installPickHighlight(wc);
  assertCurrent();
  captureMouse(wc);
}

function releaseMouse(wc: WebContents): void {
  installed.get(wc)?.();
  installed.delete(wc);
}

// 站点先注册的 window 捕获监听、原生 popover 的点外关闭以及跨源 iframe，
// 都可能先于页内 click 处理。只在圈选期截住原生按键，移动仍由页面合帧。
function captureMouse(wc: WebContents): void {
  releaseMouse(wc);
  const beforeMouse = (event: Electron.Event, mouse: Electron.MouseInputEvent): void => {
    if (mouse.type !== "mouseDown" && mouse.type !== "mouseUp" && mouse.type !== "contextMenu")
      return;
    if (!pickActive || pickMode !== "select" || !isPickSource(boundWc, wc)) return;
    event.preventDefault();
    if (mouse.type !== "mouseDown" || mouse.button !== "left") return;
    const emulation = callbacks?.getEmulationScale?.(wc) ?? null;
    void selectAtSurfacePoint(wc, mouse.x, mouse.y, emulation).catch(() => {});
  };
  wc.on("before-mouse-event", beforeMouse);
  installed.set(wc, () => wc.removeListener("before-mouse-event", beforeMouse));
}

/** 浏览子模式：只留选中框，拆掉点击捕获，页面可交互。 */
async function enterBrowseVisual(wc: WebContents): Promise<void> {
  await setPickHighlightMode(wc, "selection-only");
  await disablePickHitBinding(wc);
}

/** 退出拾取：整层拆除（选中框一并消失）。 */
async function teardownPickVisual(wc: WebContents): Promise<void> {
  releaseMouse(wc);
  await removePickHighlight(wc);
  await disablePickHitBinding(wc);
}

async function stopPopups(owner: WebContents): Promise<void> {
  await Promise.all(
    pickPopups(owner).map((wc) =>
      enqueueVisual(wc, async () => {
        if (wc.isDestroyed()) return;
        await teardownPickVisual(wc);
        if (!wc.isDestroyed() && ownedPopupDebuggers.delete(wc) && wc.debugger.isAttached()) {
          wc.debugger.detach();
        }
      }).catch(() => {}),
    ),
  );
}

/** 进入拾取会话（默认「圈选」子模式）。 */
export async function startPick(wc: WebContents): Promise<void> {
  if (boundWc !== wc) bindDebugger(wc);
  const version = ++startVersion;
  const documentVersion = getBrowserNavigationVersion(wc);
  pickGeneration += 1;
  startingWc = wc;
  const assertCurrent = (): void => {
    if (
      version !== startVersion ||
      boundWc !== wc ||
      wc.isDestroyed() ||
      documentVersion !== getBrowserNavigationVersion(wc)
    )
      throw new Error("页面或拾取状态已变更，请重新拾取元素");
  };
  try {
    await ensureAttached(wc);
    assertCurrent();
    await enqueueVisual(wc, async () => {
      assertCurrent();
      try {
        await armInspectMode(wc, assertCurrent);
      } catch (err) {
        // 同一 wc 的视觉写入串行：旧启动的收尾不会拆掉随后新启动的高亮层。
        await teardownPickVisual(wc).catch(() => {});
        throw err;
      }
      pickActive = true;
      pickMode = "select";
      emitState();
    });
    await Promise.all(pickPopups(wc).map(rearmPick));
    assertCurrent();
  } finally {
    if (version === startVersion) startingWc = null;
  }
}

/** 退出拾取会话（保留 debugger 与 Page 域供截图复用）。 */
export async function stopPick(wc: WebContents): Promise<void> {
  if (boundWc !== wc) return;
  pickGeneration += 1;
  startVersion += 1;
  const needsCleanup = pickActive || startingWc === wc;
  startingWc = null;
  if (!needsCleanup) return;
  pickActive = false;
  pickMode = "select";
  forgetNestedPick(wc);
  const stopped = stopPopups(wc);
  await enqueueVisual(wc, async () => {
    await teardownPickVisual(wc).catch((err) => {
      console.warn("[browser] 退出拾取时卸载高亮失败", err);
    });
    await send(wc, "DOM.disable").catch(() => {});
  });
  await stopped;
  if (boundWc === wc && !pickActive) emitState();
}

/**
 * 切换拾取子模式（docs/design/06 §3.1）。
 * 会话未开启时是空操作——模式开关只在面板的「拾取」tab 内出现。
 */
export async function setPickMode(wc: WebContents, mode: BrowserPickMode): Promise<void> {
  if (boundWc !== wc || !pickActive || mode === pickMode) return;
  const generation = ++pickGeneration;
  pickMode = mode;
  await Promise.all(
    [wc, ...pickPopups(wc)].map((source) => {
      if (mode === "select" && !installed.has(source)) return rearmPick(source);
      return enqueueVisual(source, async () => {
        if (source.isDestroyed() || !installed.has(source)) return;
        if (mode === "browse") return enterBrowseVisual(source);
        // 现有文档只切模式，保留选中框；浏览期间新开的弹窗才需安装。
        await enablePickHitBinding(source);
        await setPickHighlightMode(source, "full");
      }).catch((err) => console.warn("[browser] 切换拾取模式失败", err));
    }),
  );
  if (generation === pickGeneration) emitState();
}

/** 导航完成后拾取会话仍开启时重新武装（热重载/刷新后页内高亮层会消失）。 */
export async function rearmPick(wc: WebContents): Promise<void> {
  if (!pickActive || pickMode !== "select" || !isPickSource(boundWc, wc)) return;
  const generation = pickGeneration;
  const version = getBrowserNavigationVersion(wc);
  const popupVersion = popupDocuments.get(wc);
  const assertCurrent = (): void => {
    if (
      generation !== pickGeneration ||
      !pickActive ||
      !isPickSource(boundWc, wc) ||
      popupVersion !== popupDocuments.get(wc) ||
      version !== getBrowserNavigationVersion(wc)
    )
      throw new Error("拾取状态已变更");
  };
  try {
    await enqueueVisual(wc, async () => {
      assertCurrent();
      // dom-ready 和 did-finish-load 可以接连抵达，同一文档只装一次，避免清掉选中框。
      if (installed.has(wc)) return;
      if (wc !== boundWc && !wc.debugger.isAttached()) {
        wc.debugger.attach();
        ownedPopupDebuggers.add(wc);
      }
      try {
        await armInspectMode(wc, assertCurrent);
      } catch (err) {
        await teardownPickVisual(wc).catch(() => {});
        throw err;
      }
    });
  } catch {
    // 页面尚不可注入时忽略，dom-ready 会再次触发
  }
}

export function detachDebugger(wc: WebContents): void {
  if (boundWc !== wc) return;
  releaseMouse(wc);
  forgetNestedPick(wc);
  if (pickActive) void stopPopups(wc);
  pickGeneration += 1;
  startVersion += 1;
  startingWc = null;
  unbindDebugger(wc);
  if (boundWc === wc) boundWc = null;
  try {
    if (wc.debugger.isAttached()) wc.debugger.detach();
  } catch {
    // 页面销毁时忽略。
  }
  pickActive = false;
  pickMode = "select";
}

// ---------------------------------------------------------------------------
// 元素信息采集
// ---------------------------------------------------------------------------

/** 在页面内执行的采集函数（CDP functionDeclaration，this 绑定为目标元素）。 */
const COLLECT_FN = `function collect() {
  const el = this;
  if (!el || el.nodeType !== 1 || !el.isConnected) return null;
  const document = el.ownerDocument;
  const view = document.defaultView;
  const surface = view.top;
  function uniqueSelector(node) {
    const parts = [];
    let current = node;
    let depth = 0;
    while (current && current.nodeType === 1 && depth < 8) {
      const tag = current.nodeName.toLowerCase();
      if (tag === "html") { parts.unshift(tag); break; }
      if (current.id) {
        const idSelector = "#" + CSS.escape(current.id);
        if (document.querySelectorAll(idSelector).length === 1) {
          parts.unshift(idSelector);
          break;
        }
      }
      let selector = tag;
      const classValue = typeof current.className === "string" ? current.className.trim() : "";
      if (classValue) {
        const classSelector = tag + "." + classValue.split(/\\s+/).map(function (c) { return CSS.escape(c); }).join(".");
        // 类选择器全文档唯一时直接命中（对齐 DevTools copySelector 心智）
        try {
          if (document.querySelectorAll(classSelector).length === 1) {
            parts.unshift(classSelector);
            break;
          }
        } catch (e) { /* 非法类名字符时回退 tag 链 */ }
        selector += "." + classValue.split(/\\s+/).map(function (c) { return CSS.escape(c); }).join(".");
      }
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.prototype.filter.call(parent.children, function (c) {
          return c.nodeName === current.nodeName;
        });
        if (siblings.length > 1) {
          selector += ":nth-of-type(" + (Array.prototype.indexOf.call(siblings, current) + 1) + ")";
        }
      }
      parts.unshift(selector);
      current = parent;
      depth += 1;
    }
    const selector = parts.join(" > ");
    try {
      const matches = document.querySelectorAll(selector);
      return matches.length === 1 && matches[0] === node ? selector : "";
    } catch (e) { return ""; }
  }
  const rect = el.getBoundingClientRect();
  const frameBox = view !== surface ? surface.__pideskPickHighlight__?.boxOf(el) : null;
  const cs = view.getComputedStyle(el);
  const keys = ${JSON.stringify(STYLE_KEYS)};
  const styles = {};
  for (const key of keys) { styles[key] = cs[key]; }
  let role = null;
  let name = null;
  try { role = el.computedRole || null; name = el.computedName || null; } catch (e) { /* 旧内核无此属性 */ }
  const visual = surface.visualViewport;
  return {
    inFrame: view !== surface,
    tag: el.tagName.toLowerCase(),
    id: el.id || null,
    classes: typeof el.className === "string" ? el.className : null,
    selector: uniqueSelector(el),
    outerHTML: el.outerHTML,
    text: (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 300),
    rect: frameBox ? { x: frameBox.x, y: frameBox.y, width: frameBox.w, height: frameBox.h } : { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    viewport: { width: surface.innerWidth, height: surface.innerHeight, dpr: surface.devicePixelRatio },
    visualViewport: visual && {
      x: visual.offsetLeft, y: visual.offsetTop, width: visual.width, height: visual.height, scale: visual.scale
    },
    styles: styles,
    role: role,
    name: name
  };
}`;

async function collectElement(
  wc: WebContents,
  backendNodeId: number,
): Promise<BrowserPickedElement & { inFrame: boolean }> {
  await send(wc, "DOM.enable");
  await send(wc, "Runtime.enable"); // DOM.resolveNode 产出的 RemoteObject 需 Runtime 域
  const resolved = await send<ResolveNodeResult>(wc, "DOM.resolveNode", { backendNodeId });
  const objectId = resolved.object.objectId;
  const evaluated = await send<CallFunctionOnResult>(wc, "Runtime.callFunctionOn", {
    objectId,
    functionDeclaration: COLLECT_FN,
    returnByValue: true,
  });
  const info = evaluated.result.value as CollectedInfo | null;
  if (!info) throw new Error("元素信息采集失败");
  // nodeId 是检查器（CSS.*）的唯一入口：转换失败不阻断托盘链路，只是检查器对该元素不可用
  const nodeId = await resolveNodeId(wc, backendNodeId);
  const screenshot = await captureElementScreenshot(wc, info);
  pickSeq += 1;
  return {
    inFrame: info.inFrame,
    id: `pick-${Date.now()}-${pickSeq}`,
    nodeId,
    url: wc.getURL(),
    at: Date.now(),
    tag: info.tag,
    id_attr: info.id,
    class_attr: info.classes,
    a11yRole: info.role,
    a11yName: info.name,
    selector: info.selector,
    outerHTML: info.outerHTML.slice(0, 4000),
    textSummary: info.text,
    rect: info.rect,
    viewport: { width: info.viewport.width, height: info.viewport.height },
    styles: info.styles,
    screenshot,
    consoleErrors: wc === boundWc ? (callbacks?.getRecentErrors() ?? []) : [],
  };
}

/**
 * 元素截图：bbox + 少量余量裁剪，超出视口部分收拢。
 *
 * 用 `capturePage(rect)` 而非 CDP `Page.captureScreenshot` 的裁剪截图：
 * 后者带 `clip` 时会让 WebContentsView 闪一帧空白（Windows 实测每次必现），
 * 用户点选元素时肉眼可见；capturePage 只拷当前合成帧，不触发视图尺寸变更。
 * rect 单位是 DIP：CSS px 需按页面缩放或手机视口的实际显示比例换算。
 */
async function captureElementScreenshot(
  wc: WebContents,
  info: CollectedInfo,
): Promise<BrowserPickedElement["screenshot"]> {
  const { rect, viewport } = info;
  // 手机模式下还要计入网页自身的初始缩放（例如没有 viewport meta 的页面）。
  const emulation = callbacks?.getEmulationScale?.(wc);
  const visual = emulation ? info.visualViewport : undefined;
  const left = rect.x - (visual?.x ?? 0);
  const top = rect.y - (visual?.y ?? 0);
  const x = Math.max(0, left - SHOT_MARGIN);
  const y = Math.max(0, top - SHOT_MARGIN);
  const width = Math.min(visual?.width ?? viewport.width, left + rect.width + SHOT_MARGIN) - x;
  const height = Math.min(visual?.height ?? viewport.height, top + rect.height + SHOT_MARGIN) - y;
  if (width < 1 || height < 1) return null;
  const zoom = emulation ? emulation * (visual?.scale ?? 1) : wc.getZoomFactor() || 1;
  try {
    let image = await wc.capturePage({
      x: Math.round(x * zoom),
      y: Math.round(y * zoom),
      width: Math.max(1, Math.round(width * zoom)),
      height: Math.max(1, Math.round(height * zoom)),
    });
    if (image.isEmpty()) return null;
    // capturePage 给设备像素；沿用旧 CDP 路径的 2x 上限，避免 3x 屏把截图撑大
    const cap = Math.min(1, 2 / (viewport.dpr || 1));
    if (cap < 1) {
      const size = image.getSize();
      image = image.resize({
        width: Math.max(1, Math.round(size.width * cap)),
        height: Math.max(1, Math.round(size.height * cap)),
        quality: "good",
      });
    }
    const base64 = image.toPNG().toString("base64");
    return { base64, path: savePng(base64, "element") };
  } catch (err) {
    console.warn("[browser] 元素截图失败", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// 截图落盘
// ---------------------------------------------------------------------------

/** PNG base64 落盘到 userData/browser-context；路径随上下文 payload 交给 pi 读取。 */
export function savePng(base64: string, kind: string): string {
  const dir = path.join(app.getPath("userData"), "browser-context");
  fs.mkdirSync(dir, { recursive: true });
  shotSeq += 1;
  const file = path.join(dir, `${kind}-${Date.now()}-${shotSeq}.png`);
  fs.writeFileSync(file, Buffer.from(base64, "base64"));
  return file;
}

/** 仅通过布局指标采集页面元信息，不捕获图片或写盘。 */
export async function readPageMetadata(wc: WebContents): Promise<BrowserPageMetadata> {
  const document = captureBrowserDocument(wc);
  await ensureAttached(wc);
  assertBrowserDocumentCurrent(document);
  const metrics = await send<LayoutMetricsResult>(wc, "Page.getLayoutMetrics");
  assertBrowserDocumentCurrent(document);
  const width = Math.round(metrics.cssVisualViewport?.clientWidth);
  const height = Math.round(metrics.cssVisualViewport?.clientHeight);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("页面视口尺寸不可用");
  }
  return { url: document.url, at: Date.now(), viewport: { width, height } };
}

/** 视口截图（P0-4 / P1-3）：不依赖拾取，仅确保 debugger 挂载后整屏捕获并附带视口尺寸。 */
export async function captureViewport(
  wc: WebContents,
): Promise<{ base64: string; width: number; height: number }> {
  const document = captureBrowserDocument(wc);
  await ensureAttached(wc);
  assertBrowserDocumentCurrent(document);
  const shot = await send<CaptureScreenshotResult>(wc, "Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  assertBrowserDocumentCurrent(document);
  const metrics = await send<LayoutMetricsResult>(wc, "Page.getLayoutMetrics");
  const width = Math.round(metrics.cssVisualViewport?.clientWidth);
  const height = Math.round(metrics.cssVisualViewport?.clientHeight);
  assertBrowserDocumentCurrent(document);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("页面视口尺寸不可用");
  }
  return { base64: shot.data, width, height };
}
