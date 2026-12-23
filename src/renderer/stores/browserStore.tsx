import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { MAX_BROWSER_INSTANCES } from "../../shared/browserLimits";
import { type BrowserViewport, normalizeBrowserViewport } from "../../shared/browserViewport";
import { t } from "../../shared/i18n";
import type {
  BrowserConsoleError,
  BrowserInstanceInfo,
  BrowserPickMode,
  BrowserRecentUrl,
  BrowserScreenshotResult,
  InspectorInvalidationReason,
} from "../../shared/ipc";
import {
  type BrowserContextItem,
  browserService,
  itemFromPickedElement,
  itemFromScreenshot,
  markBrowserTargetStale,
  screenshotItemFromElement,
  upsertBrowserContextItem,
} from "../services/browserService";
import { inspectorFloatService } from "../services/inspectorFloatService";
import { settingsService } from "../services/settingsService";
import { type BrowserReviewVersion, BrowserReviewVersions } from "./browserReviewVersions";
import { type ComposerDraftHandle, MAX_CHAT_ELEMENTS } from "./composerDrafts";
import { useUiStore } from "./uiStore";

/** 检查器浮窗渲染进程（docs/design/38）：加入对话须跨窗回主窗。 */
function isInspectorFloatSurface(): boolean {
  return document.documentElement.dataset.surface === "inspector";
}

/** 缩放区间与步进（与主进程 setBrowserZoom 的夹取一致）。 */
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 3;
export const ZOOM_STEP = 0.1;
export { MAX_BROWSER_INSTANCES };

/** 区域截图会话：整屏冻结帧 + 视口 CSS 尺寸，供渲染层框选后裁剪。 */
export interface RegionCaptureSession {
  base64: string;
  url: string;
  /** 视口 CSS 宽高（与冻结帧对应）。 */
  width: number;
  height: number;
}

interface BrowserState {
  /** 全部浏览器页面（页签）；导航状态字段只反映活跃页。 */
  pages: BrowserInstanceInfo[];
  /** 当前活跃页面 id。 */
  activePageId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** 拾取会话开关（主进程为事实源，pick 推送对齐）。 */
  pickActive: boolean;
  /** 拾取会话内的子模式：圈选（overlay on）/ 浏览（overlay off，06 §3.1）。 */
  pickMode: BrowserPickMode;
  /** 页面实例是否已创建（地址栏可见即 true，控制空态展示）。 */
  started: boolean;
  recentUrls: BrowserRecentUrl[];
  errors: BrowserConsoleError[];
  /**
   * 最近一次拾取的元素（检查器查看目标）。
   * Enter /「加入对话」后写入 chatElements，默认不附带截图。
   */
  lastPicked: BrowserContextItem | null;
  /** 已进入中央输入框的元素芯片（发送后清空）。 */
  chatElements: BrowserContextItem[];
  viewport: BrowserViewport;
  /** 页面缩放因子（1 = 100%），与主进程 setZoomFactor 对齐。 */
  zoomFactor: number;
  /** 区域截图会话；非 null 时页面视图被抑制，宿主区展示冻结帧供框选。 */
  regionCapture: RegionCaptureSession | null;
  /**
   * 浮层抑制期间的页面冻结帧（dataURL）。
   * 更多菜单等打开时主进程 capturePage，垫在宿主区避免露黑底。
   */
  overlayFreeze: string | null;
}

type BrowserAction =
  | { type: "setPages"; pages: BrowserInstanceInfo[]; activePageId: string }
  | { type: "pagesChanged"; pages: BrowserInstanceInfo[]; activePageId: string }
  | { type: "pageCreated"; page: BrowserInstanceInfo }
  | { type: "pageClosed"; id: string }
  | { type: "pageActivated"; id: string }
  | {
      type: "navigated";
      url: string;
      title: string;
      canGoBack: boolean;
      canGoForward: boolean;
      commit: boolean;
    }
  | { type: "loading"; loading: boolean }
  | { type: "favicon"; favicon: string | null }
  | { type: "started" }
  | { type: "pick"; active: boolean; mode: BrowserPickMode }
  | { type: "consoleError"; error: BrowserConsoleError }
  | { type: "clearErrors" }
  | { type: "setRecentUrls"; urls: BrowserRecentUrl[] }
  | { type: "inspectInvalidated"; reason: InspectorInvalidationReason }
  | { type: "picked"; item: BrowserContextItem }
  | { type: "chatAdd"; item: BrowserContextItem }
  | { type: "chatAddFromLastPicked" }
  | { type: "chatRemove"; id: string }
  | { type: "chatClear" }
  | { type: "setViewport"; viewport: BrowserViewport }
  | { type: "setZoom"; factor: number }
  | { type: "regionCaptureStart"; session: RegionCaptureSession }
  | { type: "regionCaptureEnd" }
  | { type: "setOverlayFreeze"; freeze: string | null };

