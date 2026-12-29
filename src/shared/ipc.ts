/**
 * 主进程与渲染进程共享的 IPC 类型与 channel 常量。
 * channel 命名遵循 AGENTS.md：`pidesk:<域>:<动作>`。
 */

import type { AccentColorPreference } from "./accentColor";
import type { AppIconId } from "./appIcon";
import type { BrowserViewport } from "./browserViewport";
import type { SessionStartReason } from "./contribution";
import type { MediaKind } from "./fileKinds";
import type { FontMonoPreset, FontUiPreset } from "./fontPresets";
import type { LocalePreference } from "./i18n";
import type { InputBuddyKind } from "./inputBuddy";
import type { InputEffect } from "./inputEffect";
import type { NotificationSettings } from "./notification";
import type { OfficePreviewFormat, OfficePreviewIssue } from "./officePreview";
import type { ProjectFolder } from "./projectFolders";
import type { RailStyle } from "./railStyles";
import type { ShortcutsMap } from "./shortcuts";
import type { SplashFontPreset } from "./splash";
import type { ThinkingAnimation } from "./thinkingAnimation";
import type { SavedTurnFileChanges } from "./turnFileChanges";
import type { CloseAction } from "./windowClose";

/** 请求-响应类 IPC 的统一返回信封。 */
export interface IpcResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  errorDetails?:
    | import("./contribution").ActivateContributionFailure
    | import("./contribution").SessionLimitReachedError;
}

/** 窗口控制相关 channel。 */
export const WINDOW_IPC = {
  minimize: "pidesk:window:minimize",
  toggleMaximize: "pidesk:window:maximize",
  close: "pidesk:window:close",
  closeRequest: "pidesk:window:closeRequest",
  closeReady: "pidesk:window:closeReady",
  closeDecision: "pidesk:window:closeDecision",
  closeSettled: "pidesk:window:closeSettled",
  getState: "pidesk:window:getState",
  /** 主进程推送：窗口最大化状态变化，payload 为 boolean。 */
  stateChanged: "pidesk:window:stateChanged",
  /** 用系统默认浏览器打开外链（包市场等）。 */
  openExternal: "pidesk:window:openExternal",
} as const;

/**
 * 系统剪贴板：PNG 写入与主窗口原生粘贴。
 * 粘贴内容仅通过当前编辑器的 paste 事件交付，预加载不暴露剪贴板读取 API。
 */
export const CLIPBOARD_IPC = {
  writeImage: "pidesk:clipboard:writeImage",
  paste: "pidesk:clipboard:paste",
} as const;

/** 写入 clipboard.writeImage 的请求体：只接受 PNG dataURL。 */
export interface ClipboardWriteImageRequest {
  dataUrl: string;
}

/** 检查器系统级浮窗（docs/design/38）：停靠 ⇄ 浮窗单一宿主 + 状态移交。 */
export const INSPECTOR_FLOAT_IPC = {
  /** 主窗请求打开浮窗，并暂存 handoff 快照。 */
  open: "pidesk:inspectorFloat:open",
  /** 浮窗请求停靠回主窗（带 handoff），或主窗强制收回。 */
  dock: "pidesk:inspectorFloat:dock",
  /** 主窗占位条：聚焦已打开的浮窗。 */
  focus: "pidesk:inspectorFloat:focus",
  /** 浮窗就绪后取走上次 handoff。 */
  takeHandoff: "pidesk:inspectorFloat:takeHandoff",
  /** 浮窗主动交回 handoff（关闭/停靠前）。 */
  returnHandoff: "pidesk:inspectorFloat:returnHandoff",
  /** 主进程推送：请浮窗立刻交回 handoff 后退出（点窗口 X）。 */
  requestReturn: "pidesk:inspectorFloat:requestReturn",
  /** 主进程推送：请浮窗停靠回主窗（交回 handoff 后关闭）。 */
  requestDock: "pidesk:inspectorFloat:requestDock",
  /** 浮窗「加入对话」意图 → 主窗 pickConfirm 路径。 */
  chatAdd: "pidesk:inspectorFloat:chatAdd",
  /** 读取浮窗置顶（pin）状态。 */
  getPinned: "pidesk:inspectorFloat:getPinned",
  /** 设置浮窗置顶（pin）。payload = { pinned }。 */
  setPinned: "pidesk:inspectorFloat:setPinned",
  /** 主进程推送：浮窗开/关（主窗占位条）。payload = { open }。 */
  state: "pidesk:inspectorFloat:state",
} as const;

/** 检查器二级 tab（与 uiStore.BrowserPanelTab 同构，IPC 边界用独立别名）。 */
export type InspectorFloatTab = "pick" | "styles" | "boxModel" | "dom";

/** 单节点热更改草稿（移交用）。 */
export interface InspectorFloatNodePatch {
  nodeId: number;
  selector: string;
  declarations: StylePatchDeclaration[];
}

/** 停靠 ⇄ 浮窗移交快照：分别携带页面已应用规则与待保存草稿。 */
export interface InspectorFloatHandoff {
  tab: InspectorFloatTab;
  currentNodeId: number | null;
  navCleared: boolean;
  /** 默认开启实时预览；旧快照缺省时仍按开启处理。 */
  previewEnabled?: boolean;
  /** 当前仍生效在预览页的规则。 */
  patches: InspectorFloatNodePatch[];
  /** 尚未应用到预览的编辑。 */
  drafts: InspectorFloatNodePatch[];
}

export interface InspectorFloatStateMessage {
  open: boolean;
  /** 关闭/停靠时随消息带回的草稿；打开时为 null。 */
  handoff?: InspectorFloatHandoff | null;
}

// ---------------------------------------------------------------------------
// 设置 / 项目
// ---------------------------------------------------------------------------

/** 项目 = 本地目录（docs/design/01 §1）。 */
export interface PideskProject {
  id: string;
  name: string;
  dir: string;
}

export type ThemeId = "dark" | "light";
export type TerminalShellKind = "powershell" | "cmd" | "gitbash";
/**
 * 终端 Tab 补全形态（docs/design/60）。两态按 Shell 各自映射到原生机制：
 * cycle = 逐个替换当前词；list = 一次铺出全部候选。
 */
export type TerminalTabCompletion = "cycle" | "list";

/**
 * 会话顶栏工作区按钮的默认打开方式：explorer = Windows 资源管理器；
 * vscode = 用 VS Code 打开目录（顶栏分裂按钮的勾选项，选过一次即记住）。
 */
export type WorkdirOpenTarget = "explorer" | "vscode";

/** 浏览器面板最近访问的一条 URL（docs/design/05 P0-5）。 */
export interface BrowserRecentUrl {
  url: string;
  /** 最近访问时间（Unix ms），用于排序。 */
  at: number;
}

/** PiDesk 用户设置（docs/design/03 §6），持久化在 userData/settings.json（不与 pi 的 ~/.pi 混放）。 */
export interface PideskSettings {
  projects: PideskProject[];
  /** 本机项目的虚拟分组；未分组项目仍保留在项目列表中。 */
  projectFolders?: ProjectFolder[];
  /** 上次使用的项目，启动时恢复。 */
  lastProjectId: string | null;
  /** pi 可执行文件路径；null 时主进程从 PATH 解析。 */
  piExecutablePath: string | null;
  terminalShell: TerminalShellKind;
  /** Tab 补全形态；cycle 逐个替换候选，list 一次列出全部（docs/design/60）。 */
  terminalTabCompletion: TerminalTabCompletion;
  theme: ThemeId;
  /** 主题色：null = 应用默认，system = 跟随本机系统强调色，#RRGGBB = 固定颜色。 */
  accentColor: AccentColorPreference;
  /** 启动时应用的内置窗口与任务栏图标；设备本地偏好。 */
  appIcon: AppIconId;
  /**
   * 本地背景壁纸的绝对路径；null = 使用主题纯色背景（docs/design/111）。
   * 图片 / 视频由扩展名判定，素材只留在本机、不进设置同步。
   */
  wallpaperPath: string | null;
  /** 壁纸遮罩强度（0–100）：数值越高背景越淡、正文越清晰；见 shared/wallpaper。 */
  wallpaperDim: number;
  /**
   * 应用界面缩放（整个主窗口页面的 zoomFactor，1 = 100%）。
   * Ctrl+= / Ctrl+- / Ctrl+0 调整，见 shared/uiZoom 与 main/window/windowZoom。
   */
  uiZoom: number;
  /** 界面语言；system 跟随 OS，否则固定 zh-CN / en-US。 */
  locale: LocalePreference;
  /** 侧边栏默认折叠。 */
  navCollapsed: boolean;
  /**
   * 左侧导航栏展开态宽度（px），拖拽右缘把手调整；见 shared/navWidth 的合法区间。
   * 属于用户偏好（与主题、折叠态同层），进设置同步白名单。
   */
  navWidth: number;
  /**
   * 会话顶栏工作区按钮的默认打开方式（explorer / vscode）。
   * 设备本地偏好：VS Code 是否安装随机器而异，不进设置同步白名单。
   */
  workdirOpenTarget: WorkdirOpenTarget;
  /** 「在工作区内置顶」的会话（JSONL 绝对路径，数组顺序即置顶顺序）；条目固定在其所属列表最前。 */
  pinnedSessions: string[];
  /**
   * 「全局置顶」的会话（JSONL 绝对路径，数组顺序即置顶顺序）；条目从原分组提出，
   * 固定展示在侧栏最顶部的「置顶」分区（docs/design/45）。
   */
  globalPinnedSessions: string[];
  /**
   * 已归档的会话（JSONL 绝对路径 → 归档时间 Unix ms）；会话正文 JSONL 不动，仅 PiDesk 侧标记。
   * 归档与置顶互斥（归档动作会同时清 pinnedSessions）；侧栏主列表不展示归档条目，
   * 浏览 / 恢复 / 删除在设置 → 已归档对话分区进行。
   */
  archivedSessions: Record<string, number>;
  /**
   * 项目分组内**未置顶**会话的手动顺序（项目 id → JSONL 绝对路径数组，数组顺序即展示顺序；
   * docs/design/109）。只有用户拖拽 / 上移下移过的分组才在表里；不在表里的分组保持时间倒序。
   * 表里存在但没排过的新会话排在该组手动块**之前**——新建的会话仍然出现在最上方。
   * 工作区置顶的会话不受此表影响，永远按 pinnedSessions 的顺序排在最前。
   */
  sessionOrder: Record<string, string[]>;
  /** 设备本地的轮末文件统计，与 Git 回滚状态独立保存。 */
  turnFileChangesHistory?: SavedTurnFileChanges[];
  /** 浏览器最近访问的 HTTP(S) 地址，按最近访问顺序去重，最新在前。 */
  browserRecentUrls: BrowserRecentUrl[];
  /** 添加/新建项目时文件夹选择器的默认起始目录；null 时落到用户目录下 PiDeskProjects。 */
  defaultProjectDir: string | null;
  /** 是否常驻系统托盘图标；关窗行为由 closeAction 决定。 */
  showInTray: boolean;
  /** 关窗时询问、隐藏到托盘或退出。 */
  closeAction: CloseAction;
  /** 是否启用内置浏览器面板；关闭后右栏不再显示 Browser Tab。 */
  browserEnabled: boolean;
  /**
   * 并行 pi 会话上限（docs/多会话并行架构方案 决策 #7）。
   * 超限时 start 失败并提示，不自动杀最旧会话。
   */
  maxParallelSessions: number;
  /**
   * 是否启用 speculative 会话预热（docs/design/16 Phase G，默认关闭）。
   * 仅在 active 会话稳定、有空余额度时预热；显式启动永远优先。
   */
  sessionPrefetchEnabled: boolean;
  /**
   * 后台会话进程空闲回收阈值（分钟，0 = 关闭；docs/design/138）。
   * 口径是「无用户动作」：读历史 / 切回会话 / 作答扩展对话框都算使用。
   * 只回收非 active、非 busy、无在途事务的后台会话。
   */
  sessionIdleReclaimMinutes: number;
  /** 欢迎界面是否在输入栏上方显示最近会话（历史记录）快捷入口；默认关闭。 */
  welcomeRecentsEnabled: boolean;
  /** 系统提示音（docs/design/18）；场景/音色/焦点策略见 shared/notification。 */
  notification: NotificationSettings;
  /**
   * LLM 对话流正文字号（px），对应 CSS `--session-stream-font-md`。
   * 次级档 `--session-stream-font-sm` 与工具展开区随之推导，见 tokens.css。
   */
  sessionStreamFontPx: number;
  /** 界面字体预设 id，对应 CSS `--font-family-ui`；见 shared/fontPresets。 */
  fontUiPreset: FontUiPreset;
  /** 等宽字体预设 id，对应 CSS `--font-family-mono`；见 shared/fontPresets。 */
  fontMonoPreset: FontMonoPreset;
  /** 对话流问题导航分段栏的标记样式 id；见 shared/railStyles。 */
  questionRailStyle: RailStyle;
  /** 输入栏右上角的伙伴形象；见 shared/inputBuddy。 */
  inputBuddy: InputBuddyKind;
  /** 会话 run 进行中的状态动画；默认保留 PiDesk π 标记。 */
  thinkingAnimation: ThinkingAnimation;
  /** 最高思考档的输入栏背景特效；none 关闭背景，运行状态边框独立。 */
  inputEffect: InputEffect;
  /** 渲染层全局快捷键映射（设置 → 键盘快捷键）；见 shared/shortcuts。 */
  shortcuts: ShortcutsMap;
  /** 启动动画总开关（设置 → 启动动画）；每次启动播放一次。 */
  splashEnabled: boolean;
  /** 自定义标识 data URL；空字符串 = 内置 pi 标志。 */
  splashLogoImage: string;
  /** 标识边长（px）；同时作用于内置标志与自定义图片。 */
  splashLogoSize: number;
  /** 开屏字体预设 id；见 shared/splash。 */
  splashFontPreset: SplashFontPreset;
  /** 黑幕三行文案；空字符串 = 不显示该行。 */
  splashTextZh: string;
  splashTextEn: string;
  splashTextSub: string;
  /** 整段动画速度倍率（0.35 – 3）。 */
  splashSpeed: number;
}

