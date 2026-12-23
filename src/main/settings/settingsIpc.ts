import { ipcMain } from "electron";
import { normalizeAccentColor } from "../../shared/accentColor";
import { isAppIconId } from "../../shared/appIcon";
import { isFontMonoPreset, isFontUiPreset } from "../../shared/fontPresets";
import { isLocalePreference } from "../../shared/i18n";
import { isInputBuddyKind } from "../../shared/inputBuddy";
import { isInputEffect } from "../../shared/inputEffect";
import type {
  ApplyAppIconResult,
  BrowserRecentUrl,
  IpcResult,
  PideskProject,
  PideskSettings,
  TerminalShellKind,
  TerminalTabCompletion,
  ThemeId,
} from "../../shared/ipc";
import {
  APP_ICON_IPC,
  SESSION_STREAM_FONT_MAX_PX,
  SESSION_STREAM_FONT_MIN_PX,
  SETTINGS_IPC,
} from "../../shared/ipc";
import { clampNavWidth } from "../../shared/navWidth";
import {
  type NotificationSettings,
  normalizeNotificationSettings,
} from "../../shared/notification";
import { normalizeProjectFolders } from "../../shared/projectFolders";
import { isRailStyle } from "../../shared/railStyles";
import { SESSION_IDLE_RECLAIM_OPTIONS } from "../../shared/sessionIdle";
import { sanitizeShortcutsRecord } from "../../shared/shortcuts";
import {
  clampSplashLogoSize,
  clampSplashSpeed,
  isSplashFontPreset,
  isSplashLogoDataUrl,
} from "../../shared/splash";
import { isThinkingAnimation } from "../../shared/thinkingAnimation";
import { normalizeTurnFileChangesHistory } from "../../shared/turnFileChanges";
import { clampWallpaperDim, normalizeWallpaperPath } from "../../shared/wallpaper";
import { envelope } from "../ipc/envelope";
import { onPrefetchSettingChanged } from "../session/speculativePrefetch";
import { applyAppIcon } from "../window/appIconApply";
import { applyTrayEnabled } from "../window/tray";
import {
  clampSessionStreamFontPx,
  SETTABLE_KEYS,
  sanitizeArchivedSessions,
  sanitizeSessionOrder,
} from "./schema";
import { getSettings, updateSettings } from "./settings";

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/** 值是否命中登记的档位表（如空闲回收阈值 0/15/30/60/120）；命中时返回收窄后的类型。 */
function asOption<T extends number>(options: readonly T[], value: unknown): T | null {
  return options.includes(value as T) ? (value as T) : null;
}

function sanitizeProjects(value: unknown): PideskProject[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const projects: PideskProject[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const item = raw as Partial<PideskProject>;
    const dir = asString(item.dir);
    if (!dir) continue;
    projects.push({
      id: asString(item.id) ?? dir,
      name: asString(item.name) ?? dir,
      dir,
    });
  }
  return projects;
}

function sanitizeRecentUrls(value: unknown): BrowserRecentUrl[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const urls: BrowserRecentUrl[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const item = raw as Partial<BrowserRecentUrl>;
    const url = asString(item.url);
    if (!url) continue;
    urls.push({ url, at: typeof item.at === "number" ? item.at : Date.now() });
  }
  return urls;
}

function sanitizePinnedSessions(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const files: string[] = [];
  for (const raw of value) {
    const file = asString(raw);
    // 同一会话只应出现一次：数组本身就是"置顶顺序"，重复项会把顺序搅乱
    if (file && !files.includes(file)) files.push(file);
  }
  return files;
}

/** 提示音配置：与当前设置深合并后再归一，避免局部 patch 冲掉用户音色映射。 */
function sanitizeNotification(value: unknown): NotificationSettings | undefined {
  if (value === undefined || value === null || typeof value !== "object") return undefined;
  const current = getSettings().notification;
  const raw = value as Partial<NotificationSettings>;
  return normalizeNotificationSettings({
    ...current,
    ...raw,
    scenarios: {
      ...current.scenarios,
      ...(raw.scenarios && typeof raw.scenarios === "object" ? raw.scenarios : {}),
    },
  });
}