const initialState: BrowserState = {
  pages: [],
  activePageId: "",
  url: "",
  title: "",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  pickActive: false,
  pickMode: "select",
  started: false,
  recentUrls: [],
  errors: [],
  lastPicked: null,
  chatElements: [],
  viewport: { width: null, height: null },
  zoomFactor: 1,
  regionCapture: null,
  overlayFreeze: null,
};

function browserReducer(state: BrowserState, action: BrowserAction): BrowserState {
  switch (action.type) {
    case "setPages":
      return { ...state, pages: action.pages, activePageId: action.activePageId };
    case "pagesChanged": {
      // 主进程是页签真源（docs/design/63 §三 F3/F4）：列表每次按快照整体替换。
      // 只有「活跃页换了」才顺带对齐展示态——后台页导航也推这条，
      // 无条件清错误流/拾取态会把用户正在看的页擦掉。
      if (action.activePageId === state.activePageId) {
        return { ...state, pages: action.pages };
      }
      const active = action.pages.find((page) => page.id === action.activePageId) ?? null;
      return {
        ...state,
        pages: action.pages,
        activePageId: action.activePageId,
        // 按主进程快照对齐，否则链接点开的新页签会先闪一下上一页的地址
        url: active?.url ?? "",
        title: active?.title ?? "",
        started: Boolean(active?.started && active.url),
        lastPicked: markBrowserTargetStale(state.lastPicked),
      };
    }
    case "pageCreated": {
      // 乐观先落一帧；主进程随后推 pagesChanged，同 id 覆盖而不是再插一条
      const pages = state.pages.some((page) => page.id === action.page.id)
        ? state.pages.map((page) => (page.id === action.page.id ? action.page : page))
        : [...state.pages, action.page];
      return {
        ...state,
        pages,
        activePageId: action.page.id,
        // 新页未导航：活跃展示态清空，保留空态
        url: "",
        title: "",
        started: false,
        loading: false,
        canGoBack: false,
        canGoForward: false,
        pickActive: false,
        pickMode: "select",
        errors: [],
        lastPicked: markBrowserTargetStale(state.lastPicked),
      };
    }
    case "pageClosed": {
      const closedIndex = state.pages.findIndex((page) => page.id === action.id);
      const pages = state.pages.filter((page) => page.id !== action.id);
      // 与主进程 closeBrowserInstance 同构：优先原位置后的下一个，否则前一个
      const activePageId =
        state.activePageId === action.id
          ? (pages[closedIndex]?.id ?? pages[closedIndex - 1]?.id ?? pages[0]?.id ?? "")
          : state.activePageId;
      return {
        ...state,
        pages,
        activePageId,
        lastPicked:
          state.activePageId === action.id
            ? markBrowserTargetStale(state.lastPicked)
            : state.lastPicked,
      };
    }
    case "pageActivated":
      return {
        ...state,
        activePageId: action.id,
        // 切换页先清拾取与错误；导航态等主进程 setActive 后的推送对齐
        pickActive: false,
        pickMode: "select",
        errors: [],
        lastPicked:
          state.activePageId !== action.id
            ? markBrowserTargetStale(state.lastPicked)
            : state.lastPicked,
      };
    case "navigated": {
      const changed = action.url !== state.url || action.commit;
      const started = Boolean(action.url);
      const pages = state.pages.map((page) =>
        page.id === state.activePageId
          ? { ...page, url: action.url, title: action.title, started }
          : page,
      );
      return {
        ...state,
        pages,
        url: action.url,
        title: action.title,
        canGoBack: action.canGoBack,
        canGoForward: action.canGoForward,
        started,
        // 真实导航/刷新（含热重载整页刷新）后对话元素标记过期；页内路由不失效
        lastPicked:
          changed && state.lastPicked ? { ...state.lastPicked, stale: true } : state.lastPicked,
        chatElements: changed
          ? state.chatElements.map((item) => ({ ...item, stale: true }))
          : state.chatElements,
      };
    }
    case "loading":
      return { ...state, loading: action.loading };
    case "favicon": {
      const pages = state.pages.map((page) =>
        page.id === state.activePageId ? { ...page, favicon: action.favicon } : page,
      );
      return { ...state, pages };
    }
    case "started":
      return { ...state, started: true };
    case "pick":
      return { ...state, pickActive: action.active, pickMode: action.mode };
    case "consoleError":
      return { ...state, errors: [...state.errors.slice(-(50 - 1)), action.error] };
    case "clearErrors":
      return { ...state, errors: [] };
    case "setRecentUrls":
      return { ...state, recentUrls: action.urls };
    case "inspectInvalidated":
      return { ...state, lastPicked: markBrowserTargetStale(state.lastPicked) };
    case "picked":
      // 拾取只更新「当前选中」，不自动进对话 —— Enter /「加入对话」才确认
      return { ...state, lastPicked: action.item };
    case "chatAdd": {
      const chatElements = upsertBrowserContextItem(
        state.chatElements,
        action.item,
        state.activePageId,
        MAX_CHAT_ELEMENTS,
      );
      return chatElements === state.chatElements ? state : { ...state, chatElements };
    }
    case "chatAddFromLastPicked": {
      // 默认文本优先：进对话框的元素芯片不附带截图
      if (!state.lastPicked) return state;
      const { screenshot: _screenshot, ...rest } = state.lastPicked;
      const item = { ...rest, screenshot: null };
      if (state.chatElements.some((entry) => entry.id === item.id)) return state;
      const next = [...state.chatElements, { ...item, attached: true }];
      return { ...state, chatElements: next.slice(-MAX_CHAT_ELEMENTS) };
    }
    case "chatRemove":
      return { ...state, chatElements: state.chatElements.filter((item) => item.id !== action.id) };
    case "chatClear":
      return { ...state, chatElements: [] };
    case "setViewport":
      return { ...state, viewport: action.viewport };
    case "setZoom":
      return { ...state, zoomFactor: action.factor };
    case "regionCaptureStart":
      return { ...state, regionCapture: action.session };
    case "regionCaptureEnd":
      return { ...state, regionCapture: null };
    case "setOverlayFreeze":
      return { ...state, overlayFreeze: action.freeze };
    default:
      return state;
  }
}