/** LLM 对话流正文字号默认值（px），与 tokens.css 的 `--session-stream-font-md` 一致。 */
export const DEFAULT_SESSION_STREAM_FONT_PX = 16;
/** 对话流字号允许范围（px）；两端各留余量，避免把会话流缩到不可读或撑破窄栏。 */
export const SESSION_STREAM_FONT_MIN_PX = 12;
export const SESSION_STREAM_FONT_MAX_PX = 28;

/** 读入/写入设置时把字号夹到合法范围；非法值回退默认。 */
export function clampSessionStreamFontPx(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_SESSION_STREAM_FONT_PX;
  }
  const n = Math.round(value);
  if (n < SESSION_STREAM_FONT_MIN_PX || n > SESSION_STREAM_FONT_MAX_PX) {
    return DEFAULT_SESSION_STREAM_FONT_PX;
  }
  return n;
}

export const SETTINGS_IPC = {
  get: "pidesk:settings:get",
  set: "pidesk:settings:set",
} as const;

/** 应用图标切换：落盘 + 就地应用（窗口 / 任务栏 / 托盘 / 快捷方式），一次往返完成。 */
export const APP_ICON_IPC = {
  apply: "pidesk:settings:applyAppIcon",
} as const;

export interface ApplyAppIconResult {
  settings: PideskSettings;
  /** 桌面 / 开始菜单快捷方式未能更新（多为缺写权限）；具体路径只留在主进程日志。 */
  shortcutUpdateFailed: boolean;
}

/** 本机系统强调色只在运行时读取/推送，实际色值不进入用户设置。 */
export const THEME_IPC = {
  getSystemAccentColor: "pidesk:theme:getSystemAccentColor",
  systemAccentColorChanged: "pidesk:theme:systemAccentColorChanged",
} as const;

export const WALLPAPER_IPC = {
  /** 打开系统文件选择器挑选本地壁纸；取消返回 null（是否支持由渲染层校验并提示）。 */
  pick: "pidesk:wallpaper:pick",
} as const;

export const FAVICON_IPC = {
  /** 主进程代为抓取站点 favicon（按 origin 落盘缓存），返回 data URL；失败为 null。 */
  get: "pidesk:favicon:get",
} as const;

export const PROJECT_IPC = {
  /** 打开系统文件夹选择器，返回所选目录；取消时返回 null。 */
  pick: "pidesk:project:pick",
} as const;

// ---------------------------------------------------------------------------
// pi 信息
// ---------------------------------------------------------------------------

/** pi 侧信息（版本 + 配置的默认模型），只读展示用（docs/design/01 §2.3）。 */
export interface PiInfo {
  /** `pi --version` 输出；解析失败为 null。 */
  version: string | null;
  provider: string | null;
  model: string | null;
  thinkingLevel: string | null;
  /** 使用的 pi 可执行文件路径（供设置页校验展示）。 */
  executablePath: string | null;
}

/** 全局缓存保温与 pi 交互终端提示各自独立。 */
export type PiCacheWarming = "off" | "streaming" | "idle";
export const PI_NOTICE_KEYS = [
  "cacheMisses",
  "cacheWarming",
  "compactionCosts",
  "reasoningDrops",
] as const;
export interface PiCacheSettings {
  cacheWarming: PiCacheWarming;
  notices: Record<(typeof PI_NOTICE_KEYS)[number], boolean>;
}

/** 每次仅修改一个字段，保留 pi 及其他工具写入的设置。 */
export type PiCacheChange =
  | { cacheWarming: PiCacheWarming }
  | { notice: keyof PiCacheSettings["notices"]; enabled: boolean };

export const PI_IPC = {
  /** 读取全局缓存保温和终端提示。 */
  cacheGet: "pidesk:pi:cacheGet",
  /** 修改一项缓存或终端提示设置。 */
  cacheSet: "pidesk:pi:cacheSet",
  /** 读取 pi 版本与默认模型配置；参数为可选的 pi 路径（设置页校验用）。 */
  info: "pidesk:pi:info",
  /** 探测 pi 将使用的 bash（按 pi 查找顺序），返回候选与推算结果。 */
  shellGet: "pidesk:pi:shellGet",
  /** 写入 / 清除 pi 自身的 shellPath 配置。 */
  shellSet: "pidesk:pi:shellSet",
} as const;

// ---------------------------------------------------------------------------
// pi bash（shellPath）探测 —— pi 自己的配置，不落 PiDesk settings.json
// ---------------------------------------------------------------------------

/** 候选 bash 来源。 */
export type PiShellSource = "settings" | "git-bash-default" | "git-on-path" | "path";

/** 候选 bash 的种类判定。 */
export type PiShellKind = "git-bash" | "wsl" | "cygwin" | "msys2" | "unknown";

/** 单个 bash 候选。 */
export interface PiShellCandidate {
  path: string;
  source: PiShellSource;
  kind: PiShellKind;
  /** `bash --version` 首行；探测失败为 null。 */
  version: string | null;
  /** 仅 source=path：是否是 where.exe 的第一位。 */
  firstOnPath: boolean;
}

/** pi 将使用的 bash 探测结果。 */
export interface PiShellProbe {
  /** pi settings.json 里 shellPath 的原始值（未校验）。 */
  shellPath: string | null;
  candidates: PiShellCandidate[];
  /** 按 pi 查找顺序推算出的「pi 将使用的 bash」。 */
  resolved: PiShellCandidate | null;
  /** 由环境页按当前语言显示。 */
  warnings: ("missing-setting" | "wsl" | "unverified")[];
}

// ---------------------------------------------------------------------------
// pi 会话（RPC 模式，废除内嵌 TUI；多实例并行见 docs/多会话并行架构方案）
// ---------------------------------------------------------------------------

/**
 * 会话运行时实例 id（非 pi 协议 id，非 SessionSummary.id / sessionFile）。
 * 每个存活 `pi --mode rpc` 子进程对应一个 SessionId。
 */
export type SessionId = string;

/** 原工作目录缺失的历史会话，仅用磁盘身份确认，不能作为启动参数直接使用。 */
export interface SessionRecoverySource {
  file: string;
  id: string;
  cwd: string;
}

/** 选择项目用稳定 ID，目录仅作确认时的旧值保护。 */
export interface SessionRecoveryRequest {
  source: SessionRecoverySource;
  projectId: string;
  projectDir: string;
}

/** 通过 get_state 和新 JSONL 头双重确认的分支，id 为 pi 会话 ID。 */
export interface RecoveredSession {
  file: string;
  id: string;
  cwd: string;
  projectId: string;
  runtimeId: SessionId;
}

export const SESSION_IPC = {
  /** 启动 pi RPC 子进程（`--mode rpc`）；同 sessionFile 存活实例复用，否则新建实例。 */
  start: "pidesk:session:start",
  /** 提交用户输入（RPC `prompt`；可携带运行中排队意图）。 */
  prompt: "pidesk:session:prompt",
  /** 清空 pi 的插话 / 稍后队列并取回文本（RPC `clear_queue`）。 */
  clearQueue: "pidesk:session:clearQueue",
  compact: "pidesk:session:compact",
  /** 中断当前执行（RPC `abort`）。 */
  stop: "pidesk:session:stop",
  /** 结束指定会话的 pi 进程（历史 JSONL 保留）。 */
  dispose: "pidesk:session:dispose",
  /** 仅在主进程确认空闲后结束 pi；历史与后台项目进程保留。 */
  disposeIdle: "pidesk:session:disposeIdle",
  /** 读取指定目录的 pi 会话历史（JSONL）。 */
  list: "pidesk:session:list",
  /** 从磁盘核对已保存会话的原目录，缺失时返回用于确认的来源身份。 */
  checkRecovery: "pidesk:session:checkRecovery",
  /** 仅桌面用户明确选择已配置的项目后，分支原目录已丢失的会话。 */
  recover: "pidesk:session:recover",
  /** 读取全部 pi 会话历史（含各会话的工作目录，供侧边栏按项目分组）。 */
  listAll: "pidesk:session:listAll",
  /** Search saved original user/assistant bodies, including alternate branches. */
  searchHistory: "pidesk:session:searchHistory",
  /** Resolve a saved header/entry identity to a bounded read-only body window. */
  locateHistoryMessage: "pidesk:session:locateHistoryMessage",
  /** Cancel the active body search for this renderer. */
  cancelHistorySearch: "pidesk:session:cancelHistorySearch",
  /** Cancel the active historical message lookup for this renderer. */
  cancelHistoryLocate: "pidesk:session:cancelHistoryLocate",
  /** 读取指定会话消息（RPC `get_messages`，恢复历史会话用）。 */
  messages: "pidesk:session:messages",
  /** 移除历史会话（会话 JSONL 文件移入系统回收站）。 */
  remove: "pidesk:session:remove",
  /** 重命名会话（写入 pi JSONL 的 session_info；空名 = 清除）。 */
  rename: "pidesk:session:rename",
  /** 主进程推送：会话事件流 `{ sessionId, type, payload }`。 */
  output: "pidesk:session:output",
  /** 读取 pi 可用斜杠命令（RPC `get_commands`）。 */
  getCommands: "pidesk:session:getCommands",
  /** 设置思考档位（RPC `set_thinking_level`）。 */
  setThinkingLevel: "pidesk:session:setThinkingLevel",
  /** 读取当前模型与可用思考档位（RPC `get_state` 子集）。 */
  getModelState: "pidesk:session:getModelState",
  /** 切换模型（RPC `set_model`；同时写入 pi settings 默认模型）。 */
  setModel: "pidesk:session:setModel",
  /** 读取可用模型列表（RPC `get_available_models`；无会话或 force 时短连探测）。 */
  getModels: "pidesk:session:getModels",
  /** 仅写入 pi settings 的 defaultProvider/defaultModel（不依赖存活会话）。 */
  setDefaultModel: "pidesk:session:setDefaultModel",
  /** 读取会话 JSONL 转为消息数组（磁盘优先展示，不依赖 pi 进程）。 */
  readTranscript: "pidesk:session:readTranscript",
  /** 导出会话记录为 Markdown 文件（保存对话框；docs/design/45）。 */
  exportMarkdown: "pidesk:session:exportMarkdown",
  /** 导出会话记录为 HTML 文件（pi 原生导出：存活实例走 RPC，冷会话走 CLI）。 */
  exportHtml: "pidesk:session:exportHtml",
  /** 读取会话累计用量与当前上下文占用（RPC `get_session_stats`）。 */
  getStats: "pidesk:session:getStats",
} as const;

/**
 * 扩展 UI 子协议（pi RPC `extension_ui_request` / `extension_ui_response`）。
 *
 * 独立域，不改 `SessionPushMessage` 固定结构（同 docs/design/37 后台进程推送的做法）。
 * 对话框方法必须应答：pi 侧 `ctx.ui.select/confirm/input/editor` 会一直等
 * `extension_ui_response`，不应答就是永久挂起（docs/design/122 §3）。
 */
export const SESSION_UI_IPC = {
  /** 主进程推送：`{ sessionId, type, id, payload }`。 */
  output: "pidesk:sessionUi:output",
  /** 渲染层应答（或声明已自行撤窗）：回 `{ ok, data: { settled } }`。 */
  respond: "pidesk:sessionUi:respond",
} as const;

/** 需要应答的 pi 扩展对话框方法。 */
export type SessionUiDialogMethod = "select" | "confirm" | "input" | "editor";

/** `extension_ui_request` 的对话框子集（字段名与 pi 一致，已消毒）。 */
export interface SessionUiDialogRequest {
  method: SessionUiDialogMethod;
  title: string;
  /** select 的候选项（字符串数组，应答值必须是其中之一）。 */
  options?: string[];
  /** confirm 的正文。 */
  message?: string;
  /** input 的占位符。 */
  placeholder?: string;
  /** editor 的初值。 */
  prefill?: string;
  /** pi 侧超时（ms）：到点 pi 自行按未答结算，渲染层只需撤窗、不再写回。 */
  timeoutMs?: number;
}

/** 渲染层要撤窗的原因（主进程已自行结算，对话框不能再提交）。 */
export type SessionUiSettleReason = "timeout" | "session" | "answered";

/** `notify` 降级为应用内提示条。 */
export interface SessionUiNotice {
  message: string;
  level: "info" | "warning" | "error";
}

/**
 * 扩展 UI 推送消息：`id` 区分同一会话上并发的多个请求（对齐终端多 Tab 条款）。
 * `setStatus` / `setWidget` / `setTitle` / `set_editor_text` 本轮不转发（无对应界面，
 * 且它们是发后即忘方法，不应答不会挂起会话），见 docs/design/123 §6。
 */
export type SessionUiPush =
  | { sessionId: SessionId; type: "request"; id: string; payload: SessionUiDialogRequest }
  | {
      sessionId: SessionId;
      type: "settled";
      id: string;
      payload: { reason: SessionUiSettleReason };
    }
  | { sessionId: SessionId; type: "notice"; id: string; payload: SessionUiNotice };

/** 渲染层 → 主进程的应答；三者选一：`value` / `confirmed` / `cancelled`。 */
export interface SessionUiRespondRequest {
  sessionId: SessionId;
  /** 必须原样带回推送里的 `id`（pi 按它关联）。 */
  id: string;
  value?: string;
  confirmed?: boolean;
  cancelled?: boolean;
}

/** 应答结果：`settled=false` 表示该请求已被超时 / 会话结束先行结算。 */
export interface SessionUiRespondResult {
  settled: boolean;
}

/** 磁盘优先读取的会话 transcript（openSessionFile 加速路径）。 */
export interface SessionTranscriptPayload {
  messages: PiChatMessage[];
  /** 会话头 startedAt（Unix ms）；缺失时为 null。 */
  startedAt: number | null;
  /** 因软上限截断了更早的消息。 */
  truncated: boolean;
}