/** 渲染层传入的 patch 只允许白名单键，且逐项校验类型。 */
function sanitizePatch(patch: unknown): Partial<PideskSettings> {
  if (typeof patch !== "object" || patch === null) {
    throw new Error("设置更新请求格式错误");
  }
  const raw = patch as Record<string, unknown>;
  const clean: Partial<PideskSettings> = {};
  // 先确定同一 patch 的项目集合，分组校验不依赖白名单的遍历顺序。
  const projects = "projects" in raw ? sanitizeProjects(raw.projects) : undefined;
  for (const key of SETTABLE_KEYS) {
    if (!(key in raw)) continue;
    const value = raw[key];
    switch (key) {
      case "projects": {
        if (projects) clean.projects = projects;
        break;
      }
      case "projectFolders": {
        if (Array.isArray(value)) {
          clean.projectFolders = normalizeProjectFolders(value, projects ?? getSettings().projects);
        }
        break;
      }
      case "pinnedSessions": {
        const files = sanitizePinnedSessions(value);
        if (files) clean.pinnedSessions = files;
        break;
      }
      case "globalPinnedSessions": {
        const files = sanitizePinnedSessions(value);
        if (files) clean.globalPinnedSessions = files;
        break;
      }
      case "archivedSessions": {
        // 归档表与读盘兜底共用同一份结构校验（docs/design/32）；整表形状非法时丢弃该键，不清空用户归档
        const archived = sanitizeArchivedSessions(value);
        if (archived) clean.archivedSessions = archived;
        break;
      }
      case "sessionOrder": {
        // 项目内手动顺序（docs/design/109）：整表形状非法时丢弃该键，不清空现有顺序
        const order = sanitizeSessionOrder(value);
        if (order) clean.sessionOrder = order;
        break;
      }
      case "turnFileChangesHistory": {
        if (Array.isArray(value)) {
          clean.turnFileChangesHistory = normalizeTurnFileChangesHistory(value);
        }
        break;
      }
      case "browserRecentUrls": {
        const urls = sanitizeRecentUrls(value);
        if (urls) clean.browserRecentUrls = urls;
        break;
      }
      case "lastProjectId":
      case "piExecutablePath":
      case "defaultProjectDir":
        clean[key] = asString(value);
        break;
      case "terminalShell":
        if (value === "powershell" || value === "cmd" || value === "gitbash")
          clean.terminalShell = value as TerminalShellKind;
        break;
      case "terminalTabCompletion":
        if (value === "cycle" || value === "list")
          clean.terminalTabCompletion = value as TerminalTabCompletion;
        break;
      case "theme":
        if (value === "dark" || value === "light") clean.theme = value as ThemeId;
        break;
      case "accentColor":
        // system（跟随系统）与 null（恢复默认）都是合法值；非法 hex 归一为 null，
        // 否则渲染层回写时永远清不掉旧值
        clean.accentColor = normalizeAccentColor(value);
        break;
      case "appIcon":
        if (isAppIconId(value)) clean.appIcon = value;
        break;
      case "wallpaperPath":
        // null（移除壁纸）是合法值；不支持的扩展名归一为 null，避免写进打不开的路径
        clean.wallpaperPath = normalizeWallpaperPath(value);
        break;
      case "wallpaperDim":
        // 非法值整项丢弃（保留用户现有强度），合法值夹到 0–100
        if (typeof value === "number" && Number.isFinite(value)) {
          clean.wallpaperDim = clampWallpaperDim(value);
        }
        break;
      case "locale":
        // 白名单外的值整项丢弃，不把脏语言写进设置（渲染层每次回写都带这个键）
        if (isLocalePreference(value)) clean.locale = value;
        break;
      case "navCollapsed":
        if (typeof value === "boolean") clean.navCollapsed = value;
        break;
      case "navWidth":
        // 非法值整项丢弃（保留用户现有宽度）；合法值夹到 shared/navWidth 的区间
        if (typeof value === "number" && Number.isFinite(value)) {
          clean.navWidth = clampNavWidth(value);
        }
        break;
      case "workdirOpenTarget":
        // 白名单外的值整项丢弃，不把脏目标写进设置
        if (value === "explorer" || value === "vscode") clean.workdirOpenTarget = value;
        break;
      case "closeAction":
        if (value === "ask" || value === "tray" || value === "quit") clean.closeAction = value;
        break;
      case "showInTray":
      case "browserEnabled":
      case "sessionPrefetchEnabled":
      case "welcomeRecentsEnabled":
        if (typeof value === "boolean") clean[key] = value;
        break;
      case "browserViewportWidth":
      case "browserViewportHeight":
        // 宽高作为一对由 updateSettings 校验，旧客户端只写宽度时也要解除手机模拟。
        clean[key] = typeof value === "number" && Number.isSafeInteger(value) ? value : null;
        break;
      case "maxParallelSessions": {
        if (typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 32) {
          clean.maxParallelSessions = Math.floor(value);
        }
        break;
      }
      case "sessionIdleReclaimMinutes": {
        // 只接受登记的档位（含 0 = 关闭），其余值整项丢弃；实际生效的阈值由
        // idleReclaim 每次扫描时读设置，改设置无需重启应用
        const minutes = asOption(SESSION_IDLE_RECLAIM_OPTIONS, value);
        if (minutes !== null) clean.sessionIdleReclaimMinutes = minutes;
        break;
      }
      case "sessionStreamFontPx": {
        if (
          typeof value === "number" &&
          Number.isFinite(value) &&
          value >= SESSION_STREAM_FONT_MIN_PX &&
          value <= SESSION_STREAM_FONT_MAX_PX
        ) {
          clean.sessionStreamFontPx = clampSessionStreamFontPx(value);
        }
        break;
      }
      case "fontUiPreset":
        // 白名单外的值整项丢弃，不把脏 id 写进设置
        if (isFontUiPreset(value)) clean.fontUiPreset = value;
        break;
      case "fontMonoPreset":
        if (isFontMonoPreset(value)) clean.fontMonoPreset = value;
        break;
      case "questionRailStyle":
        // 白名单外的值整项丢弃，不把脏 id 写进设置
        if (isRailStyle(value)) clean.questionRailStyle = value;
        break;
      case "inputBuddy":
        // 白名单外的值整项丢弃，不把脏 id 写进设置
        if (isInputBuddyKind(value)) clean.inputBuddy = value;
        break;
      case "inputEffect":
        if (isInputEffect(value)) clean.inputEffect = value;
        break;
      case "thinkingAnimation":
        if (isThinkingAnimation(value)) clean.thinkingAnimation = value;
        break;
      case "notification": {
        const notification = sanitizeNotification(value);
        if (notification) clean.notification = notification;
        break;
      }
      case "shortcuts": {
        // 整表深合并 + 结构校验：局部 patch 冲不掉未提交的命令映射；
        // 合法清单由渲染层注册表归一（hydrate 必经），主进程不持动作清单
        if (value && typeof value === "object" && !Array.isArray(value)) {
          clean.shortcuts = sanitizeShortcutsRecord({
            ...getSettings().shortcuts,
            ...(value as Record<string, unknown>),
          });
        }
        break;
      }
      case "splashEnabled":
        if (typeof value === "boolean") clean.splashEnabled = value;
        break;
      case "splashLogoImage":
        // 空串是合法的"恢复内置"；非法/超长值整项丢弃，不误清用户已有标识
        if (value === "") clean.splashLogoImage = "";
        else if (isSplashLogoDataUrl(value)) clean.splashLogoImage = value;
        break;
      case "splashLogoSize":
        if (typeof value === "number" && Number.isFinite(value)) {
          clean.splashLogoSize = clampSplashLogoSize(value);
        }
        break;
      case "splashFontPreset":
        if (isSplashFontPreset(value)) clean.splashFontPreset = value;
        break;
      case "splashTextZh":
      case "splashTextEn":
      case "splashTextSub":
        if (typeof value === "string") clean[key] = value.slice(0, 64);
        break;
      case "splashSpeed":
        if (typeof value === "number" && Number.isFinite(value)) {
          clean.splashSpeed = clampSplashSpeed(value);
        }
        break;
      default: {
        // 兜底是编译期的：SETTABLE_KEYS 新增键若忘了写分支，key 收窄不为 never 直接报错，
        // 而不是像 locale 那样被静默丢弃（渲染层回写带该键却永远进不了 settings.json）
        const unhandledKey: never = key;
        throw new Error(`未支持的设置键: ${String(unhandledKey)}`);
      }
    }
  }
  return clean;
}

