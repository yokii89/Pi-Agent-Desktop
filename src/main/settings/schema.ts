import { DEFAULT_APP_ICON_ID } from "../../shared/appIcon";
import { DEFAULT_FONT_MONO_PRESET, DEFAULT_FONT_UI_PRESET } from "../../shared/fontPresets";
import { DEFAULT_INPUT_BUDDY } from "../../shared/inputBuddy";
import { DEFAULT_INPUT_EFFECT } from "../../shared/inputEffect";
import {
  type BrowserRecentUrl,
  clampSessionStreamFontPx,
  DEFAULT_SESSION_STREAM_FONT_PX,
  type PideskSettings,
} from "../../shared/ipc";
import { DEFAULT_NATIVE_FEATURES } from "../../shared/nativeFeatures";
import { NAV_WIDTH_DEFAULT } from "../../shared/navWidth";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  normalizeNotificationSettings,
} from "../../shared/notification";
import { DEFAULT_RAIL_STYLE } from "../../shared/railStyles";
import { DEFAULT_SESSION_IDLE_RECLAIM_MINUTES } from "../../shared/sessionIdle";
import type { ShortcutsMap } from "../../shared/shortcuts";
import {
  DEFAULT_SPLASH_FONT_PRESET,
  DEFAULT_SPLASH_LOGO_SIZE,
  DEFAULT_SPLASH_SPEED,
  DEFAULT_SPLASH_TEXT_EN,
  DEFAULT_SPLASH_TEXT_SUB,
  DEFAULT_SPLASH_TEXT_ZH,
} from "../../shared/splash";
import { DEFAULT_THINKING_ANIMATION } from "../../shared/thinkingAnimation";
import { UI_ZOOM_DEFAULT } from "../../shared/uiZoom";
import { DEFAULT_VOICE_SETTINGS } from "../../shared/voice";
import { DEFAULT_WALLPAPER_DIM } from "../../shared/wallpaper";

/** 设置 schema 当前版本；未来字段迁移时递增并编写迁移逻辑。 */
export const SETTINGS_VERSION = 1;

export { clampSessionStreamFontPx, DEFAULT_SESSION_STREAM_FONT_PX };

/** 默认设置；与 docs/design/03 §6 对齐。 */
export const DEFAULT_SETTINGS: PideskSettings = {
  projects: [],
  projectFolders: [],
  lastProjectId: null,
  terminalShell: "powershell",
  terminalTabCompletion: "cycle",
  theme: "dark",
  // 主题色偏好；null = 应用默认蓝，system = 跟随系统，hex = 固定颜色
  accentColor: null,
  appIcon: DEFAULT_APP_ICON_ID,
  // 本地背景壁纸（docs/design/111）；null = 主题纯色背景
  wallpaperPath: null,
  wallpaperDim: DEFAULT_WALLPAPER_DIM,
  // 应用界面缩放（Ctrl+= / Ctrl+- / Ctrl+0）；见 shared/uiZoom
  uiZoom: UI_ZOOM_DEFAULT,
  locale: "system",
  navCollapsed: false,
  navWidth: NAV_WIDTH_DEFAULT,
  // 会话顶栏工作区按钮的默认打开方式（设备本地偏好，不进设置同步白名单）
  workdirOpenTarget: "explorer",
  pinnedSessions: [],
  globalPinnedSessions: [],
  archivedSessions: {},
  sessionOrder: {},
  turnFileChangesHistory: [],
  browserRecentUrls: [],
  defaultProjectDir: null,
  showInTray: false,
  closeAction: "ask",
  browserEnabled: true,
  // 并行 pi 会话上限（多会话架构决策 #7）；超限 start 失败，不自动杀最旧
  maxParallelSessions: 8,
  // 会话预热默认开启（docs/design/44：打开/新建会话即触发，把冷启动移到发送之前）
  nativeFeatures: { ...DEFAULT_NATIVE_FEATURES },
  voice: { ...DEFAULT_VOICE_SETTINGS },
  sessionPrefetchEnabled: true,
  // 后台会话空闲回收（docs/design/138）：30 分钟无用户动作即释放进程，0 = 关闭
  sessionIdleReclaimMinutes: DEFAULT_SESSION_IDLE_RECLAIM_MINUTES,
  // 欢迎页最近会话入口默认关闭：新会话界面保持干净，回访入口由侧栏承担
  welcomeRecentsEnabled: false,
  // 系统提示音（docs/design/18）；深拷贝，避免与 DEFAULT_NOTIFICATION_SETTINGS 共享嵌套对象
  notification: normalizeNotificationSettings(DEFAULT_NOTIFICATION_SETTINGS),
  // LLM 对话流正文默认字号（与 tokens.css --session-stream-font-md 对齐）
  sessionStreamFontPx: DEFAULT_SESSION_STREAM_FONT_PX,
  // 界面 / 等宽字体预设（与 tokens.css --font-family-* 默认栈对齐）
  fontUiPreset: DEFAULT_FONT_UI_PRESET,
  fontMonoPreset: DEFAULT_FONT_MONO_PRESET,
  // 对话流问题导航分段栏标记样式（设置 → 个性化）；默认短线，向后兼容
  questionRailStyle: DEFAULT_RAIL_STYLE,
  // 输入栏右上角的伙伴形象（设置 → 个性化）；默认小狗，向后兼容
  inputBuddy: DEFAULT_INPUT_BUDDY,
  // 会话运行中的动画（设置 → 个性化）；默认保留原有 π 标记
  thinkingAnimation: DEFAULT_THINKING_ANIMATION,
  inputEffect: DEFAULT_INPUT_EFFECT,
  // 渲染层全局快捷键（设置 → 键盘快捷键）；默认映射由渲染层动作注册表提供，
  // 主进程只持有结构校验后的透传值（hydrate 时归一）
  shortcuts: {} as ShortcutsMap,
  // 启动动画（设置 → 启动动画）：默认开启，标识留空 = 内置 pi 标志
  splashEnabled: true,
  splashLogoImage: "",
  splashLogoSize: DEFAULT_SPLASH_LOGO_SIZE,
  splashFontPreset: DEFAULT_SPLASH_FONT_PRESET,
  splashTextZh: DEFAULT_SPLASH_TEXT_ZH,
  splashTextEn: DEFAULT_SPLASH_TEXT_EN,
  splashTextSub: DEFAULT_SPLASH_TEXT_SUB,
  splashSpeed: DEFAULT_SPLASH_SPEED,
};