/** 导出会话记录请求（Markdown / HTML 共用）；title 仅用于默认文件名（经净化）。 */
export interface SessionExportRequest {
  /** 会话 JSONL 绝对路径（须位于 pi sessions 目录内）。 */
  file: string;
  /** 会话展示标题；缺省时用默认名。 */
  title?: string;
}

/** pi 斜杠命令（RPC get_commands）。 */
export interface PiSlashCommand {
  name: string;
  description?: string;
  source: "extension" | "prompt" | "skill";
  /**
   * 技能源文件绝对路径（`source === "skill"` 时取 pi 的 `sourceInfo.path`）。
   * 监控卡用它把「模型读了某个 SKILL.md」精确映射回技能名。
   */
  filePath?: string;
}

/** 思考档位：与 pi 的 ThinkingLevel 一一对应（低 → 高）。 */
export type ThinkingLevelId = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/** pi 的思考档位顺序（`packages/ai/src/models.ts` 的 EXTENDED_THINKING_LEVELS）。 */
export const THINKING_LEVELS: readonly ThinkingLevelId[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export function isThinkingLevelId(value: unknown): value is ThinkingLevelId {
  return typeof value === "string" && (THINKING_LEVELS as readonly string[]).includes(value);
}

/** pi `Model.thinkingLevelMap`（string = 映射到 provider 的参数，null = 该档不支持）。 */
export type PiThinkingLevelMap = Partial<Record<ThinkingLevelId, string | null>>;

/**
 * 从 pi 的 `reasoning` + `thinkingLevelMap` 派生可用档位（与 pi-ai 的
 * `getSupportedThinkingLevels` 同口径）：非推理模型只有 off；xhigh/max 仅在
 * map 中显式出现时可用，其余档位只要没被显式置 null 就可用。
 */
export function deriveAvailableThinkingLevels(
  reasoning: boolean,
  map?: unknown,
): ThinkingLevelId[] {
  if (!reasoning) return ["off"];
  const record =
    map && typeof map === "object" && !Array.isArray(map) ? (map as Record<string, unknown>) : {};
  return THINKING_LEVELS.filter((level) => {
    const mapped = record[level];
    if (mapped === null) return false;
    if (level === "xhigh" || level === "max") return mapped !== undefined;
    return true;
  });
}

/** 把当前档位夹到可用集合（偏好更高档，其次更低档；与 pi 的 clamp 同向）。 */
export function clampThinkingLevel(
  level: ThinkingLevelId,
  available: ThinkingLevelId[],
): ThinkingLevelId {
  if (available.includes(level)) return level;
  const start = THINKING_LEVELS.indexOf(level);
  for (let i = start; i < THINKING_LEVELS.length; i += 1) {
    const candidate = THINKING_LEVELS[i];
    if (available.includes(candidate)) return candidate;
  }
  for (let i = start - 1; i >= 0; i -= 1) {
    const candidate = THINKING_LEVELS[i];
    if (available.includes(candidate)) return candidate;
  }
  return available[0] ?? "off";
}

export interface PiModelState {
  /** 当前模型展示名，如 `anthropic/claude-sonnet-4`；未启动时为 null。 */
  modelLabel: string | null;
  /** 当前模型 provider（输入栏模型芯片的品牌图标用）；未知为 null。 */
  modelProvider: string | null;
  /** 当前模型 id（输入栏模型芯片的品牌图标用）；未知为 null。 */
  modelId: string | null;
  /** 会话当前实际档位（pi `get_state.thinkingLevel`，不再归一化）。 */
  thinkingLevel: ThinkingLevelId;
  /**
   * 该模型实际支持的档位（pi `get_available_thinking_levels`，原样顺序）。
   * 空数组 = 未知（无存活会话 / 旧版 pi 不认该命令），渲染层优先复用目录能力。
   */
  availableThinkingLevels: ThinkingLevelId[];
  /** 当前模型输入模态（`Model.input`）；null/缺失 = 未知，不拦附图。 */
  modelInput?: PiModelInputModality[] | null;
  /** 模型上下文窗口（tokens）；未知/未启动为 null。 */
  contextWindow?: number | null;
  /** pi 是否开启自动压缩（footer 的 `(auto)` 标记）。 */
  autoCompactionEnabled?: boolean;
}

/** 上下文用量（RPC `get_session_stats.contextUsage`）。 */
export interface PiContextUsage {
  /** 当前上下文 token 估算；刚压缩完、尚无有效 assistant usage 时为 null。 */
  tokens: number | null;
  contextWindow: number;
  /** 占窗口百分比；tokens 为 null 时同为 null。 */
  percent: number | null;
}

/** 上下文分类桶（相对占比，不给分项 token 数）。 */
export type PiContextBucket =
  | "user"
  | "assistant"
  | "thinking"
  | "toolResult"
  | "summary"
  | "skills"
  | "other";

export interface PiContextBreakdownSlice {
  bucket: PiContextBucket;
  /** 归一化百分比；各片之和恒为 100。 */
  ratioPercent: number;
}

/** 会话用量统计（RPC `get_session_stats` + 本地分类估算）。 */
export interface PiSessionStats {
  /** RPC 会话累计值，与上下文窗口和本地文件汇总分别展示。 */
  tokens?: {
    total: number;
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
  };
  /** pi 报告的累计美元费用。 */
  cost?: number;
  /** 无 model / 未选定窗口时仅缺失此项。 */
  contextUsage?: PiContextUsage;
  /** 消息侧分类占比（估算相对值）；残差在 other。 */
  breakdown?: PiContextBreakdownSlice[];
  /** 残差桶占比；> 40 时 UI 注明含系统提示与工具定义。 */
  otherPercent?: number;
}

/** 模型输入模态（pi `Model.input` 子集）。 */
export type PiModelInputModality = "text" | "image";

export interface PiModelOption {
  provider: string;
  modelId: string;
  label: string;
  /** pi 模型目录的 label（来源说明）；主展示名仍取 name。 */
  sourceLabel?: string;
  /** 同等匹配时较小的值优先，未提供按 0 排序。 */
  rank?: number;
  /** 模型接受的输入模态；缺失表示未知（不拦附图）。 */
  input?: PiModelInputModality[];
  /** 模型上下文窗口（tokens）；含 modelOverrides 生效后的值，未知时缺失。 */
  contextWindow?: number;
  /** 单次回复输出上限（tokens，含思考）；含 modelOverrides 生效后的值，未知时缺失。 */
  maxTokens?: number;
  /**
   * 该模型实际可用的思考档位（含 modelOverrides 生效后的值）；
   * 缺失表示能力未知（旧版 pi 未返回 reasoning）。
   */
  availableThinkingLevels?: ThinkingLevelId[];
  /** 是否已应用到存活会话；仅落盘默认模型或无会话时为 false。 */
  sessionApplied?: boolean;
}

// ---------------------------------------------------------------------------
// 模型能力覆盖（~/.pi/agent/models.json → providers.<id>.modelOverrides，docs/design/49）
// ---------------------------------------------------------------------------

export const MODEL_OVERRIDES_IPC = {
  /** 读取覆盖快照（provider → modelId → 本 UI 管理的字段）。 */
  get: "pidesk:modelOverrides:get",
  /** 写入一条覆盖补丁并重载存活会话（null 表示删除该键，回到默认）。 */
  set: "pidesk:modelOverrides:set",
} as const;

/** 单模型覆盖补丁；字段为 null 表示删除该键。 */
export interface PiModelOverridePatch {
  contextWindow?: number | null;
  maxTokens?: number | null;
  input?: PiModelInputModality[] | null;
  /**
   * 该模型支持的思考档位；null = 删除 reasoning / thinkingLevelMap 覆盖。
   * 主进程会据此写 pi 的 reasoning + thinkingLevelMap（只写非默认档位），
   * 渲染层不需要了解 provider 级映射值。
   */
  thinkingLevels?: ThinkingLevelId[] | null;
}

/** 覆盖快照投影：provider → modelId → 覆盖字段（只含本 UI 管理的键）。 */
export type PiModelOverridesSnapshot = Record<
  string,
  Record<
    string,
    {
      contextWindow?: number;
      maxTokens?: number;
      input?: PiModelInputModality[];
      /** 原始覆盖的 reasoning 键（存在即表示思考档位被用户改过）。 */
      reasoning?: boolean;
      /** 原始覆盖的档位映射（仅保留已知档位键）。 */
      thinkingLevelMap?: PiThinkingLevelMap;
    }
  >
>;

export interface PiModelOverrideSetRequest {
  provider: string;
  modelId: string;
  patch: PiModelOverridePatch;
}

/** set 结果：写盘后自动重载的存活会话计数。 */
export interface PiModelOverrideSetResult {
  reloaded: number;
  failed: number;
}

// ---------------------------------------------------------------------------
// pi-ai 鉴权（~/.pi/agent/auth.json）—— 对齐 pi /login 与 pi-ai env-api-keys
// ---------------------------------------------------------------------------

/** 凭据类型：API Key 或 OAuth token（含自定义 provider 如 newapi）。 */
export type PiAuthKind = "api_key" | "oauth" | "unknown";

/**
 * 单条命名凭据（快照只含掩码，查看已保存的 API Key 需单独按 id 请求）。
 * 同一 provider 可有多条（如公司/个人两把 DeepSeek key），激活时写入 auth.json 标准键。
 */
export interface PiAuthProviderStatus {
  /** 凭据唯一 id（PiDesk 注册表，非 auth.json 键名）。 */
  id: string;
  /** 自定义展示名，如「DeepSeek 公司」。 */
  name: string;
  /** 标准 provider id：deepseek / anthropic / newapi …（auth.json 键名）。 */
  provider: string;
  /**
   * 凭据来源：pidesk = 在 PiDesk 里创建（激活时重写 auth.json）；
   * pi = 从 pi CLI 已有登录导入（只读，激活只切默认 provider，不改写 auth.json）。
   */
  origin: "pidesk" | "pi";
  kind: PiAuthKind;
  /** 掩码凭据；无凭据为 null。 */
  maskedCredential: string | null;
  /** 仅 PiDesk 本机保存的 API Key 可按需查看，含以 OAuth 格式投影的网关密钥。 */
  canRevealApiKey: boolean;
  baseUrl: string | null;
  /** 网关协议（目前仅 newapi：openai-completions | openai-responses）。 */
  api: string | null;
  /** 偏好默认模型（激活时写入 pi defaultModel）。 */
  preferredModel: string | null;
  /** 过期时间（Unix ms）；永不过期或未知为 null。 */
  expiresAt: number | null;
  expired: boolean;
  /**
   * pi 来源专用：auth.json 中已不存在该 provider 的登录（CLI 侧已登出 / 删除）。
   * pidesk 来源恒为 false。
   */
  sourceMissing: boolean;
  /** 是否为全局当前激活凭据（仅 settings.defaultProvider 对应的那一条为 true）。 */
  active: boolean;
}

/** auth.json 中已有、但尚未导入 PiDesk 注册表的 provider（只含掩码信息）。 */
export interface PiImportableProvider {
  provider: string;
  label: string;
  kind: PiAuthKind;
  maskedCredential: string | null;
  expiresAt: number | null;
  expired: boolean;
}

export interface PiAuthSnapshot {
  providers: PiAuthProviderStatus[];
  /** auth.json 中可导入的 provider（已收录的不会再出现）。 */
  importable: PiImportableProvider[];
  /** 当前激活凭据所属的 provider id（settings.defaultProvider）；无凭据时为 null。 */
  activeProvider: string | null;
  /** 当前激活凭据 id；无时为 null。 */
  activeCredentialId: string | null;
  /** 注册表文件绝对路径（便于用户手动打开核对）。 */
  file: string;
}

/** 常见 API Key provider（写入 auth.json 的键名 + 展示名），对齐 pi providers 文档。 */
export interface PiApiKeyProviderOption {
  id: string;
  label: string;
  /** 对应环境变量名（仅展示提示）。 */
  envVar: string;
  /** 网关类 provider：允许自定义 baseUrl / api（目前仅 newapi）。官方源为 false。 */
  gateway?: boolean;
}

/** newapi 等网关的协议类型。 */
export type PiGatewayApiType = "openai-completions" | "openai-responses";

/** 新增 / 更新凭据的请求体。密钥为 null 表示不修改原密钥。 */
export interface PiAuthUpsertRequest {
  /** 更新时必填；新增时省略（服务端生成 id）。 */
  id?: string | null;
  /** 自定义名称，如「DeepSeek 公司」。 */
  name: string;
  provider: string;
  /** API Key 明文；新增时必填，更新时 null 表示保留原密钥。 */
  apiKey?: string | null;
  baseUrl?: string | null;
  /** 网关协议；仅 newapi 使用。 */
  api?: string | null;
  preferredModel?: string | null;
}

/**
 * 拉取「当前正在新增 / 编辑的凭据」的模型列表。
 * 不要求先保存或激活；apiKey 为空时由主进程沿用已有凭据的密钥。
 */
export type PiCredentialModelsRequest = Pick<
  PiAuthUpsertRequest,
  "id" | "provider" | "apiKey" | "baseUrl" | "api"
>;

export const AUTH_IPC = {
  /** 读取 auth.json 中已配置的 provider 列表（掩码）。 */
  list: "pidesk:pi:authList",
  /** 仅主窗口按凭据 id 单条查看本机保存的 API Key。 */
  revealApiKey: "pidesk:pi:authRevealApiKey",
  /** 新增 / 更新某 provider 凭据。 */
  upsert: "pidesk:pi:authUpsert",
  /** 移除某 provider 凭据。 */
  remove: "pidesk:pi:authRemove",
  /** 激活某凭据（写入 pi defaultProvider，并按 preferredModel 更新 defaultModel）。 */
  setActive: "pidesk:pi:authSetActive",
  /** 把 auth.json 中已有的 provider 导入注册表（origin=pi，不改写 auth.json）。 */
  import: "pidesk:pi:authImport",
  /** 常见 API Key provider 下拉选项（静态表）。 */
  listApiKeyProviders: "pidesk:pi:authListApiKeyProviders",
  /** 拉取当前正在配置的凭据的模型列表（隔离探测，不改 auth.json / 激活项）。 */
  getModels: "pidesk:pi:authGetModels",
} as const;

// ---------------------------------------------------------------------------
// MCP 服务器管理（docs/design/39：pi 内置 MCP 扩展的 mcp.json 管理面板）
// ---------------------------------------------------------------------------

/**
 * pi MCP server 暴露级别（对齐 pi core/mcp-servers.ts 的 McpExposure）。
 * codemode：工具只经 codemode 脚本调用；deferred：经 tool_search 按需加载；
 * direct：直接声明给模型；hidden：注册但不可达。
 */
export type McpExposure = "codemode" | "deferred" | "direct" | "hidden";

/**
 * 单条 server 配置的 PiDesk 视图（字段对齐 pi validateMcpServerConfig）。
 * PiDesk 未建模的原始字段（toolExposure、auth 及未知键）在主进程保存时原样保留。
 */
export interface McpServerEntry {
  type?: "stdio" | "http" | "streamable-http";
  /** stdio：可执行文件（非 shell 命令串）。 */
  command?: string;
  args?: string[];
  /** 值支持 `${VAR}` 与 `!cmd`（pi 语义，原样透传）。 */
  env?: Record<string, string>;
  cwd?: string;
  /** http：streamable HTTP 地址。 */
  url?: string;
  headers?: Record<string, string>;
  /** OAuth 配置；PiDesk 只管理基础字段，其余键原样保留。 */
  oauth?: McpOAuthEntry;
  exposure?: McpExposure;
  /** false = 保留条目但不连接；缺省 true。 */
  enabled?: boolean;
  description?: string;
  /** 每请求超时（秒）；缺省 60。 */
  timeout?: number;
}

/** OAuth 配置的基础可编辑字段（对齐 pi McpOAuthConfig 子集）。 */
export interface McpOAuthEntry {
  clientId?: string;
  clientSecret?: string;
  callbackPort?: number;
  scope?: string;
  clientName?: string;
  /** PiDesk 未编辑的其余 OAuth 键（cimd、authServerMetadataUrl 等）原样保留。 */
  [key: string]: unknown;
}

/** 用户级 mcp.json 快照（渲染层展示模型）。 */
export interface McpConfigSnapshot {
  /** mcp.json 绝对路径（~/.pi/agent 或 PI_CODING_AGENT_DIR）。 */
  file: string;
  entries: Array<{ name: string; config: McpServerEntry; invalid?: boolean }>;
  /** pi settings 的 autoEnableCodemode 不在 mcp.json，这里仅透传 mcp.json 顶层同名键（如有）。 */
  autoEnableCodemode?: boolean;
}

/** `pi mcp list --json` 的单条报告（对齐 pi extensions/mcp/cli.ts ServerReport）。 */
export interface McpServerReport {
  name: string;
  scope: string;
  /** 定义该条目的文件路径。 */
  source: string;
  /** 项目 mcp.json 覆盖同名用户级条目时为覆盖文件路径。 */
  override?: string;
  enabled: boolean;
  exposure: string;
  transport: string;
  state: string;
  tools: string[];
  toolExposure?: Record<string, string>;
  resources?: number;
  resourceTemplates?: number;
  error?: string;
}

/** probe 结果（含探测时间；渲染层据此展示「N 秒前」）。 */
export interface McpProbeResult {
  servers: McpServerReport[];
  /** mcp.json 配置级错误（非法条目等）。 */
  errors: string[];
  /** pi 附加说明（如项目未受信任）。 */
  note?: string;
  /** 探测完成时间（Unix ms）。 */
  probedAt: number;
}

/** 探测请求：cwd 传入当前项目目录时，pi 才能读到该项目的 .pi/mcp.json（受项目信任约束）。 */
export interface McpProbeRequest {
  cwd?: string | null;
}

export const MCP_IPC = {
  /** 读取用户级 mcp.json 快照。 */
  list: "pidesk:mcp:list",
  /** 运行 `pi mcp list --json` 探测真实连接状态（连接所有 server，可能较慢）。 */
  probe: "pidesk:mcp:probe",
  /** 新增 / 更新一条用户级 server（PiDesk 建模字段全量覆盖，其余原始键保留）。 */
  save: "pidesk:mcp:save",
  /** 删除一条用户级 server。 */
  remove: "pidesk:mcp:remove",
  /** 经活跃会话 RPC 执行 /mcp login|logout|reconnect。 */
  sessionCommand: "pidesk:mcp:sessionCommand",
  /** 重载活跃会话：switch_session 切回同一会话文件，保留对话并重读 mcp.json。 */
  reloadSessions: "pidesk:mcp:reloadSessions",
  /** 读取 pi 版本与内置 MCP 支持状态（旧版 pi 优雅降级，docs/design/39）。 */
  getPiSupport: "pidesk:mcp:getPiSupport",
  /** MCP 市场搜索：空 query 走内置精选清单，非空走官方注册表（docs/design/41）。 */
  marketSearch: "pidesk:mcp:marketSearch",
} as const;

/** 保存请求：previousName 存在且与 name 不同表示重命名。 */
export interface McpSaveServerRequest {
  previousName?: string | null;
  name: string;
  config: McpServerEntry;
}

/** 会话内 /mcp 子命令请求；sessionId 缺省时取第一个活跃会话。 */
export interface McpSessionCommandRequest {
  sessionId?: SessionId;
  serverName: string;
  action: "login" | "logout" | "reconnect";
}

/** 重载结果：按会话回报（部分失败不互相影响）。 */
export interface McpReloadResult {
  reloaded: SessionId[];
  failures: Array<{ sessionId: SessionId; error: string }>;
}

/**
 * 宿主 pi 对内置 MCP 的支持状态（降级判定）。
 * unsupported：版本确定低于最低要求，面板降级为只读；unknown：pi 不可用或版本无法
 * 解析——不降级，避免把「探测不到」误判成「不支持」。
 */
export interface McpPiSupport {
  /** `pi --version` 首行；探测失败为 null。 */
  version: string | null;
  status: "supported" | "unsupported" | "unknown";
}

// ---------------------------------------------------------------------------
// MCP 市场（docs/design/41：官方注册表 + 内置精选清单 → 一键预填添加）
// ---------------------------------------------------------------------------

/** 市场条目模板中的单个环境变量（值由用户填写；注册表提供的非密钥默认值可作为预填初值）。 */
export interface McpMarketEnvVar {
  name: string;
  description?: string;
  /** 密钥类（编辑对话框预填提示 / 市场列表标记）。 */
  isSecret?: boolean;
  isRequired?: boolean;
  /** 注册表声明的默认值；预填时使用（isSecret 条目仍留空）。 */
  defaultValue?: string;
}

/** 市场条目模板中的单个请求头（value 可含 `{placeholder}` 模板）。 */
export interface McpMarketHeader {
  name: string;
  description?: string;
  value?: string;
}

/** 市场条目的预填模板（→ McpServerEntry，env / headers 值留空待填）。 */
export interface McpMarketTemplate {
  kind: "stdio" | "http";
  command?: string;
  args?: string[];
  url?: string;
  headers?: McpMarketHeader[];
  env?: McpMarketEnvVar[];
  /** 已添加判定键：stdio 为包标识符，http 为 url。 */
  matchKey: string;
}

/** 市场条目（精选清单或注册表归一化结果）。 */
export interface McpMarketEntry {
  /** 精选 id 或注册表反转 DNS 全名。 */
  id: string;
  /** 发布者提供的展示名（如有）；缺省用建议 server 名。 */
  title?: string;
  description: string;
  /** 精选条目的中文描述；注册表条目只有上游英文描述。 */
  descriptionZh?: string;
  repositoryUrl?: string;
  version?: string;
  source: "curated" | "registry";
  /** 建议 server 名（反转 DNS 尾段归一化，冲突由渲染层递增后缀）。 */
  suggestName: string;
  /** pypi 条目需要 uv 运行时（列表标注）。 */
  needsUv?: boolean;
  template: McpMarketTemplate;
}

export interface McpMarketSearchRequest {
  query: string;
  cursor?: string | null;
}

export interface McpMarketSearchResult {
  entries: McpMarketEntry[];
  nextCursor: string | null;
  source: "curated" | "registry";
}

export interface SessionStartRequest {
  /** 可选：渲染层预生成的运行时实例 id；缺省主进程生成。同 id 再 start 会替换该实例。 */
  sessionId?: SessionId;
  /** pi 工作目录（项目目录）；缺省时落到用户主目录。 */
  cwd?: string;
  /** 恢复指定会话文件（`pi --session <file>`）；同 file 存活实例复用，不双开。 */
  sessionFile?: string;
  /**
   * 启动原因（docs/design/16 §8.1）；缺省 manual。
   * 供 runtime coordinator 日志、调度与 speculative 回收策略使用。
   */
  reason?: SessionStartReason;
}

/** 进程绑定型会话请求：必须带 sessionId（多实例路由）。 */
export interface SessionProcessRequest {
  sessionId: SessionId;
}

export interface SessionRenameRequest {
  /** 会话 JSONL 绝对路径；未落盘的新会话传 pending key。 */
  file: string;
  /** 新标题；空串（或全空白）= 清除，回退首条用户消息。 */
  name: string;
  /** 运行时实例 id；新会话尚未认领文件时据此走 RPC。 */
  sessionId?: SessionId;
}

/** 重命名结果；null 表示已清除（标题回退首条用户消息）。 */
export interface SessionRenameResult {
  name: string | null;
}

/**
 * pi ImageContent（rpc.md）：base64 无 `data:` 前缀。
 * 用户附件发送与历史回读共用；与工具结果 image 块同形。
 */
export interface PiImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

/** 运行中发送的排队意图：steer=插话（下一次模型调用前），followUp=稍后（本轮全部结束后）。 */
export type QueueIntent = "steer" | "followUp";

/** prompt 受理结果：started=开新一轮；queued=已排队；handled=扩展命令/输入处理器消费。 */
export type PromptDisposition = "started" | "queued" | "handled";

/** pi 队列全量快照；主进程可按位置补充本进程已知的图片，不推测 pi 外部来源。 */
export interface PiQueuedMessages {
  steering: string[];
  followUp: string[];
  /** 与正文数组位置一一对应；null 表示没有已知图片。仅驻内存。 */
  imagePayloads?: {
    steering: (PiImageContent[] | null)[];
    followUp: (PiImageContent[] | null)[];
  };
}

export interface SessionPromptRequest extends SessionProcessRequest {
  text: string;
  /** 可选图片附件（RPC `prompt.images`）；缺省或空表示纯文本。 */
  images?: PiImageContent[];
  /**
   * 运行中发送一律带意图（空闲时 pi 忽略该字段）；同时兜住
   * 「渲染层以为空闲、pi 其实已在流式」的竞态——缺省时 pi 会直接报错。
   */
  streamingBehavior?: QueueIntent;
}

export interface SessionSetThinkingLevelRequest extends SessionProcessRequest {
  level: ThinkingLevelId;
}

export interface SessionSetModelRequest {
  /** 目标实例；缺省表示当前无存活会话实例，只落盘默认模型并广播其它实例。 */
  sessionId?: SessionId;
  provider: string;
  modelId: string;
}

export interface SessionGetModelsRequest {
  /** 目标实例；force 时忽略存活会话、一律短连探测。 */
  sessionId?: SessionId;
  force?: boolean;
}

// -- pi RPC 事件类型（渲染层渲染所需的子集，字段名与 pi docs/rpc.md 对齐） --

/** assistant 消息内容块。 */
export type PiAssistantBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string }
  | { type: "toolCall"; id: string; name: string; arguments?: unknown };