/** 注册设置读写 IPC（docs/design/03 §8）。 */
export function registerSettingsIpc(): void {
  ipcMain.handle(SETTINGS_IPC.get, (): IpcResult<PideskSettings> => envelope(() => getSettings()));

  ipcMain.handle(
    SETTINGS_IPC.set,
    (_event, patch: unknown): IpcResult<PideskSettings> =>
      envelope(() => {
        const previousIcon = getSettings().appIcon;
        const next = updateSettings(sanitizePatch(patch));
        // 托盘是主进程副作用：设置写穿后立即对齐，避免重启才生效
        applyTrayEnabled(next.showInTray);
        // 任何写入方（含设置页以外的调用）改了图标都要就地换图，否则界面与设置不一致
        if (next.appIcon !== previousIcon) applyAppIcon(next.appIcon);
        // speculative 预热开关：关闭时回收无用 speculative 实例
        if ("sessionPrefetchEnabled" in (patch as object)) {
          onPrefetchSettingChanged(next.sessionPrefetchEnabled === true);
        }
        return next;
      }),
  );

  ipcMain.handle(
    APP_ICON_IPC.apply,
    (_event, value: unknown): IpcResult<ApplyAppIconResult> =>
      envelope(() => {
        if (!isAppIconId(value)) throw new Error("INVALID_APP_ICON");
        const settings = updateSettings({ appIcon: value });
        const outcome = applyAppIcon(settings.appIcon);
        return { settings, shortcutUpdateFailed: outcome.shortcutUpdateFailed };
      }),
  );
}