export interface BrowserReviewSnapshot {
  pageId: string;
  item: BrowserContextItem;
}

export interface BrowserReviewTarget {
  pageId: string;
  isCurrent: () => boolean;
  addToDraft: (item: BrowserContextItem) => boolean;
  send: (prompt: string, item: BrowserContextItem) => Promise<boolean>;
  remember: (item: BrowserContextItem) => void;
}

interface BrowserStoreValue extends BrowserState {
  /** Last exported tryout stays available after a refresh or inspector tab switch. */
  styleReview: BrowserReviewSnapshot | null;
  readContextRevision: () => number;
  beginStyleReview: (allowReload?: boolean) => BrowserReviewTarget | null;
  /** 新建浏览器页面并切过去；达到上限或 IPC 失败时返回 null。 */
  createPage: () => Promise<string | null>;
  /** 关闭指定浏览器页面。 */
  closePage: (id: string) => Promise<void>;
  /** 切换活跃浏览器页面。 */
  setActivePage: (id: string) => Promise<void>;
  navigate: (input: string) => Promise<boolean>;
  /** 在侧栏浏览器中打开本地 HTML 文件；返回是否成功（调用方据此决定是否切 Tab）。 */
  openLocalFile: (filePath: string) => Promise<boolean>;
  reload: () => Promise<void>;
  back: () => void;
  forward: () => void;
  stop: () => void;
  openExternal: () => void;
  /** 十字准星按钮：进入/退出拾取会话（ESC 由主进程兜底并回推状态）。 */
  togglePick: () => void;
  /** 退出拾取会话（ESC 的「浏览 → 退出」那一层，06 §3.1）。 */
  exitPick: () => void;
  /** 拾取会话内的子模式切换（圈选 / 浏览）。 */
  setPickMode: (mode: BrowserPickMode) => void;
  /** 把最近拾取的元素作为截图芯片加入对话（兜底动作，默认不走）。 */
  addLastPickedScreenshot: () => void;
  /** Enter /「加入对话」：把最近拾取元素写入中央输入框芯片（默认无截图）。 */
  addLastPickedToChat: () => void;
  /** 直接加入对话（截图、区域截图等）。 */
  addChatElement: (item: BrowserContextItem) => void;
  /** 截取当前浏览器视口，用于附带试调后的画面。 */
  captureReviewScreenshot: () => Promise<BrowserScreenshotResult | null>;
  removeChatElement: (id: string) => void;
  /** 发送后清空对话芯片。 */
  clearChatElements: () => void;
  /** 视口截图并入对话（兜底输入）。 */
  captureViewportToChat: () => Promise<void>;
  /** 进入手动区域截图：冻结整屏并在宿主区展示选区 UI。 */
  startRegionCapture: () => Promise<void>;
  /** 退出区域截图（取消或完成后恢复页面视图）。 */
  endRegionCapture: () => void;
  /** 按 CSS 像素裁剪冻结帧并入对话。 */
  confirmRegionCapture: (clip: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => Promise<void>;
  /** 刷新并等待加载完成，返回清除临时覆盖后的视口截图。 */
  reloadAndCapture: (expectedPageId: string) => Promise<BrowserScreenshotResult | null>;
  /** 只传宽度时退出手机尺寸预设，null 恢复跟随面板。 */
  setViewport: (width: number | null, height?: number) => void;
  /** 忽略缓存强制刷新。 */
  forceReload: () => Promise<void>;
  /** 打开页面 DevTools（独立窗口）。 */
  openDevTools: () => Promise<void>;
  /** 步进缩放（delta 建议传 ±ZOOM_STEP，最终夹在 50%–300%）。 */
  stepZoom: (delta: number) => void;
  /** 浮层抑制冻结帧（更多菜单等打开时垫宿主区，避免露黑底）。 */
  setOverlayFreeze: (freeze: string | null) => void;
  clearCookies: () => Promise<void>;
  clearCache: () => Promise<void>;
  copyText: (text: string, what: string) => void;
}

const BrowserStoreContext = createContext<BrowserStoreValue | null>(null);

let screenshotSeq = 0;

/**
 * 按 CSS 像素裁剪 PNG base64。
 * 冻结帧可能是 device 像素，用 naturalWidth/cssWidth 换算后再 drawImage。
 */
async function cropBase64Png(
  base64: string,
  cssWidth: number,
  cssHeight: number,
  clip: { x: number; y: number; width: number; height: number },
): Promise<string> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("冻结帧解码失败"));
    img.src = `data:image/png;base64,${base64}`;
  });
  const scaleX = cssWidth > 0 ? img.naturalWidth / cssWidth : 1;
  const scaleY = cssHeight > 0 ? img.naturalHeight / cssHeight : 1;
  const sx = Math.max(0, Math.round(clip.x * scaleX));
  const sy = Math.max(0, Math.round(clip.y * scaleY));
  const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round(clip.width * scaleX)));
  const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round(clip.height * scaleY)));
  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建裁剪画布");
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  const dataUrl = canvas.toDataURL("image/png");
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