/**
 * pi 消息。role 为 "user" | "assistant" | "toolResult" 等；
 * 各角色 content 块结构不同，渲染层按 type 收窄（assistant 块见 PiAssistantBlock）。
 */
export interface PiChatMessage {
  role: string;
  content: unknown[];
  /** assistant 专用：pi stopReason（error / aborted / length / stop / toolUse 等）。 */
  stopReason?: string;
  /** assistant 专用：失败原文（stopReason 为 error/aborted 时由 pi 填入）。 */
  errorMessage?: string;
  /** assistant 专用：本次调用的 token 用量与成本（磁盘 JSONL 与 message_end 均携带）。 */
  usage?: PiUsage;
  /** assistant 专用：模型供应商标识（如 anthropic / newapi）。 */
  provider?: string;
  /** assistant 专用：模型 id（如 claude-sonnet-4）。 */
  model?: string;
  /** toolResult 专用：对应 assistant toolCall 的 id（磁盘 JSONL 写在 message 上）。 */
  toolCallId?: string;
  /** toolResult 专用：工具名（如 bash / read）。 */
  toolName?: string;
  /** toolResult 专用：是否失败。 */
  isError?: boolean;
  /**
   * toolResult 专用：该工具运行期间通过 `ctx.executeTool()` 调过的其他工具
   * （codemode 脚本里的 MCP 调用走这条）。pi 的有界记录，完整 results 不在其中。
   */
  nestedCalls?: PiNestedToolCalls;
  /** 磁盘 JSONL 解析出的 unix ms 时间戳（历史装载合成 run 边界用）。 */
  timestamp?: number;
  /**
   * 自定义消息专用（`role: "custom"`，docs/design/129 §8.4）：扩展定义的消息类型
   * （如 `bash-job`），渲染层据此选择标签与图标；未知类型按通用通知渲染。
   */
  customType?: string;
  /** 自定义消息专用：`false` = 进上下文但界面不显示（pi 的 display 语义）。 */
  display?: boolean;
}