/** 设置文件名（userData 下）。 */
export const SETTINGS_FILENAME = "settings.json";

/**
 * 归档会话表的结构校验（docs/design/32）：键为 JSONL 路径、值为归档时间 Unix ms。
 * 读盘兜底与 IPC patch 校验共用同一份规则，保证设置里永远不会出现坏形状的表；
 * 非法条目丢弃、整表形状非法返回 undefined（IPC 侧丢弃该键而不是清空用户归档，
 * 时间非法的条目直接丢——渲染层写入时总带 Date.now()，没有可兜底的默认值）。
 */
export function sanitizeArchivedSessions(value: unknown): Record<string, number> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const archived: Record<string, number> = {};
  for (const [file, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!file) continue;
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) continue;
    archived[file] = raw;
  }
  return archived;
}

/**
 * 项目内手动排序表的结构校验（docs/design/109）：键为项目 id，值为 JSONL 路径数组。
 * 读盘兜底与 IPC patch 共用：非法条目 / 重复项丢弃；
 * 空数组等于「该组没有手动顺序」，不落键；整表形状非法返回 undefined（保留旧值）。
 */
export function sanitizeSessionOrder(value: unknown): Record<string, string[]> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const order: Record<string, string[]> = {};
  for (const [group, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!group || !Array.isArray(raw)) continue;
    const files: string[] = [];
    for (const entry of raw) {
      if (typeof entry === "string" && entry.length > 0 && !files.includes(entry)) {
        files.push(entry);
      }
    }
    if (files.length > 0) order[group] = files;
  }
  return order;
}

/** 旧配置和 IPC 写入共用同一顺序；同一地址只保留最近一次访问。 */
export function sanitizeRecentUrls(value: unknown): BrowserRecentUrl[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const latest = new Map<string, BrowserRecentUrl>();
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const { url, at } = raw as Partial<BrowserRecentUrl>;
    if (typeof url !== "string" || !/^https?:\/\//i.test(url) || !URL.canParse(url)) continue;
    const time = typeof at === "number" && Number.isFinite(at) ? at : 0;
    const previous = latest.get(url);
    if (!previous || time > previous.at) latest.set(url, { url, at: time });
  }
  return [...latest.values()].sort((a, b) => b.at - a.at);
}

/** 允许通过 IPC 更新的设置键白名单。 */
export const SETTABLE_KEYS = [
  "projects",
  "projectFolders",
  "lastProjectId",
  "terminalShell",
  "terminalTabCompletion",
  "theme",
  "accentColor",
  "appIcon",
  "wallpaperPath",
  "wallpaperDim",
  "locale",
  "navCollapsed",
  "navWidth",
  "workdirOpenTarget",
  "pinnedSessions",
  "globalPinnedSessions",
  "archivedSessions",
  "sessionOrder",
  "turnFileChangesHistory",
  "browserRecentUrls",
  "defaultProjectDir",
  "showInTray",
  "closeAction",
  "browserEnabled",
  "maxParallelSessions",
  "nativeFeatures",
  "voice",
  "sessionPrefetchEnabled",
  "sessionIdleReclaimMinutes",
  "welcomeRecentsEnabled",
  "notification",
  "sessionStreamFontPx",
  "fontUiPreset",
  "fontMonoPreset",
  "questionRailStyle",
  "inputBuddy",
  "thinkingAnimation",
  "inputEffect",
  "shortcuts",
  "splashEnabled",
  "splashLogoImage",
  "splashLogoSize",
  "splashFontPreset",
  "splashTextZh",
  "splashTextEn",
  "splashTextSub",
  "splashSpeed",
] as const satisfies readonly (keyof PideskSettings)[];
