import type { BrowserViewport } from "../../shared/browserViewport";
import type {
  BrowserConsoleError,
  BrowserInstanceInfo,
  BrowserPickMode,
  InspectorInvalidationReason,
} from "../../shared/ipc";
import {
  type BrowserContextItem,
  markBrowserTargetStale,
  upsertBrowserContextItem,
} from "../services/browserService";
import { MAX_CHAT_ELEMENTS } from "./composerDrafts";

/** 区域截图会话：整屏冻结帧 + 视口 CSS 尺寸，供渲染层框选后裁剪。 */
export interface RegionCaptureSession {
  base64: string;
  url: string;
  /** 视口 CSS 宽高（与冻结帧对应）。 */
  width: number;
  height: number;
}

export interface BrowserState {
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
  errors: BrowserConsoleError[];
  /**
   * 最近一次拾取的元素（检查器查看目标）。
   * Enter /「加入对话」后写入 chatElements，默认不附带截图。
   */
  lastPicked: BrowserContextItem | null;
  /** 已进入中央输入框的元素芯片（发送后清空）。 */
  chatElements: BrowserContextItem[];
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

export type BrowserAction =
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
  | { type: "inspectInvalidated"; reason: InspectorInvalidationReason }
  | { type: "picked"; item: BrowserContextItem }
  | { type: "chatAdd"; item: BrowserContextItem }
  | { type: "chatAddFromLastPicked" }
  | { type: "chatRemove"; id: string }
  | { type: "chatClear" }
  | { type: "setViewport"; id: string; viewport: BrowserViewport }
  | { type: "setZoom"; factor: number }
  | { type: "regionCaptureStart"; session: RegionCaptureSession }
  | { type: "regionCaptureEnd" }
  | { type: "setOverlayFreeze"; freeze: string | null };

export const initialBrowserState: BrowserState = {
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
  errors: [],
  lastPicked: null,
  chatElements: [],
  zoomFactor: 1,
  regionCapture: null,
  overlayFreeze: null,
};

/** 浏览器展示态的纯状态机；页面配置由主进程快照校准。 */
export function browserReducer(state: BrowserState, action: BrowserAction): BrowserState {
  switch (action.type) {
    case "setPages":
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
      // 主进程的创建快照可能先于请求响应到达，不用空白占位覆盖已确认配置。
      if (state.pages.some((page) => page.id === action.page.id)) return state;
      const pages = [...state.pages, action.page];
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
      return {
        ...state,
        pages: state.pages.map((page) =>
          page.id === action.id ? { ...page, viewport: action.viewport } : page,
        ),
      };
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

/** 视口仅从活跃页派生，切页和跨窗口快照不能沿用上一页的配置。 */
export function selectBrowserViewport(state: BrowserState): BrowserViewport {
  return (
    state.pages.find((page) => page.id === state.activePageId)?.viewport ?? {
      width: null,
      height: null,
    }
  );
}