/** 嵌套调用保留身份和有界编辑参数，供实时与历史文件改动汇总使用。 */
export interface PiNestedToolCall {
  /** 工具全名；MCP 为 `mcp__<server>__<tool>`。 */
  name: string;
  id?: string;
  status?: "ok" | "error" | "unfinished";
  /** 仅 edit/write 保留；仍受 pi 的单条和总量预算约束。 */
  arguments?: unknown;
  /** 实时事件中确认的改动统计；pi 历史缺少结果时由 arguments 估算。 */
  fileChange?: {
    path: string;
    additions: number | null;
    deletions: number | null;
  };
}

/** 一次工具调用内部的嵌套调用记录（pi ToolResultMessage.nestedCalls 子集）。 */
export interface PiNestedToolCalls {
  calls: PiNestedToolCall[];
  /** false = 记录被截断或还有未完成的调用。 */
  complete?: boolean;
}

/** message_update 携带的流式 delta（pi assistantMessageEvent 子集）。 */
export type PiStreamDelta =
  | { type: "text_start"; contentIndex?: number }
  | { type: "text_delta"; delta: string; contentIndex?: number }
  | { type: "text_end"; content?: string; contentIndex?: number }
  | { type: "thinking_start"; contentIndex?: number }
  | { type: "thinking_delta"; delta: string; contentIndex?: number }
  | { type: "thinking_end"; content?: string; contentIndex?: number }
  | {
      type: "toolcall_start";
      id: string;
      toolName: string;
      contentIndex?: number;
    }
  | { type: "toolcall_delta"; delta: string; contentIndex?: number }
  | {
      type: "toolcall_end";
      id?: string;
      toolName?: string;
      contentIndex?: number;
    };

/** message_update / compaction 携带的 usage（字段名与 pi rpc.md 对齐）。 */
export interface PiUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
}

/** pi RPC 事件（主进程白名单转发的子集；未列出的事件丢弃）。 */
export type PiAgentEvent =
  | { type: "agent_start" }
  /** willRetry=true 表示还有自动重试/压缩续跑，run 不应视为终态。 */
  | { type: "agent_end"; willRetry?: boolean }
  /**
   * 会话级 run 的收口点：pi 在此之后不会再有自动工作（自动重试、溢出压缩恢复、
   * steering/follow-up、`agent_before_settle` 续跑都已落定）。
   * `aborted` 是「用户中断」的权威真值；缺省表示旧版 pi 未提供该字段，
   * 消费方只在 `=== true` 时按中断处理，其余回退 stopReason／文案启发式。
   */
  | { type: "agent_settled"; aborted?: boolean }
  /** 插话 / 稍后队列变化；两个字段都是当前队列的**全量**快照。 */
  | ({ type: "queue_update" } & PiQueuedMessages)
  /**
   * 会话档位变化（扩展调用 setThinkingLevel、切模型被 pi clamp 等）：
   * PiDesk 自己发起的设置也走这里，渲染层据此对账芯片。
   */
  | { type: "thinking_level_changed"; level: ThinkingLevelId }
  | { type: "message_start"; message: PiChatMessage }
  | {
      type: "message_update";
      /** 流式 partial 的 assistant 消息（usage 随 chunk 更新，嵌在 message 内而非事件顶层）。 */
      message?: PiChatMessage;
      assistantMessageEvent: PiStreamDelta;
    }
  | { type: "message_end"; message: PiChatMessage }
  /** 会话名变化（`/name`、扩展或本应用 rename）；name 缺省表示已清除。 */
  | { type: "session_info_changed"; name?: string }
  | {
      type: "tool_execution_start";
      toolCallId: string;
      toolName: string;
      args?: unknown;
      /** 由另一个工具（如 codemode 脚本）发起时，指向发起方的 toolCallId。 */
      parentToolCallId?: string;
    }
  | {
      type: "tool_execution_update";
      toolCallId: string;
      partialResult?: unknown;
      parentToolCallId?: string;
    }
  | {
      type: "tool_execution_end";
      toolCallId: string;
      toolName?: string;
      result?: unknown;
      isError?: boolean;
      /** execute() 实测耗时（毫秒，单调钟）；工具未实际执行时 pi 不携带该字段。 */
      durationMs?: number;
      parentToolCallId?: string;
    }
  | {
      type: "auto_retry_start";
      attempt: number;
      maxAttempts: number;
      errorMessage?: string;
    }
  /** success=false 时 finalError 为最终失败原因（重试次数耗尽）。 */
  | {
      type: "auto_retry_end";
      success?: boolean;
      attempt?: number;
      finalError?: string;
    }
  | { type: "compaction_start"; reason?: string }
  | {
      type: "compaction_end";
      reason?: string;
      aborted?: boolean;
      willRetry?: boolean;
      errorMessage?: string;
      result?: {
        summary?: string;
        tokensBefore?: number;
        estimatedTokensAfter?: number;
        usage?: PiUsage;
        /**
         * 扩展压缩标记：`pidesk.noop-compaction` = 扩展（yoki-newapi）判定网关退化响应后
         * 跳过的空压缩（docs/design/47 P0 / 48 F2）；渲染层据此换文案、不显示 before→after。
         */
        details?: { kind?: string };
      };
    };

/**
 * 会话推送消息格式（AGENTS.md 固定 + 实例 id；对齐终端多 Tab）。
 * eventBatch 为高频流式事件合批；渲染层按 sessionId 路由到对应桶。
 */
export type SessionPushMessage =
  | { sessionId: SessionId; type: "event"; payload: PiAgentEvent }
  | { sessionId: SessionId; type: "eventBatch"; payload: PiAgentEvent[] }
  | { sessionId: SessionId; type: "exit"; payload: number }
  | { sessionId: SessionId; type: "error"; payload: string };

/** 空闲关闭的正常分支；无法确认空闲时保留实例，RPC 失败仍走错误信封。 */
export type SessionDisposeIdleResult = "ended" | "busy" | "not-running";

/** 会话历史条目（pi JSONL 会话文件的摘要）。 */
export interface SessionSummary {
  /** 会话 JSONL 文件绝对路径（恢复会话用）。 */
  file: string;
  /**
   * pi JSONL 头部 id（历史命名域）。
   * 与运行时 `SessionId` 不同：主进程 sessions Map 一律用 SessionId，禁止用本字段查 Map。
   */
  id: string;
  /** 会话开始时间（Unix ms）。 */
  startedAt: number;
  /** 最后一条消息条目的时间（Unix ms），没有消息时回退文件写入时间；改名 / 切换元数据不改变它。 */
  updatedAt: number;
  /** 首条用户消息文本（渲染层自行截断）；尚无消息为 null。 */
  firstUserMessage: string | null;
  /** 最新用户提示词（最多 256 字符；图片等非文本输入为 null）。 */
  latestUserMessage?: string | null;
  /** pi 会话名（JSONL 最后一条 session_info）；未命名为 null。标题优先取它。 */
  sessionName: string | null;
  /** 会话工作目录（pi JSONL 头部 `cwd` 字段）；旧格式缺失时为 null。 */
  cwd: string | null;
}

// ---------------------------------------------------------------------------
// 会话后台进程监控与回收（docs/design/37）
// ---------------------------------------------------------------------------

/** 登记项状态：alive 可停止；ignored 本 session 不再展示。 */
export type ManagedProcessStatus = "alive" | "exited" | "killed" | "ignored";

/**
 * 登记口径（docs/design/133）：`service` = 命令行命中服务启发式，1s 复核即登记；
 * `job` = 同一 bash 边界里没命中启发式、但活过整个复核窗的进程（长下载 / 转码 / clone）。
 * 后者是「扩展把命令转了后台」而不是「用户起了个服务」，界面要分开说。
 */
export type ProcessOrigin = "service" | "job";

/** 会话启动后仍存活的后台项目进程登记项（落盘与启动收养见 docs/design/133 §3）。 */
export interface ManagedProcess {
  /** 登记主键：`${sessionId}:${pid}:${startMs}`。 */
  id: string;
  /** 归属会话运行时实例 id。 */
  sessionId: SessionId;
  pid: number;
  /** 登记时的父 PID（展示/调试用）。 */
  ppid: number;
  /** 完整命令行（kill 前比对防 PID 复用）。 */
  commandLine: string;
  /** 镜像名，如 node.exe。 */
  name: string;
  /** 进程 CreationDate → Unix ms。 */
  startedAt: number;
  /** 首次登记时间（Unix ms）。 */
  registeredAt: number;
  /** 触发登记的 bash toolCallId（追溯用）。 */
  sourceToolCallId?: string;
  /** 为什么被登记（service / job），决定界面标签与文案。 */
  origin: ProcessOrigin;
  status: ManagedProcessStatus;
  /** 观测到进程消失的时间（Unix ms）；仅 exited / killed 翻转时记录，ignored 与 alive 不带。 */
  endedAt?: number;
}

/** 停止单个登记项的结果。 */
export interface ProcStopResult {
  /** kill 后是否仍存活（含 PID 复用拒绝 kill 的情况）。 */
  stillAlive: boolean;
  /** 人类可读提示（如「进程已变化，未终止」）；无则省略。 */
  message?: string;
}

/** 进程详情里的子孙进程行（Win32_Process 子集，不含根）。 */
export interface ProcDetailRow {
  pid: number;
  ppid: number;
  name: string;
  commandLine: string;
  startedAt: number;
  /** 该子进程工作集合（字节）；枚举缺失时为 0。 */
  workingSet?: number;
  /** 轮询窗口内的 CPU 使用率（%）；首轮采样无差值时为 null。 */
  cpuPercent?: number | null;
}

/** 进程详情里的 TCP 端点（Get-NetTCPConnection 子集）。 */
export interface ProcEndpoint {
  /** 归属进程（根或子孙）。 */
  pid: number;
  localAddress: string;
  localPort: number;
  remoteAddress: string | null;
  remotePort: number | null;
  /** Listen / Established / TimeWait…（系统原文）。 */
  state: string;
}

export interface ProcDetailRequest {
  sessionId: SessionId;
  id: string;
}

/**
 * 进程内部信息（详情页签用）：子树 + TCP 端点 + 内存。
 * 只是查询瞬间的快照；实时 stdout 无法读取（docs/design/37 §1.3）。
 */
export interface ProcDetail {
  /** 查询时刻（Unix ms）。 */
  at: number;
  /** 根进程仍存活，且命令行/启动时间与登记值一致（防 PID 复用）。 */
  alive: boolean;
  /** 子孙进程（不含根；上限由主进程截断）。 */
  descendants: ProcDetailRow[];
  /** 根 + 子孙拥有的 TCP 端点（监听优先，上限由主进程截断）。 */
  ports: ProcEndpoint[];
  /** 端口查询是否成功；false 时 ports 为空不代表「没有端点」。 */
  portsReadable: boolean;
  /** 根 + 子孙工作集合计（字节）；读不到为 0。 */
  memoryBytes: number;
  /** 根 + 子孙的进程数。 */
  processCount: number;
  /** 轮询窗口内的 CPU 使用率合计（%，根 + 子孙）；首轮采样无差值时为 null。 */
  cpuPercent?: number | null;
  /** 该登记项有 pi-bash-jobs 作业日志（job 档），详情页签可开实时输出跟随。 */
  jobLogAvailable?: boolean;
}

export const PROC_IPC = {
  /** 列出该会话登记项（含 status；主进程先 lazy 复核存活）。 */
  list: "pidesk:proc:list",
  /** 停止单个（taskkill /T）。 */
  stop: "pidesk:proc:stop",
  /** 标记忽略，本 session 不再展示。 */
  ignore: "pidesk:proc:ignore",
  /** 批量停止（dispose 确认后的「一并结束」）。 */
  stopAll: "pidesk:proc:stopAll",
  /** 进程详情（子树 / 端口 / 内存）；详情页签可见时轮询。 */
  detail: "pidesk:proc:detail",
  /** 主进程推送：登记/状态变化合批（约 200ms）。 */
  changed: "pidesk:proc:changed",
  /** 上次非正常退出的残留提示（§5.4 P0）；消费一次即 false。 */
  residualNotice: "pidesk:proc:residualNotice",
  /** 开始 tail 作业日志（方案 B）；返回 { logPath }，无作业日志时 logPath 为 null。 */
  outputStart: "pidesk:proc:outputStart",
  /** 停止 tail 作业日志（页签隐藏 / 切换选中 / 卸载都要调）。 */
  outputStop: "pidesk:proc:outputStop",
  /** 主进程推送：作业日志增量（约 300ms 合批）。走 proc 独立域，不进会话事件白名单。 */
  output: "pidesk:proc:output",
} as const;

export interface ProcListRequest {
  sessionId: SessionId;
}

export interface ProcIdRequest {
  id: string;
}

export interface ProcStopAllRequest {
  sessionId: SessionId;
}

export interface ProcStopAllResult {
  stopped: number;
}

/** 后台进程变化推送（独立域，不改 SessionPushMessage 固定结构）。 */
export interface ProcPushMessage {
  sessionId: SessionId;
  processes: ManagedProcess[];
}

/** 实时输出跟随启动请求（方案 B）。 */
export interface ProcOutputStartRequest {
  id: string;
}

/** 跟随启动结果：logPath 供「打开日志文件」；无 pi-bash-jobs 作业日志时为 null。 */
export interface ProcOutputStartResult {
  logPath: string | null;
}

/**
 * 作业日志增量推送（proc 独立域）。id 是登记项 id（与 detail 请求一致）；
 * data 的 payload 是自上次推送以来的增量文本（首帧可能从文件尾部 64KB 起步）；
 * ended 表示作业已结束、跟随终止，渲染层收到后不再续订。
 */
export interface ProcOutputPushMessage {
  sessionId: SessionId;
  id: string;
  type: "data" | "ended";
  payload: string;
}