export interface BrowserReviewRequest {
  prompt: string;
  item: BrowserContextItem;
  consoleErrors: BrowserConsoleError[];
  isCurrent: () => boolean;
}

export interface BrowserComposerDraft {
  record: ComposerDraftHandle;
  elements: BrowserContextItem[];
  markStale: () => void;
  /** Send a browser review directly without consuming the user's unrelated text draft. */
  sendBrowserReview?: (request: BrowserReviewRequest) => Promise<boolean>;
}

/** Browser review replacement preserves the existing inline chip position. */
function addBrowserDraftItem(
  record: ComposerDraftHandle,
  item: BrowserContextItem,
  pageId: string,
): void {
  record.update((draft) => {
    const chatElements = upsertBrowserContextItem(
      draft.chatElements,
      item,
      pageId,
      MAX_CHAT_ELEMENTS,
    );
    if (chatElements === draft.chatElements) return draft;
    const alive = new Set(chatElements.map((entry) => entry.id));
    return {
      ...draft,
      chatElements,
      content: draft.content.filter((part) => part.kind !== "element" || alive.has(part.id)),
    };
  });
}

/** 浏览器面板状态；主窗引用归属会话草稿，独立检查器保留原有跨窗转发。 */
export function BrowserProvider({
  children,
  composerDraft,
}: {
  children: ReactNode;
  composerDraft?: BrowserComposerDraft;
}) {
  const [state, dispatchState] = useReducer(browserReducer, initialState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const composerDraftRef = useRef(composerDraft);
  composerDraftRef.current = composerDraft;
  const regionCaptureDraftRef = useRef<ComposerDraftHandle | undefined>(undefined);
  const reviewSnapshotsRef = useRef(new WeakMap<ComposerDraftHandle, BrowserReviewSnapshot>());
  const [reviewRevision, setReviewRevision] = useState(0);
  const pageRevisionRef = useRef(0);
  const reviewVersionsRef = useRef(new BrowserReviewVersions());
  const verificationRef = useRef<BrowserReviewVersion | null>(null);
  const contextRevisionRef = useRef(0);
  const dispatch = useCallback((action: BrowserAction): void => {
    const bridge = composerDraftRef.current;
    if (bridge) {
      if (action.type === "chatAdd") {
        addBrowserDraftItem(bridge.record, action.item, stateRef.current.activePageId);
        return;
      }
      if (action.type === "chatAddFromLastPicked") {
        const picked = stateRef.current.lastPicked;
        if (picked) bridge.record.addChatElement({ ...picked, screenshot: null });
        return;
      }
      if (action.type === "chatRemove") {
        bridge.record.removeChatElement(action.id);
        return;
      }
      if (action.type === "chatClear") {
        bridge.record.clearChatElements();
        return;
      }
      if (action.type === "navigated" && (action.commit || action.url !== stateRef.current.url)) {
        bridge.markStale();
      }
    }
    if (action.type === "navigated" && (action.commit || action.url !== stateRef.current.url)) {
      reviewVersionsRef.current.navigated(action.url);
      contextRevisionRef.current += 1;
    }
    if (action.type === "inspectInvalidated") {
      reviewVersionsRef.current.invalidate(action.reason);
      contextRevisionRef.current += 1;
    }
    if (action.type === "picked" || action.type === "setViewport" || action.type === "setZoom") {
      contextRevisionRef.current += 1;
    }
    const next = browserReducer(stateRef.current, action);
    if (next.activePageId !== stateRef.current.activePageId) {
      pageRevisionRef.current += 1;
      contextRevisionRef.current += 1;
    }
    stateRef.current = next;
    dispatchState(action);
  }, []);
  const { showToast, dispatch: uiDispatch } = useUiStore();
  const activePageIdRef = useRef("");
  // 同步 ref，供推送订阅闭包读取最新活跃页
  useEffect(() => {
    activePageIdRef.current = state.activePageId;
  }, [state.activePageId]);

  // 外网提示去重：同一 host 只提示一次
  const warnedHostsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    // 启动恢复最近 URL 与视口预设，并拉取浏览器页签列表
    settingsService.get().then((settings) => {
      if (!settings) return;
      dispatch({ type: "setRecentUrls", urls: settings.browserRecentUrls ?? [] });
      const viewport = normalizeBrowserViewport(
        settings.browserViewportWidth,
        settings.browserViewportHeight,
      );
      // 主进程首次显示时自行读取设置；检查器浮窗挂载不能把旧快照写回当前网页。
      dispatch({ type: "setViewport", viewport });
    });
    void browserService.listInstances().then((pages) => {
      if (pages.length === 0) return;
      dispatch({
        type: "setPages",
        pages,
        activePageId: pages[0]?.id ?? "",
      });
    });

    return browserService.subscribe((message) => {
      // 全局推送必须在「只认活跃 id」那道过滤之前处理：链接点开的新页签正是靠它进页签条，
      // 而此刻 ref 还指着旧页（docs/design/63 §四 P1）
      if (message.type === "pagesChanged") {
        activePageIdRef.current = message.payload.activePageId;
        dispatch({
          type: "pagesChanged",
          pages: message.payload.pages,
          activePageId: message.payload.activePageId,
        });
        return;
      }
      // 后台页也可能推送（加载中的旧页）；只处理当前活跃页的消息
      if (message.id !== activePageIdRef.current) return;
      switch (message.type) {
        case "navigated": {
          dispatch({
            type: "navigated",
            url: message.payload.url,
            title: message.payload.title,
            canGoBack: message.payload.canGoBack,
            canGoForward: message.payload.canGoForward,
            commit: message.payload.kind === "commit",
          });
          try {
            const host = new URL(message.payload.url).hostname;
            const isLocal =
              host === "localhost" ||
              host === "127.0.0.1" ||
              host === "::1" ||
              host.endsWith(".local") ||
              /^(\d{1,3}\.){3}\d{1,3}$/.test(host);
            if (!isLocal && !warnedHostsRef.current.has(host)) {
              warnedHostsRef.current.add(host);
              showToast(t("browser.toast.externalWarn"));
            }
          } catch {
            // URL 解析失败不阻断
          }
          break;
        }
        case "inspectInvalidated":
          dispatch({ type: "inspectInvalidated", reason: message.payload.reason });
          break;
        case "picked":
          dispatch({ type: "picked", item: itemFromPickedElement(message.payload) });
          break;
        case "pickConfirm": {
          // 页面 Enter 广播到双窗：芯片只落在主窗；浮窗 UI 的「加入对话」另走 chatAdd 意图
          if (isInspectorFloatSurface()) break;
          // 这里用函数式更新读最新 lastPicked（subscribe 闭包拿不到本次 reducer 后的 state）
          dispatch({ type: "chatAddFromLastPicked" });
          break;
        }
        case "console":
          dispatch({ type: "consoleError", error: message.payload });
          break;
        case "error":
          showToast(message.payload);
          break;
        case "loading":
          dispatch({ type: "loading", loading: message.payload });
          break;
        case "favicon":
          dispatch({ type: "favicon", favicon: message.payload });
          break;
        case "pick":
          dispatch({ type: "pick", active: message.payload.active, mode: message.payload.mode });
          break;
      }
    });
  }, [showToast, dispatch]);

  const createPage = useCallback(async (): Promise<string | null> => {
    if (state.pages.length >= MAX_BROWSER_INSTANCES) {
      showToast(t("browser.toast.maxInstances", { count: MAX_BROWSER_INSTANCES }));
      return null;
    }
    try {
      // createInstance 内部会 setActive，推送可能在返回前到达；先占 ref
      const pending = browserService.createInstance();
      // id 在 await 后才知道；用微任务窗口接受即将到来的推送（id 未知时先放行）
      // 简化：create 返回后再对齐 ref，pageCreated 已重置空白态，丢弃新建页的空 navigated 无影响
      const id = await pending;
      if (!id) {
        showToast(t("browser.toast.createFailed"));
        return null;
      }
      activePageIdRef.current = id;
      dispatch({
        type: "pageCreated",
        page: { id, url: "", title: "", started: false },
      });
      dispatch({ type: "loading", loading: false });
      dispatch({ type: "clearErrors" });
      dispatch({ type: "pick", active: false, mode: "select" });
      return id;
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("browser.toast.createFailed"));
      return null;
    }
  }, [state.pages.length, showToast, dispatch]);

  const closePage = useCallback(
    async (id: string): Promise<void> => {
      const closedIndex = state.pages.findIndex((page) => page.id === id);
      const remaining = state.pages.filter((page) => page.id !== id);
      // 与主进程 closeBrowserInstance 同构：优先原位置后的下一个，否则前一个
      const nextActive =
        state.activePageId === id
          ? (remaining[closedIndex]?.id ?? remaining[closedIndex - 1]?.id ?? remaining[0]?.id ?? "")
          : state.activePageId;
      // 关闭活跃页：先本地切到下一个，主进程推送的 navigated 才能写进正确页签
      if (nextActive && nextActive !== state.activePageId) {
        activePageIdRef.current = nextActive;
        dispatch({ type: "pageActivated", id: nextActive });
      }
      try {
        await browserService.closeInstance(id);
        dispatch({ type: "pageClosed", id });
      } catch (err) {
        activePageIdRef.current = state.activePageId;
        dispatch({ type: "pageActivated", id: state.activePageId });
        showToast(err instanceof Error ? err.message : t("browser.toast.closeFailed"));
      }
    },
    [state.pages, state.activePageId, showToast, dispatch],
  );

  const setActivePage = useCallback(
    async (id: string): Promise<void> => {
      if (!id || id === state.activePageId) return;
      const prevId = state.activePageId;
      // 先落本地 activePageId：主进程 setActive 的推送必须命中「已是新 id」的 reducer 状态
      activePageIdRef.current = id;
      dispatch({ type: "pageActivated", id });
      try {
        await browserService.setActiveInstance(id);
      } catch (err) {
        activePageIdRef.current = prevId;
        dispatch({ type: "pageActivated", id: prevId });
        showToast(err instanceof Error ? err.message : t("browser.toast.switchFailed"));
      }
    },
    [state.activePageId, showToast, dispatch],
  );

  const navigate = useCallback(
    async (input: string): Promise<boolean> => {
      try {
        await browserService.navigate(input);
        dispatch({ type: "started" });
        return true;
      } catch (err) {
        showToast(err instanceof Error ? err.message : t("browser.toast.navigateFailed"));
        return false;
      }
    },
    [showToast, dispatch],
  );

  /**
   * 在侧栏浏览器中打开本地 HTML 文件（文件面板 file:// 专用通道）。
   * 返回是否成功，供调用方决定是否切 Tab。首次使用时 store 还没有页签，
   * 主进程会静默建默认实例但推送会被订阅按 activePageId 丢弃——所以先
   * createPage 对齐 id，后续 navigated 推送才能写进地址栏。
   */
  const openLocalFile = useCallback(
    async (filePath: string): Promise<boolean> => {
      try {
        if (state.pages.length === 0) {
          const id = await createPage();
          if (!id) return false;
        }
        await browserService.openLocalFile(filePath);
        // 打开成功即带到浏览器 Tab：来源面板（文件预览）状态已跨 Tab 保活，可随时切回
        uiDispatch({ type: "setRightSidebar", open: true, tab: "browser" });
        return true;
      } catch (err) {
        showToast(err instanceof Error ? err.message : t("browser.toast.openLocalFailed"));
        return false;
      }
    },
    [state.pages.length, createPage, showToast, uiDispatch],
  );

  const reload = useCallback(async (): Promise<void> => {
    try {
      await browserService.reload();
    } catch {
      // 静默：未打开页面时无需刷新
    }
  }, []);

  const togglePick = useCallback((): void => {
    if (state.pickActive) {
      browserService.pickStop().catch(() => {});
      return;
    }
    browserService.pickStart().catch((err: unknown) => {
      showToast(err instanceof Error ? err.message : t("browser.toast.pickFailed"));
    });
  }, [state.pickActive, showToast]);

  const exitPick = useCallback((): void => {
    browserService.pickStop().catch(() => {});
  }, []);

  const setPickMode = useCallback(
    (mode: BrowserPickMode): void => {
      browserService.setPickMode(mode).catch((err: unknown) => {
        showToast(err instanceof Error ? err.message : t("browser.toast.pickModeFailed"));
      });
    },
    [showToast],
  );

  const addChatElement = useCallback(
    (item: BrowserContextItem): void => {
      dispatch({ type: "chatAdd", item });
    },
    [dispatch],
  );

  const addLastPickedToChat = useCallback((): void => {
    if (isInspectorFloatSurface()) {
      void inspectorFloatService.chatAdd();
      return;
    }
    dispatch({ type: "chatAddFromLastPicked" });
  }, [dispatch]);

  const beginStyleReview = useCallback(
    (allowReload = false): BrowserReviewTarget | null => {
      const bridge = composerDraftRef.current;
      const pageId = stateRef.current.activePageId;
      if (!bridge?.sendBrowserReview || !pageId) {
        showToast(t("browser.review.reviewUnavailable"));
        return null;
      }
      const revision = pageRevisionRef.current;
      const url = stateRef.current.url;
      const version = reviewVersionsRef.current.capture();
      if (allowReload) verificationRef.current = version;
      const isCurrent = (): boolean =>
        composerDraftRef.current?.record === bridge.record &&
        stateRef.current.activePageId === pageId &&
        stateRef.current.url === url &&
        pageRevisionRef.current === revision &&
        reviewVersionsRef.current.isCurrent(version);
      return {
        pageId,
        isCurrent,
        addToDraft: (item) => {
          if (!isCurrent()) return false;
          addBrowserDraftItem(bridge.record, item, pageId);
          return true;
        },
        send: (prompt, item) => {
          if (!isCurrent()) return Promise.resolve(false);
          return (
            bridge.sendBrowserReview?.({
              prompt,
              item,
              consoleErrors: stateRef.current.errors,
              isCurrent,
            }) ?? Promise.resolve(false)
          );
        },
        remember: (item) => {
          if (!isCurrent()) return;
          reviewSnapshotsRef.current.set(bridge.record, { pageId, item });
          setReviewRevision((value) => value + 1);
        },
      };
    },
    [showToast],
  );

  const captureReviewScreenshot = useCallback(async (): Promise<BrowserScreenshotResult | null> => {
    const shot = await browserService.screenshot();
    if (!shot) showToast(t("browser.review.captureFailed"));
    return shot;
  }, [showToast]);

  const addLastPickedScreenshot = useCallback((): void => {
    if (!state.lastPicked) return;
    dispatch({ type: "chatAdd", item: screenshotItemFromElement(state.lastPicked) });
  }, [state.lastPicked, dispatch]);

  const removeChatElement = useCallback(
    (id: string): void => {
      dispatch({ type: "chatRemove", id });
    },
    [dispatch],
  );

  const clearChatElements = useCallback((): void => {
    dispatch({ type: "chatClear" });
  }, [dispatch]);

  const captureViewportToChat = useCallback(async (): Promise<void> => {
    const draft = composerDraftRef.current?.record;
    const shot = await browserService.screenshot();
    if (!shot) {
      showToast(t("browser.toast.captureNoPage"));
      return;
    }
    screenshotSeq += 1;
    const item = itemFromScreenshot(shot, screenshotSeq);
    if (draft) draft.addChatElement(item);
    else dispatch({ type: "chatAdd", item });
  }, [dispatch, showToast]);

  const endRegionCapture = useCallback((): void => {
    void browserService.setOverlaySuppressed(false, "regionCapture");
    dispatch({ type: "regionCaptureEnd" });
    regionCaptureDraftRef.current = undefined;
  }, [dispatch]);

  const startRegionCapture = useCallback(async (): Promise<void> => {
    if (state.regionCapture) return;
    const draft = composerDraftRef.current?.record;
    // 拾取 overlay 与选区 UI 冲突，先退出拾取
    if (state.pickActive) browserService.pickStop().catch(() => {});
    const shot = await browserService.screenshot();
    if (!shot) {
      showToast(t("browser.toast.captureNoPage"));
      return;
    }
    // 冻结帧先落到宿主区，再藏原生视图，避免闪一帧底色
    regionCaptureDraftRef.current = draft;
    dispatch({
      type: "regionCaptureStart",
      session: {
        base64: shot.base64,
        url: shot.url,
        width: shot.width,
        height: shot.height,
      },
    });
    void browserService.setOverlaySuppressed(true, "regionCapture");
  }, [state.regionCapture, state.pickActive, showToast, dispatch]);

  const confirmRegionCapture = useCallback(
    async (clip: { x: number; y: number; width: number; height: number }): Promise<void> => {
      const session = state.regionCapture;
      const draft = regionCaptureDraftRef.current;
      if (!session) return;
      if (clip.width < 2 || clip.height < 2) {
        showToast(t("browser.toast.regionTooSmall"));
        return;
      }
      try {
        const cropped = await cropBase64Png(session.base64, session.width, session.height, clip);
        const path = await browserService.saveScreenshot(cropped);
        if (!path) {
          showToast(t("browser.toast.regionSaveFailed"));
          return;
        }
        screenshotSeq += 1;
        const item = itemFromScreenshot(
          {
            base64: cropped,
            path,
            url: session.url,
            width: Math.round(clip.width),
            height: Math.round(clip.height),
          },
          screenshotSeq,
        );
        if (draft) draft.addChatElement(item);
        else dispatch({ type: "chatAdd", item });
      } catch {
        showToast(t("browser.toast.regionFailed"));
      } finally {
        endRegionCapture();
      }
    },
    [state.regionCapture, showToast, endRegionCapture, dispatch],
  );

  const reloadAndCapture = useCallback(
    async (expectedPageId: string): Promise<BrowserScreenshotResult | null> => {
      if (
        !expectedPageId ||
        stateRef.current.activePageId !== expectedPageId ||
        !stateRef.current.url
      ) {
        showToast(t("browser.review.pageChanged"));
        return null;
      }
      const version = verificationRef.current;
      const finishExpectedReload = version
        ? reviewVersionsRef.current.expectReload(version, stateRef.current.url)
        : null;
      if (!version || !finishExpectedReload) return null;
      const url = stateRef.current.url;
      const pageRevision = pageRevisionRef.current;
      const record = composerDraftRef.current?.record;
      const isCurrent = (): boolean =>
        stateRef.current.activePageId === expectedPageId &&
        stateRef.current.url === url &&
        pageRevisionRef.current === pageRevision &&
        composerDraftRef.current?.record === record &&
        verificationRef.current === version &&
        reviewVersionsRef.current.isCurrent(version);
      try {
        if (!isCurrent()) {
          showToast(t("browser.review.pageChanged"));
          return null;
        }
        const shot = await browserService.reloadForReview(expectedPageId);
        if (!isCurrent() || shot.url !== url) {
          showToast(t("browser.review.pageChanged"));
          return null;
        }
        return shot;
      } catch {
        showToast(t("browser.toast.reloadFailed"));
        return null;
      } finally {
        finishExpectedReload();
        if (verificationRef.current === version) verificationRef.current = null;
      }
    },
    [showToast],
  );

  const setViewport = useCallback(
    (width: number | null, height?: number): void => {
      const viewport = normalizeBrowserViewport(width, height);
      dispatch({ type: "setViewport", viewport });
      browserService.setViewport(viewport);
      void settingsService.set({
        browserViewportWidth: viewport.width,
        browserViewportHeight: viewport.height,
      });
    },
    [dispatch],
  );

  const forceReload = useCallback(async (): Promise<void> => {
    try {
      await browserService.forceReload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("browser.toast.forceReloadFailed"));
    }
  }, [showToast]);

  const openDevTools = useCallback(async (): Promise<void> => {
    try {
      await browserService.openDevTools();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("browser.toast.devtoolsFailed"));
    }
  }, [showToast]);

  const stepZoom = useCallback(
    (delta: number): void => {
      const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, state.zoomFactor + delta));
      dispatch({ type: "setZoom", factor: next });
      browserService.setZoom(next);
    },
    [state.zoomFactor, dispatch],
  );

  const setOverlayFreeze = useCallback(
    (freeze: string | null): void => {
      dispatch({ type: "setOverlayFreeze", freeze });
    },
    [dispatch],
  );

  const clearCookies = useCallback(async (): Promise<void> => {
    try {
      await browserService.clearCookies();
      showToast(t("browser.toast.cookiesCleared"));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("browser.toast.clearCookiesFailed"));
    }
  }, [showToast]);

  const clearCache = useCallback(async (): Promise<void> => {
    try {
      await browserService.clearCache();
      showToast(t("browser.toast.cacheCleared"));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("browser.toast.clearCacheFailed"));
    }
  }, [showToast]);

  const copyText = useCallback(
    (text: string, what: string): void => {
      navigator.clipboard
        .writeText(text)
        .then(() => showToast(t("common.copiedWhat", { what })))
        .catch(() => showToast(t("common.copyFailed")));
    },
    [showToast],
  );

  const value = useMemo<BrowserStoreValue>(
    () => ({
      ...state,
      styleReview:
        (reviewRevision >= 0 && composerDraft
          ? reviewSnapshotsRef.current.get(composerDraft.record)
          : null) ?? null,
      readContextRevision: () => contextRevisionRef.current,
      beginStyleReview,
      chatElements: composerDraft?.elements ?? state.chatElements,
      createPage,
      closePage,
      setActivePage,
      navigate,
      openLocalFile,
      reload,
      back: () => browserService.back(),
      forward: () => browserService.forward(),
      stop: () => browserService.stop(),
      openExternal: () => {
        browserService
          .openExternal()
          .catch((err: unknown) =>
            showToast(err instanceof Error ? err.message : t("common.openFailed")),
          );
      },
      togglePick,
      exitPick,
      setPickMode,
      addLastPickedToChat,
      addLastPickedScreenshot,
      addChatElement,
      removeChatElement,
      clearChatElements,
      captureViewportToChat,
      startRegionCapture,
      endRegionCapture,
      confirmRegionCapture,
      reloadAndCapture,
      setViewport,
      forceReload,
      openDevTools,
      stepZoom,
      setOverlayFreeze,
      clearCookies,
      clearCache,
      copyText,
      captureReviewScreenshot,
    }),
    [
      state,
      composerDraft,
      reviewRevision,
      beginStyleReview,
      createPage,
      closePage,
      setActivePage,
      navigate,
      openLocalFile,
      reload,
      togglePick,
      exitPick,
      setPickMode,
      addLastPickedToChat,
      addLastPickedScreenshot,
      addChatElement,
      removeChatElement,
      clearChatElements,
      captureViewportToChat,
      startRegionCapture,
      endRegionCapture,
      confirmRegionCapture,
      reloadAndCapture,
      setViewport,
      forceReload,
      openDevTools,
      stepZoom,
      setOverlayFreeze,
      clearCookies,
      clearCache,
      copyText,
      captureReviewScreenshot,
      showToast,
    ],
  );

  return <BrowserStoreContext.Provider value={value}>{children}</BrowserStoreContext.Provider>;
}

export function useBrowserStore(): BrowserStoreValue {
  const ctx = useContext(BrowserStoreContext);
  if (!ctx) throw new Error("useBrowserStore 必须在 BrowserProvider 内使用");
  return ctx;
}