/** 实时输出通道的字节口径：主进程单帧读入上限 = 渲染层展示保留的尾部（两侧同一契约）。 */
export const PROC_OUTPUT_TAIL_CAP = 64 * 1024;

// ---------------------------------------------------------------------------
// 独立终端（node-pty）
// ---------------------------------------------------------------------------

export const TERMINAL_IPC = {
  create: "pidesk:terminal:create",
  input: "pidesk:terminal:input",
  resize: "pidesk:terminal:resize",
  dispose: "pidesk:terminal:dispose",
  /** 主进程推送：终端流式输出；多实例附加 id 区分（AGENTS.md）。 */
  output: "pidesk:terminal:output",
} as const;

/** The pty and every terminal view start with the same character grid. */
export const INITIAL_TERMINAL_SIZE = { cols: 80, rows: 24 } as const;

export interface TerminalWindowsPty {
  backend: "conpty" | "winpty";
  buildNumber: number;
}

export interface TerminalCreateResult {
  id: string;
  /** Present only for Windows terminals; controls xterm's ConPTY resize behavior. */
  windowsPty?: TerminalWindowsPty;
}

export interface TerminalCreateRequest {
  /** 终端工作目录；缺省时落到用户主目录。 */
  cwd?: string;
}

/** 终端流式输出消息格式（AGENTS.md 固定 + 实例 id）。 */
export interface TerminalPushMessage {
  id: string;
  type: "data" | "exit" | "error";
  payload: string | number;
}

// ---------------------------------------------------------------------------
// 扩展 / pi packages（docs/design/07）
// ---------------------------------------------------------------------------

export type PiPackageSourceKind = "npm" | "git" | "local";
export type PiPackageScope = "user" | "project";

export type PiPackageResourceKind = "extensions" | "skills" | "prompts" | "themes";

/** 包内资源计数（读 package.json 的 pi 清单 + 约定目录粗扫）。 */
export interface PiPackageResourceCounts {
  extensions: number;
  skills: number;
  prompts: number;
  themes: number;
}

/** 包内单条资源（磁盘上实际存在的扩展文件 / 技能目录 / 提示模板 / 主题）。 */
export interface PiPackageResourceItem {
  /** 展示名（index 文件取父目录名，其余去掉资源后缀）。 */
  name: string;
  /** 绝对路径。 */
  path: string;
  /** 相对包根的路径（`/` 分隔），同名资源消歧用。 */
  relativePath: string;
  /** 是否被 settings 过滤启用（包整体停用时全部为 false）。 */
  enabled: boolean;
}

/** 与 PiPackageResourceCounts 对应的明细列表。 */
export type PiPackageResourceItems = Record<PiPackageResourceKind, PiPackageResourceItem[]>;

/** settings.packages 中的一项（字符串或对象形式归一后的展示模型）。 */
export interface PiPackageEntry {
  /** settings 原始 source 字符串。 */
  source: string;
  kind: PiPackageSourceKind;
  /** 展示名（npm 包名 / repo 路径 / 本地 basename）。 */
  name: string;
  /** 是否以「加载全部资源」形式启用；停用项在 settings 里写成空过滤对象。 */
  enabled: boolean;
  /** 安装路径是否存在于磁盘。 */
  installed: boolean;
  /** 推导的安装目录；无法推导为 null。 */
  installPath: string | null;
  version: string | null;
  description: string | null;
  resources: PiPackageResourceCounts;
  /** 与 resources 计数对应的明细（仅磁盘上存在的项）。 */
  resourceItems: PiPackageResourceItems;
}

/**
 * pi 自动发现的本地资源目录（全局）。
 * - extensions / skills / prompts / themes：agentDir 下的同名目录
 * - sharedSkills：`~/.agents/skills`，Agent Skills 标准的跨工具共享目录
 */
export type PiLocalResourceKind = "extensions" | "skills" | "sharedSkills" | "prompts" | "themes";

export interface PiLocalResourceItem {
  /** 展示名：技能取目录名，其余取去掉约定后缀的文件名。 */
  name: string;
  /** 资源绝对路径（技能为 SKILL.md）。 */
  path: string;
  /** 相对 pi 匹配基准目录的路径（`/` 分隔），启停写进 settings 的正是它。 */
  relativePath: string;
  enabled: boolean;
}

export interface PiLocalResourceDir {
  kind: PiLocalResourceKind;
  path: string;
  exists: boolean;
  /** 目录内可逐项启停的资源；目录不存在时为空。 */
  items: PiLocalResourceItem[];
}

/** 本地资源目录内单资源启停（写 settings.extensions/skills/prompts/themes）。 */
export interface PiLocalResourceSetEnabledRequest {
  kind: PiLocalResourceKind;
  /** 资源绝对路径（技能为 SKILL.md）。 */
  path: string;
  enabled: boolean;
}

export interface PiPackagesSnapshot {
  user: PiPackageEntry[];
  project: PiPackageEntry[];
  localResources: PiLocalResourceDir[];
  /** ~/.pi/agent（或 PI_CODING_AGENT_DIR）。 */
  agentDir: string;
}

export interface PiPackageInstallRequest {
  source: string;
  /** true = `pi install -l`，写入项目 .pi/settings.json。 */
  local?: boolean;
  /** 项目作用域时的工作目录。 */
  cwd?: string | null;
}

export interface PiPackageRemoveRequest {
  source: string;
  local?: boolean;
  cwd?: string | null;
}

export interface PiPackageSetEnabledRequest {
  source: string;
  scope: PiPackageScope;
  enabled: boolean;
  /** scope=project 时必填。 */
  cwd?: string | null;
}

/** 包内单资源启停（写 settings.packages 对象过滤）。 */
export interface PiPackageSetResourceEnabledRequest {
  source: string;
  scope: PiPackageScope;
  kind: PiPackageResourceKind;
  /** 相对包根的路径（`/` 分隔）。 */
  relativePath: string;
  enabled: boolean;
  cwd?: string | null;
}

/** 安装/卸载子进程推送：日志行 + 退出。 */
export type ExtensionPushMessage =
  | { type: "log"; payload: string }
  | { type: "exit"; payload: { code: number | null; ok: boolean } }
  | { type: "error"; payload: string };

export const EXTENSION_IPC = {
  /** 读取已安装包快照（user + project + 本地资源目录）。 */
  list: "pidesk:extension:list",
  /** 安装 package（spawn `pi install`）。 */
  install: "pidesk:extension:install",
  /** 卸载 package（spawn `pi remove`）。 */
  remove: "pidesk:extension:remove",
  /** 启停 package（写 settings.packages）。 */
  setEnabled: "pidesk:extension:setEnabled",
  /** 包内单资源启停（对象过滤）。 */
  setResourceEnabled: "pidesk:extension:setResourceEnabled",
  /** 本地资源目录内单资源启停（settings 数组的 +/- 精确模式）。 */
  setLocalResourceEnabled: "pidesk:extension:setLocalResourceEnabled",
  /** 主进程推送：安装/卸载子进程日志。 */
  output: "pidesk:extension:output",
} as const;

// ---------------------------------------------------------------------------
// 文件系统
// ---------------------------------------------------------------------------

export type FsEntryKind = "dir" | "file";

export interface FsEntry {
  name: string;
  kind: FsEntryKind;
}

export interface FsListResult {
  entries: FsEntry[];
  /** 目录项超过单次上限时为 true，提示渲染层折叠展示。 */
  truncated: boolean;
}

/** 文本预览（代码高亮）。 */
export interface FsReadTextResult {
  kind: "text";
  content: string;
  truncated: boolean;
  /** 原始文件字节数（用于标题栏展示）。 */
  byteLength: number;
  /**
   * 读取瞬间的文件 mtime（ms）。侧栏就地编辑把它当冲突检测基线：
   * 保存时磁盘 mtime 与之不同 = 文件已被外部（pi 子进程 / 另一个编辑器）改过。
   */
  mtimeMs: number;
}

/** 图片预览（data URL，CSP img-src 已放行 data:）。 */
export interface FsReadImageResult {
  kind: "image";
  dataUrl: string;
  mime: string;
  byteLength: number;
}

/** 侧栏图片预览：进程内有效、绑定磁盘版本的 URL，不经 IPC 传输图片内容。 */
export interface FsPreviewImageResult {
  kind: "image";
  url: string;
  mime: string;
  byteLength: number;
}

/** 音视频预览仅返回版本化的流 URL，不将文件字节放入 IPC。 */
export interface FsPreviewMediaResult {
  kind: "media";
  mediaKind: MediaKind;
  url: string;
  mime: string;
  byteLength: number;
}

/** 侧栏专用读取结果；原 read/dataUrl 接口仍供附件、Markdown 与保存流程使用。 */
export type FsPreviewResult =
  | Exclude<FsReadResult, FsReadImageResult>
  | FsPreviewImageResult
  | FsPreviewMediaResult;

/** PDF 页面数据，供渲染层 PDF.js 只读绘制。 */
export interface FsReadPdfResult {
  kind: "pdf";
  data: Uint8Array;
  byteLength: number;
}

/** 二进制/不可预览：仅元信息，渲染层给占位与「系统打开」。 */
export interface FsReadBinaryResult {
  kind: "binary";
  byteLength: number;
  mime?: string;
}

/** Office payloads stay read-only; unavailable files still retain the system-open action. */
export type FsReadOfficeResult = { kind: "office"; byteLength: number } & (
  | { status: "ready"; format: OfficePreviewFormat; data: Uint8Array }
  | { status: "unavailable"; reason: OfficePreviewIssue }
);

export type FsReadResult =
  | FsReadTextResult
  | FsReadImageResult
  | FsReadPdfResult
  | FsReadOfficeResult
  | FsReadBinaryResult;

/** 文本文件写盘请求（右侧文件面板就地编辑，docs/design/141）。 */
export interface FsSaveTextRequest {
  path: string;
  content: string;
  /** 打开 / 上次保存时读到的 mtime；与磁盘不一致即冲突。 */
  expectedMtimeMs: number;
  /** 用户在冲突提示里选择「覆盖磁盘」时置 true（唯一绕过 mtime 校验的方式）。 */
  force?: boolean;
}

/**
 * 写盘结果。冲突不是错误（不 throw），由渲染层决定覆盖还是重新加载：
 * 主进程是唯一权威判定方，渲染层不得自己 stat 后再放行。
 */
export type FsSaveTextResult =
  | {
      status: "saved" /** 写入后的 mtime，作为下次保存的新基线。 */;
      mtimeMs: number;
      byteLength: number;
    }
  | { status: "conflict" /** 磁盘现状 mtime。 */; mtimeMs: number };

/** 搜索结果：绝对路径 + 相对根目录的显示路径（/ 分隔）。 */
export interface FsSearchHit {
  path: string;
  displayPath: string;
  /** 文件或文件夹（@ 引用两者都要）。 */
  kind: FsEntryKind;
}

export const FS_IPC = {
  /** 列出目录（文件夹在前、字母序）。 */
  list: "pidesk:fs:list",
  /** 只读读取文件，按文本、图片、PDF、Office 或二进制分流（有大小上限）。 */
  read: "pidesk:fs:read",
  /** 侧栏读取：图片与音视频只签发流式 URL，其他文件沿用 read 结果。 */
  preview: "pidesk:fs:preview",
  /** 覆盖写入文本文件（就地编辑保存；带 mtime 冲突判定）。 */
  save: "pidesk:fs:save",
  /** 递归按文件名模糊搜索（跳过 node_modules/.git 等）。 */
  search: "pidesk:fs:search",
  /** 打开系统文件选择器（pi 可执行路径等场景）。 */
  pickFile: "pidesk:fs:pickFile",
  /** 用系统默认应用打开路径（目录/文件均可；会话 FileLink 与侧栏共用）。 */
  openPath: "pidesk:fs:openPath",
  /** 用 VS Code 打开目录（顶栏工作区按钮）；未安装时返回可读错误。 */
  openInVsCode: "pidesk:fs:openInVsCode",
  /** 在系统资源管理器中定位并选中路径（文件树右键动作）。 */
  reveal: "pidesk:fs:reveal",
  /** 把 data URL 图片落盘到系统「下载」目录（lightbox 右键「保存图片」）。 */
  saveImageToDownloads: "pidesk:fs:saveImageToDownloads",
  /** 订阅目录变动：开始监听某个已展开目录（主进程引用计数）。 */
  watch: "pidesk:fs:watch",
  /** 取消监听某目录（引用计数归零时关闭 watcher）。 */
  unwatch: "pidesk:fs:unwatch",
  /** 主进程推送：受影响的目录绝对路径集合（150ms 合批，已过滤忽略目录）。 */
  changed: "pidesk:fs:changed",
} as const;

/** 目录监听订阅/退订请求。 */
export interface FsWatchRequest {
  /** 要监听/退订的目录绝对路径。 */
  dir: string;
}

/** 目录变动推送：目录集合供文件树失效；路径完整时附带变更项供单文件订阅者过滤。 */
export interface FsWatchPushMessage {
  dirs: string[];
  /** 所有 watcher 事件均带文件名且未超出上限时提供；缺省表示需按目录级保守处理。 */
  paths?: string[];
}

/** 保存图片请求：`dataUrl` 必须是 `data:image/...;base64,`；`name` 为用户可见文件名，属不可信输入，由主进程净化。 */
export interface FsSaveImageRequest {
  dataUrl: string;
  name?: string;
}

/** 保存图片结果：落盘绝对路径、实际写入的文件名、所在目录（供「在文件夹中显示」直接喂 openPath）。 */
export interface FsSaveImageResult {
  path: string;
  name: string;
  dir: string;
}

// ---------------------------------------------------------------------------
// Git 审查（基于工作区变更的 Review，docs/design/04）
// ---------------------------------------------------------------------------

export const GIT_IPC = {
  /** 读取仓库状态与变更列表（staged / unstaged / untracked 三层）。 */
  status: "pidesk:git:status",
  /** 读取单个文件的 diff（按 layer 决定 diff 基线）。 */
  diff: "pidesk:git:diff",
  /** 拍摄当前工作区完整快照（含未跟踪），返回 tree OID，供「上一轮更改」回滚。 */
  snapshot: "pidesk:git:snapshot",
  /** 将指定路径还原到快照时刻；快照中不存在的路径会被删除。 */
  rollback: "pidesk:git:rollback",
  /** 对比工作区路径与指定快照（撤销冲突检测 / 还原-删除分类）。 */
  compareSnapshot: "pidesk:git:compareSnapshot",
  /** 列出本地分支 + 当前分支 + 未提交变更文件数（输入栏 Git 芯片）。 */
  branches: "pidesk:git:branches",
  /** 检出分支；`create` 为 true 时先创建。 */
  checkout: "pidesk:git:checkout",
  /** 读取提交图（只读 log，含父节点用于泳道布局）。 */
  log: "pidesk:git:log",
  /** 只在展开图谱行后按完整提交 OID 读取正文，不含标题。 */
  commitBody: "pidesk:git:commitBody",
  /** 暂存指定路径（git add）。 */
  stage: "pidesk:git:stage",
  /** 取消暂存指定路径。 */
  unstage: "pidesk:git:unstage",
  /** 丢弃指定路径的本地改动（还原到 HEAD / 删除未跟踪）。 */
  discard: "pidesk:git:discard",
  /** 提交已暂存改动（手写提交信息，不做 AI 生成）。 */
  commit: "pidesk:git:commit",
  /** 读取推送计划（remote / branch / 领先提交数），供二次确认复述。 */
  pushPlan: "pidesk:git:pushPlan",
  /** 推送当前分支到远程。 */
  push: "pidesk:git:push",
} as const;

export interface GitBranchInfo {
  name: string;
  current: boolean;
}

export interface GitBranchesResult {
  /** 仓库根目录；cwd 不是 git 仓库时为 null。 */
  repoRoot: string | null;
  current: string | null;
  branches: GitBranchInfo[];
  /** 未提交变更文件数（staged + unstaged + untracked 去重路径）。 */
  dirtyCount: number;
}

export interface GitCheckoutRequest {
  cwd: string;
  branch: string;
  /** 为 true 时 `git checkout -b`。 */
  create?: boolean;
}

/** 变更所属的 diff 层：staged=HEAD→Index，unstaged=Index→工作区，untracked=未跟踪。 */
export type GitChangeLayer = "staged" | "unstaged" | "untracked";

export type GitChangeStatus =
  | "added"
  | "modified"
  | "deleted"
  | "renamed"
  | "copied"
  | "conflicted"
  | "untracked";

/** 本轮差异的两端快照；详情读取同一对 tree，避免退回 HEAD/暂存区基线。 */
export interface GitSnapshotRange {
  before: string;
  after: string;
}

/**
 * 单个文件的变更条目。
 * 同一文件可同时具有 staged 与 unstaged 变更，会各生成一条（不合并，避免丢层）。
 */
export interface GitChange {
  /** 仓库相对路径（/ 分隔）；rename/copy 为新路径。 */
  path: string;
  /** rename/copy 的原路径；其余为 null。 */
  oldPath: string | null;
  status: GitChangeStatus;
  layer: GitChangeLayer;
  /** 新增行数；二进制或无法统计时为 null。 */
  additions: number | null;
  deletions: number | null;
  /** 仅快照差异条目携带；普通工作区条目仍按 layer 读取 diff。 */
  snapshot?: GitSnapshotRange;
}

export interface GitStatusResult {
  /** 仓库根目录（绝对路径）；cwd 不是 git 仓库时为 null 且 changes 为空。 */
  repoRoot: string | null;
  changes: GitChange[];
  /** 指定轮前 tree 时返回内容差异；同时指定轮末 tree 则固定比较两端，不混入轮后编辑。 */
  snapshotChanges?: GitChange[];
  /** 当前 HEAD commit OID；空仓库或非仓库为 null。用于识别提交后作废回滚快照。 */
  headOid: string | null;
}

export interface GitDiffRequest {
  /** 会话工作目录（用于定位仓库根）。 */
  cwd: string;
  /** 变更后的仓库相对路径（/ 分隔）。 */
  path: string;
  /** rename/copy 的原路径；rename diff 需要同时传入新旧路径才能配对。 */
  oldPath?: string | null;
  layer: GitChangeLayer;
  /** 指定时读取两个快照之间的 diff；省略时沿用 layer 基线。 */
  snapshot?: GitSnapshotRange;
  /** 仅普通 staged diff 可用：同时核对新旧路径的工作区内容与暂存区是否一致。 */
  verifyWorktree?: boolean;
}

export interface GitDiffLine {
  kind: "context" | "add" | "del";
  /** 行内容（不含 +/- 前缀与行尾换行）。 */
  text: string;
  oldLine: number | null;
  newLine: number | null;
  /** 该内容行后是否出现 Git 的 `\\ No newline at end of file` 标记。 */
  noNewline?: boolean;
  /** 原文件该行的换行风格；无末尾换行的行不设置。 */
  lineEnding?: "lf" | "crlf";
}

export interface GitDiffHunk {
  /** "@@ -a,b +c,d @@" 原文。 */
  header: string;
  lines: GitDiffLine[];
}

export interface GitFileDiff {
  path: string;
  oldPath: string | null;
  /** git 判定为二进制文件（不提供 hunks）。 */
  binary: boolean;
  /** 合并冲突文件（combined diff，不做 hunk 解析）。 */
  conflicted: boolean;
  /** 输出超过上限被截断。 */
  truncated: boolean;
  /** hunks 为空且非 binary/conflicted 时表示内容无差异（如纯重命名）。 */
  hunks: GitDiffHunk[];
  /** 仅 verifyWorktree 请求返回；包含暂存区中已不存在、却在工作区重新创建的路径。 */
  worktreeMatchesIndex?: boolean;
}

/** 工作区完整快照（含未跟踪文件）；tree OID 可用于后续还原。 */
export interface GitSnapshotResult {
  /** 实际 Git 工作树根，用于识别不同 cwd 的并发轮次。 */
  repoRoot?: string | null;
  /** git tree OID；cwd 不是仓库时为 null。 */
  treeOid: string | null;
  /** 拍摄快照时的 HEAD OID；空仓库为 null。HEAD 变化（已提交）后应作废该快照。 */
  headOid: string | null;
}

export interface GitRollbackRequest {
  cwd: string;
  /** snapshot 返回的 tree OID。 */
  treeOid: string;
  /** 执行回滚前必须仍等于快照创建时的 HEAD；空仓库快照为 null。 */
  expectedHeadOid: string | null;
  /** 确认时读取的工作区内容；提供时必须覆盖全部 paths，执行前逐项复核。 */
  expectedWorktree?: { path: string; oid: string | null }[];
  /** 需要还原的仓库相对路径（rename 应同时包含新旧路径）。 */
  paths: string[];
}

export interface GitRollbackResult {
  /** 从快照写回内容的文件数。 */
  restored: number;
  /** 快照中不存在、被删除的文件数（agent 本轮新建）。 */
  deleted: number;
}

export interface GitCompareSnapshotRequest {
  /** 会话工作目录（用于定位仓库根）。 */
  cwd: string;
  /** 对照的 snapshot tree OID。 */
  treeOid: string;
  /** 仓库相对路径（/ 分隔）。 */
  paths: string[];
}

export interface GitCompareItem {
  path: string;
  /** 快照中是否存在该路径（文件）。 */
  inSnapshot: boolean;
  /** 工作区当前是否存在该文件。 */
  inWorktree: boolean;
  /** 按 Git clean filter 读取的当前内容标识；文件不存在时为 null。 */
  worktreeOid: string | null;
  /** 工作区与快照在存在性或内容上是否不同。 */
  differs: boolean;
}

export interface GitCompareSnapshotResult {
  items: GitCompareItem[];
}

/** 图谱中的单条提交。 */
export interface GitCommit {
  /** 完整 OID。 */
  oid: string;
  /** 短 OID（展示用）。 */
  shortOid: string;
  /** 提交标题（单行 subject）。 */
  subject: string;
  authorName: string;
  /** 作者邮箱（git log %ae；主进程用它对齐 GitHub commits 的作者头像）。 */
  authorEmail: string;
  /**
   * 作者头像 data URL（登录 + GitHub remote 时由主进程解析下载）。
   * null = 未登录 / 非 GitHub remote / 解析失败 → 渲染层「用户名首字母」色块。
   */
  avatarDataUrl: string | null;
  /** Unix 秒。 */
  authorTime: number;
  /** 父提交 OID 列表（root 为空；merge ≥2）。 */
  parentOids: string[];
  /** 指向该提交的本地分支 / 当前 HEAD 标记（装饰名，不含 remotes/）。 */
  refs: string[];
  /** 是否为 HEAD。 */
  isHead: boolean;
  /** 是否为当前分支 tip（HEAD 所在分支的 tip）。 */
  isCurrentBranchTip: boolean;
}

export interface GitLogRequest {
  cwd: string;
  /** 最多返回的提交数；默认 200。 */
  maxCount?: number;
  /** 仅用于匹配本次运行中同仓库、同窗口大小的基线，不作为 Git 参数。 */
  baseRevision?: number;
}

export interface GitLogResult {
  /** 仓库根目录；cwd 不是 git 仓库时为 null。 */
  repoRoot: string | null;
  /** 空仓库（无 HEAD）时为空数组。 */
  commits: GitCommit[];
  /** 输出被 maxCount 截断。 */
  truncated: boolean;
  currentBranch: string | null;
}

/** 首次读取或基线失效时返回完整图谱；增量行按 Git 的最新顺序排列，数字指向基线行。 */
export type GitLogResponse =
  | { kind: "full"; revision: number; data: GitLogResult }
  | { kind: "unchanged"; revision: number }
  | {
      kind: "delta";
      baseRevision: number;
      revision: number;
      rows: (number | GitCommit)[];
      truncated: boolean;
      currentBranch: string | null;
    };

// ---------------------------------------------------------------------------
// Git 写操作（docs/design 30 §2.1）：暂存 / 取消暂存 / 丢弃 / 提交 / 推送
// ---------------------------------------------------------------------------

/** 暂存 / 取消暂存请求：paths 为仓库相对路径（/ 分隔）。 */
export interface GitStageRequest {
  cwd: string;
  paths: string[];
}

/** 暂存 / 取消暂存结果：受影响路径数。 */
export interface GitWriteResult {
  affected: number;
}

/** 丢弃本地改动请求：paths 为仓库相对路径（/ 分隔）。 */
export interface GitDiscardRequest {
  cwd: string;
  paths: string[];
}

/** 丢弃结果：还原到 HEAD 的文件数 + 删除的未跟踪文件数。 */
export interface GitDiscardResult {
  restored: number;
  removed: number;
}

/** 提交请求：message 为手写提交信息（多行以 \n 分隔）。 */
export interface GitCommitRequest {
  cwd: string;
  message: string;
}

/** 提交结果：新 HEAD 的 OID 与标题。 */
export interface GitCommitResult {
  oid: string;
  shortOid: string;
  subject: string;
}

/**
 * 推送计划（用于二次确认复述影响范围）。
 * remote / branch 均由主进程从仓库配置解析；存在歧义（多 remote 且无 upstream）时直接报错，不猜。
 */
export interface GitPushPlan {
  remote: string;
  /** 本地当前分支。 */
  branch: string;
  /** 远程分支名（通常与 branch 相同；upstream 可能不同名）。 */
  remoteBranch: string;
  /** 本地领先远程的提交数；无 upstream 时为 0。 */
  ahead: number;
  /** 当前分支是否已配置 upstream。 */
  hasUpstream: boolean;
}

/** 推送请求：remote / branch 必须显式给出（来自 pushPlan，不猜）。 */
export interface GitPushRequest {
  cwd: string;
  remote: string;
  branch: string;
  /** 无 upstream 时首推是否 `--set-upstream`。 */
  setUpstream?: boolean;
}

/** 推送结果：实际推送的 remote / branch。 */
export interface GitPushResult {
  remote: string;
  branch: string;
}

// ---------------------------------------------------------------------------
// 浏览器面板（docs/design/05：内嵌开发预览浏览器 + 元素拾取）
// ---------------------------------------------------------------------------

export const BROWSER_IPC = {
  respondPermission: "pidesk:browser:respondPermission",
  /** 地址导航（自动补全 scheme）。 */
  navigate: "pidesk:browser:navigate",
  /** 在侧栏浏览器中打开本地 HTML 文件（file:// 专用通道；地址栏导航仍限 http(s)）。 */
  openLocalFile: "pidesk:browser:openLocalFile",
  reload: "pidesk:browser:reload",
  /** Reload the expected active page and capture only after its own load succeeds. */
  reloadForReview: "pidesk:browser:reloadForReview",
  back: "pidesk:browser:back",
  forward: "pidesk:browser:forward",
  stop: "pidesk:browser:stop",
  /** 用系统默认浏览器打开当前 URL。 */
  openExternal: "pidesk:browser:openExternal",
  /** 视口截图（返回 PNG base64 + 落盘路径）。 */
  screenshot: "pidesk:browser:screenshot",
  /** 当前页 URL、视口和采集时间；只读，不截图或落盘。 */
  pageMetadata: "pidesk:browser:pageMetadata",
  /** 进入 / 退出元素拾取会话。 */
  pickStart: "pidesk:browser:pickStart",
  pickStop: "pidesk:browser:pickStop",
  /** 拾取会话内切换子模式（圈选 / 浏览，docs/design/06 §3.1）。 */
  setPickMode: "pidesk:browser:setPickMode",
  /** 只读检查器查询（docs/design/06 §4.4）：入参统一为 nodeId。 */
  inspectStyles: "pidesk:browser:inspectStyles",
  inspectBoxModel: "pidesk:browser:inspectBoxModel",
  inspectDomTree: "pidesk:browser:inspectDomTree",
  /** 样式热更改（docs/design/22）：写 PiDesk 调整样式表。 */
  stylePatch: "pidesk:browser:stylePatch",
  stylePatchClear: "pidesk:browser:stylePatchClear",
  stylePatchExport: "pidesk:browser:stylePatchExport",
  /** 渲染层同步面板宿主区域 bounds 与可见性（WebContentsView 需主进程手动定位）。 */
  setBounds: "pidesk:browser:setBounds",
  /** 响应式视口：width 为 null 表示清除模拟、跟随面板宽度。 */
  setViewport: "pidesk:browser:setViewport",
  /** 忽略缓存强制刷新。 */
  forceReload: "pidesk:browser:forceReload",
  /** 打开页面 DevTools（独立窗口）。 */
  openDevTools: "pidesk:browser:openDevTools",
  /** 页面缩放（1 = 100%）。 */
  setZoom: "pidesk:browser:setZoom",
  /** 清除 persist:browser 分区 Cookie。 */
  clearCookies: "pidesk:browser:clearCookies",
  /** 清除 persist:browser 分区 HTTP 缓存。 */
  clearCache: "pidesk:browser:clearCache",
  /** 仅截取当前页冻结帧（不隐藏视图）；供浮层先垫底再抑制，避免闪黑。 */
  captureOverlayFreeze: "pidesk:browser:captureOverlayFreeze",
  /** 临时隐藏页面视图（区域截图选区 / 设置浮窗等与宿主区重叠的渲染层浮层）。 */
  setOverlaySuppressed: "pidesk:browser:setOverlaySuppressed",
  /** 将渲染层裁剪好的 PNG base64 落盘，返回路径。 */
  saveScreenshot: "pidesk:browser:saveScreenshot",
  /** 新建浏览器页面实例，返回实例 id。 */
  createInstance: "pidesk:browser:createInstance",
  /** 关闭指定浏览器页面实例。 */
  closeInstance: "pidesk:browser:closeInstance",
  /** 切换当前活跃的浏览器页面实例。 */
  setActiveInstance: "pidesk:browser:setActiveInstance",
  /** 列出全部浏览器页面实例。 */
  listInstances: "pidesk:browser:listInstances",
  /** 主进程推送：导航 / 页签集合 / 拾取 / 控制台 / 错误 / 加载 / 拾取状态 / 检查器失效。 */
  output: "pidesk:browser:output",
} as const;

/** 导航请求；无 scheme 时主进程按 localhost / 域名规则补全。 */
export interface BrowserNavigateRequest {
  url: string;
}

/** 在侧栏浏览器打开本地 HTML（file:// 专用通道）请求：传本地绝对路径，主进程校验。 */
export interface BrowserOpenLocalFileRequest {
  path: string;
}

/** 浏览器页面实例摘要（侧栏页签展示用）。 */
export interface BrowserInstanceInfo {
  id: string;
  url: string;
  title: string;
  started: boolean;
  /** 仅属于此页签的视口，导航和刷新保留，关闭页签后释放。 */
  viewport: BrowserViewport;
  /** 页签站点图标（page-favicon-updated 推来的远程 URL；null/缺省=用兜底图标）。 */
  favicon?: string | null;
}

/** 主进程的页签快照；列表和活跃页身份必须一起读取。 */
export interface BrowserPagesSnapshot {
  pages: BrowserInstanceInfo[];
  activePageId: string;
}

export interface BrowserSetActiveInstanceRequest {
  id: string;
}

/** Rejects if this page is no longer active before or during its verification reload. */
export interface BrowserReloadForReviewRequest {
  id: string;
}

export interface BrowserCloseInstanceRequest {
  id: string;
}

/** 面板宿主区域相对窗口内容区的 CSS px；主进程按主窗口 UI 缩放换算为 DIP。 */
export interface BrowserBoundsRequest {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}

/** 只更新指定页签；宽高命中手机预设时按该尺寸排版，只传 width 时仅限制宽度。 */
export interface BrowserViewportRequest {
  id: string;
  width: number | null;
  height?: number | null;
}

export interface BrowserZoomRequest {
  /** 1 = 100%；主进程侧再夹到可用区间。 */
  factor: number;
}

export interface BrowserOverlaySuppressedRequest {
  suppressed: boolean;
  /**
   * 抑制来源（如 "regionCapture" / "settings" / "moreMenu"）。
   * 多来源可叠加：任一来源仍抑制则隐藏视图；缺省视为单一来源。
   */
  reason?: string;
}

/** 抑制结果：开始抑制时带回页面冻结帧，避免宿主区露黑底。 */
export interface BrowserOverlaySuppressedResult {
  /** PNG/JPEG dataURL；未创建页面或截图失败时为 null。 */
  freeze: string | null;
}

/** 仅截帧（视图仍可见）。 */
export interface BrowserCaptureOverlayFreezeResult {
  freeze: string | null;
}

export interface BrowserSaveScreenshotRequest {
  /** PNG base64（不含 data: 前缀）。 */
  base64: string;
}

/** 关键 computed styles（docs/design/05 §6"样式"行的固定子集）。 */
export type BrowserStyleKey =
  | "display"
  | "position"
  | "zIndex"
  | "margin"
  | "padding"
  | "color"
  | "backgroundColor"
  | "fontSize"
  | "fontWeight"
  | "fontFamily"
  | "lineHeight"
  | "borderRadius"
  | "border"
  | "boxShadow"
  | "overflow"
  | "gap"
  | "width"
  | "height";

/** 元素截图（PNG base64 + 落盘路径，路径供 pi 读取，docs/design/05 §6 降级路径）。 */
export interface BrowserScreenshot {
  base64: string;
  path: string;
}

/** 选中元素的结构化上下文（docs/design/05 §6 payload）。 */
export interface BrowserPickedElement {
  id: string;
  /** 检查器节点句柄：主文档为 CDP nodeId，子文档为本次拾取的只读句柄；解析失败为 null。 */
  nodeId: number | null;
  url: string;
  /** 采集时间（Unix ms）。 */
  at: number;
  tag: string;
  id_attr: string | null;
  class_attr: string | null;
  /** 无障碍信息（Element.computedRole / computedName）。 */
  a11yRole: string | null;
  a11yName: string | null;
  /** 唯一 CSS selector。 */
  selector: string;
  /** 截断后的 outerHTML。 */
  outerHTML: string;
  /** 文本摘要。 */
  textSummary: string;
  /** 视口内 bbox（CSS px）。 */
  rect: { x: number; y: number; width: number; height: number };
  /** 视口尺寸（采集时）。 */
  viewport: { width: number; height: number };
  /** 关键 computed styles。 */
  styles: Partial<Record<BrowserStyleKey, string>>;
  /** 元素截图（bbox + 少量余量裁剪）。 */
  screenshot: BrowserScreenshot | null;
  /** 采集时的最近控制台错误（最多 5 条）。 */
  consoleErrors: string[];
}

/** 控制台错误条目（P1-2）。 */
export interface BrowserConsoleError {
  id: string;
  message: string;
  source: string | null;
  line: number | null;
  at: number;
}

// ---------------------------------------------------------------------------
// 元素检查器（docs/design/06：只读三件套，DTO 已在主进程裁剪）
// ---------------------------------------------------------------------------

/**
 * 拾取会话的两个子模式（docs/design/06 §3.1）：
 * - `select` 圈选：inspect overlay 开启，页面鼠标事件被 overlay 吞掉，用于连续点选元素；
 * - `browse` 浏览：overlay 关闭，页面可正常滚动/点击，检查器保留上一个选中元素的数据。
 */
export type BrowserPickMode = "select" | "browse";

export interface BrowserPickModeRequest {
  mode: BrowserPickMode;
}

/** 检查器只读查询的统一入参（节点必须来自本会话的拾取结果）。 */
export interface InspectorNodeRequest {
  nodeId: number;
}

/** 单条样式声明（computed 与 matched 共用）。 */
export interface InspectorStyleProperty {
  name: string;
  value: string;
  /** 声明带 !important。 */
  important: boolean;
  /** 来源样式表（取 URL 末段文件名）；inline / 未知为 null。 */
  source: string | null;
  /** 来源行号（1 起）；未知为 null。 */
  line: number | null;
}

export interface InspectorStyleRule {
  selector: string;
  origin: "user-agent" | "user" | "inspected";
  /** 继承来源元素的 selector；非继承规则为 null。 */
  inheritedFrom: string | null;
  properties: InspectorStyleProperty[];
}

/**
 * 样式快照。
 * ⚠️ `computed` 是**最终生效值**（唯一真值）；`matched` 只是匹配到的规则集合，
 * 不做层叠胜出判定（docs/design/06 §5.3）。
 */
export interface InspectorStyleData {
  nodeId: number;
  /** 形如 "button.btn-primary"。 */
  label: string;
  /** 白名单裁剪后的 computed 属性。 */
  computed: Array<{ name: string; value: string }>;
  matched: InspectorStyleRule[];
}

// ---------------------------------------------------------------------------
// 样式热更改（docs/design/22：PiDesk 调整样式表）
// ---------------------------------------------------------------------------

/** 单条热更改声明（渲染层调整区一行）。 */
export interface StylePatchDeclaration {
  name: string;
  value: string;
  important: boolean;
  /** false = UI 上临时关掉（不写入规则），用于「没有它会怎样」。 */
  enabled: boolean;
}

/** 全量替换某 selector 的调整声明。 */
export interface StylePatchRequest {
  nodeId: number;
  /** 写入规则的 selector；主进程在空串时按 nodeId 重算唯一 selector。 */
  selector: string;
  declarations: StylePatchDeclaration[];
}

export interface StylePatchResult {
  /** 实际写入规则后的声明（仅 enabled）。 */
  applied: StylePatchDeclaration[];
  /** 主进程最终采用的 selector（入参为空时回填）。 */
  selector: string;
}

export interface StylePatchClearRequest {
  /** null = 清空全部调整。 */
  selector: string | null;
}

export interface StylePatchExportRequest {
  /** 来源站点（写入导出注释）。 */
  host: string;
}

export interface StylePatchExportResult {
  css: string;
}

/** 盒模型四区（每边数值，单位 CSS px；顺序 top / right / bottom / left）。 */
export interface InspectorBoxModel {
  nodeId: number;
  margin: [number, number, number, number];
  border: [number, number, number, number];
  padding: [number, number, number, number];
  /** 内容区尺寸。 */
  content: { width: number; height: number };
}

export interface InspectorDomNode {
  /** nodeId 仅在本次检查器会话内有效；祖先链走页面侧回退时为 null（不可点击切换）。 */
  nodeId: number | null;
  nodeType: number;
  /** 大写的 DOM 节点名，如 "BUTTON" / "#text"。 */
  nodeName: string;
  id: string | null;
  classes: string[];
  childCount: number;
  /** 仅 self 携带直接子元素一层（避免整棵树经 IPC）。 */
  children?: InspectorDomNode[];
}

export interface InspectorDomTree {
  nodeId: number;
  /** 根 → 当前（不含当前）。 */
  ancestors: InspectorDomNode[];
  /** 当前节点 + 直接子元素一层。 */
  self: InspectorDomNode;
}

/** 检查器数据失效原因（docs/design/06 §5.1）。 */
export type InspectorInvalidationReason = "navigated" | "detached" | "nestedClosed";

/**
 * 主进程推送消息体（AGENTS.md 固定 `{ type, payload }`）。
 *
 * 说明（docs/design/06 §4.4）：检查器沿用**单推送通道 + `type` 判别**，
 * 不新开 channel；原页内悬浮卡动作 `pickAction` 已随注入卡一起删除。
 */
/** 只有主进程持有权限回调；渲染层只展示来源和动作。 */
export interface BrowserPermissionPrompt {
  requestId: number;
  origin: string;
  embeddedIn?: string;
  label: string;
  target?: string;
  canAllow: boolean;
}

export type BrowserPushBody =
  | { type: "permission"; payload: BrowserPermissionPrompt | null }
  | {
      type: "navigated";
      payload: {
        url: string;
        title: string;
        canGoBack: boolean;
        canGoForward: boolean;
        /** commit=真实导航/刷新（托盘元素据此标记过期），inpage=页内导航。 */
        kind: "commit" | "inpage";
      };
    }
  /**
   * 页签集合变化（docs/design/63 §三 F3/F4）：主进程是页签真源，
   * 链接点击开页签 / 关闭 / 切换 / **后台页**导航与换图标都要重推整份列表。
   * 属全局推送，渲染层必须在「只认活跃 id」那道过滤**之前**处理。
   */
  | {
      type: "pagesChanged";
      payload: BrowserPagesSnapshot;
    }
  | { type: "picked"; payload: BrowserPickedElement }
  | { type: "favicon"; payload: string | null }
  | { type: "console"; payload: BrowserConsoleError }
  | { type: "error"; payload: string }
  | { type: "loading"; payload: boolean }
  | { type: "pick"; payload: { active: boolean; mode: BrowserPickMode } }
  /** 圈选中按 Enter：渲染层把 lastPicked 写入中央对话框芯片。 */
  | { type: "pickConfirm" }
  | {
      type: "inspectInvalidated";
      payload: { reason: InspectorInvalidationReason };
    }
  /** 热应用回执（docs/design/22）。 */
  | {
      type: "styleApplied";
      payload: {
        nodeId: number;
        selector: string;
        applied: StylePatchDeclaration[];
      };
    }
  | { type: "styleApplyFailed"; payload: { message: string } };

/** 多页面后每条推送携带实例 id，渲染层只更新当前活跃页的状态。 */
export type BrowserPushMessage = { id: string } & BrowserPushBody;

/** Current live-document metadata; rejected if its page or document changes during collection. */
export interface BrowserPageMetadata {
  url: string;
  at: number;
  viewport: { width: number; height: number };
}

/** 视口截图结果。 */
export interface BrowserScreenshotResult extends BrowserScreenshot {
  url: string;
  width: number;
  height: number;
}
