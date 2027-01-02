import path from "node:path";
import { app } from "electron";
import { normalizeAccentColor } from "../../shared/accentColor";
import { normalizeAppIconId } from "../../shared/appIcon";
import { computerConsentVersion } from "../../shared/computer/access";
import { normalizeFontMonoPreset, normalizeFontUiPreset } from "../../shared/fontPresets";
import { normalizeLocalePreference, resolveLocale, setI18nLocale } from "../../shared/i18n";
import { normalizeInputBuddy } from "../../shared/inputBuddy";
import { normalizeInputEffect } from "../../shared/inputEffect";
import type { PideskSettings } from "../../shared/ipc";
import {
  nativeCatalogFeatures,
  nativeFeatureKeys,
  nativeFeatures,
} from "../../shared/nativeFeatures";
import { clampNavWidth } from "../../shared/navWidth";
import { normalizeNotificationSettings } from "../../shared/notification";
import { normalizeProjectFolders } from "../../shared/projectFolders";
import { normalizeRailStyle } from "../../shared/railStyles";
import { normalizeSessionIdleReclaimMinutes } from "../../shared/sessionIdle";
import { sanitizeShortcutsRecord } from "../../shared/shortcuts";
import {
  clampSplashLogoSize,
  clampSplashSpeed,
  DEFAULT_SPLASH_TEXT_EN,
  DEFAULT_SPLASH_TEXT_SUB,
  DEFAULT_SPLASH_TEXT_ZH,
  normalizeSplashFontPreset,
  normalizeSplashLogoImage,
  normalizeSplashText,
} from "../../shared/splash";
import { normalizeThinkingAnimation } from "../../shared/thinkingAnimation";
import { normalizeTurnFileChangesHistory } from "../../shared/turnFileChanges";
import { normalizeUiZoom } from "../../shared/uiZoom";
import { DEFAULT_VOICE_SETTINGS, parseVoiceSettings } from "../../shared/voice";
import { clampWallpaperDim, normalizeWallpaperPath } from "../../shared/wallpaper";
import { isCloseAction } from "../../shared/windowClose";
import { readProfileObject, writeProfileObject } from "./profileFile";
import { publishProjectCatalogChange } from "./projectCatalogEvents";
import { revokeRemoteForProjectChanges } from "./remoteStore";
import {
  clampSessionStreamFontPx,
  DEFAULT_SETTINGS,
  SETTINGS_FILENAME,
  sanitizeArchivedSessions,
  sanitizeRecentUrls,
  sanitizeSessionOrder,
} from "./schema";

/**
 * 配置目录决策：PiDesk 自身设置落在 Electron `userData`（Windows 即
 * `%APPDATA%/pidesk/settings.json`），**不**放进 pi 的 `~/.pi`。
 * - `~/.pi` 是 pi 的数据域（会话 JSONL / auth.json / pi settings.json），
 *   混入 PiDesk 主题、侧栏、托盘等 UI 状态会污染 pi 命名空间；
 * - `userData` 是 Electron 平台约定，卸载、便携版、多用户行为正确；
 * - 需要写给 pi 的配置（默认模型、shellPath）走 `session/piSettings.ts`
 *   写到 `~/.pi/agent/settings.json`，职责边界保持清晰。
 */

let cache: PideskSettings | null = null;
let readFailed = false;

const catalogListeners = new Set<(featuresChanged: boolean) => void>();
const nativeSettingsListeners = new Set<() => void>();
const voiceSettingsListeners = new Set<() => void>();

/** Voice capture and shortcut registration follow successfully persisted preferences. */
export function subscribeVoiceSettings(listener: () => void): () => void {
  voiceSettingsListeners.add(listener);
  return () => {
    voiceSettingsListeners.delete(listener);
  };
}

/** Application services react immediately after any native switch is saved. */
export function subscribeNativeFeatureSettings(listener: () => void): () => void {
  nativeSettingsListeners.add(listener);
  return () => {
    nativeSettingsListeners.delete(listener);
  };
}

/** 仅在面板、访问模式开关或语言变更成功落盘后刷新目录。 */
export function subscribeNativeCatalogSettings(listener: (featuresChanged: boolean) => void) {
  catalogListeners.add(listener);
  return () => catalogListeners.delete(listener);
}

/**
 * 旧版会话标题（settings.sessionTitles）只用于一次性迁移到 pi 的 session_info。
 * 读盘时从缓存对象里剥掉，避免更新设置时又把废弃键写回去；
 * 但迁移完成前必须把它带回磁盘——否则迁移失败的条目会被任意一次设置写盘抹掉，
 * 再也没有下次启动重试的机会。
 */
type LegacySessionTitles = Record<string, string>;

export interface LegacySessionTitlesSnapshot {
  titles: LegacySessionTitles;
  hadKey: boolean;
}

let legacySessionTitles: LegacySessionTitles = {};
let legacySessionTitlesPresent = false;

function sanitizeLegacySessionTitles(value: unknown): LegacySessionTitles {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const titles: LegacySessionTitles = {};
  for (const [file, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!file || typeof raw !== "string") continue;
    const title = raw.trim();
    if (title) titles[file] = title;
  }
  return titles;
}

/** 取启动时读到的旧标题快照；迁移结束前仍保留在写盘载荷里。 */
export function takeLegacySessionTitles(): LegacySessionTitlesSnapshot {
  return { titles: legacySessionTitles, hadKey: legacySessionTitlesPresent };
}

/**
 * 迁移收口：remaining 为 null 表示旧键可以移除；非空表示只保留未迁成功的条目，
 * 随设置一起写回，下次启动重试。
 */
export function settleLegacySessionTitles(remaining: LegacySessionTitles | null): void {
  legacySessionTitles = remaining ?? {};
  legacySessionTitlesPresent = remaining !== null && Object.keys(remaining).length > 0;
}

function settingsFilePath(): string {
  return path.join(app.getPath("userData"), SETTINGS_FILENAME);
}

/** 仅在首屏水合前重试。界面一旦读到默认值，不能再把它的自动回写混入恢复的配置。 */
export function retrySettingsLoad(): boolean {
  if (readFailed) cache = null;
  getSettings();
  return !readFailed;
}

/** 临时默认配置下跳过可选的记忆动作，不能让持久化失败阻止用户关窗。 */
export function isSettingsReadOnly(): boolean {
  return readFailed;
}

/** 读失败仍可启动，但禁止用临时默认值覆盖原文件。 */
export function getSettings(): PideskSettings {
  if (cache) return cache;
  let loaded: Partial<PideskSettings> & {
    sessionPrefetchEnabled?: unknown;
    piExecutablePath?: unknown;
    sessionTitles?: unknown;
    browserViewportWidth?: unknown;
    browserViewportHeight?: unknown;
  } = {};
  try {
    const value = readProfileObject(settingsFilePath());
    if (
      value &&
      "projects" in value &&
      (!Array.isArray(value.projects) ||
        value.projects.some(
          (project) =>
            !project ||
            typeof project.id !== "string" ||
            typeof project.dir !== "string" ||
            typeof project.name !== "string",
        ))
    ) {
      throw new Error("INVALID_PROJECTS");
    }
    loaded = value ?? {};
    readFailed = false;
  } catch {
    readFailed = true;
  }
  // 旧驱动路径和面板级尺寸不再透传或写回，保留其他未知偏好。
  const {
    sessionPrefetchEnabled: _legacySessionPrefetch,
    piExecutablePath: _legacyPiPath,
    sessionTitles: rawSessionTitles,
    browserViewportWidth: _legacyViewportWidth,
    browserViewportHeight: _legacyViewportHeight,
    ...settings
  } = loaded;
  if (rawSessionTitles !== undefined) {
    legacySessionTitles = sanitizeLegacySessionTitles(rawSessionTitles);
    legacySessionTitlesPresent = true;
  }
  const projects = Array.isArray(loaded.projects) ? loaded.projects : DEFAULT_SETTINGS.projects;
  cache = {
    ...DEFAULT_SETTINGS,
    ...settings,
    browserRecentUrls: sanitizeRecentUrls(loaded.browserRecentUrls) ?? [],
    locale: normalizeLocalePreference(loaded.locale),
    closeAction: isCloseAction(loaded.closeAction) ? loaded.closeAction : "ask",
    // 不把 closeAction==="tray" 当成 showInTray 的依据：托盘图标只在「隐藏那一刻」按需创建
    // （closePrompt 的 ensureTrayForHide 会建并置位）。读侧强制会把用户在设置里关掉的图标
    // 在下一次读取 / 任意设置写入时悄悄恢复，与写回结果自相矛盾（docs/design/139）。
    showInTray: loaded.showInTray === true,
    projects,
    projectFolders: normalizeProjectFolders(loaded.projectFolders, projects),
    // 手改过设置文件时也要保证是字符串数组，避免渲染层拿到非数组后崩溃
    pinnedSessions: Array.isArray(settings.pinnedSessions)
      ? settings.pinnedSessions.filter((file): file is string => typeof file === "string")
      : DEFAULT_SETTINGS.pinnedSessions,
    globalPinnedSessions: Array.isArray(settings.globalPinnedSessions)
      ? settings.globalPinnedSessions.filter((file): file is string => typeof file === "string")
      : DEFAULT_SETTINGS.globalPinnedSessions,
    // 归档表同样只保结构：键为路径、值为归档时间的合法条目才保留（docs/design/32）
    archivedSessions:
      sanitizeArchivedSessions(settings.archivedSessions) ?? DEFAULT_SETTINGS.archivedSessions,
    // 项目内手动顺序同理只保结构（项目 id → 去重后的路径数组）；docs/design/109
    sessionOrder: sanitizeSessionOrder(settings.sessionOrder) ?? DEFAULT_SETTINGS.sessionOrder,
    turnFileChangesHistory: normalizeTurnFileChangesHistory(settings.turnFileChangesHistory),
    maxParallelSessions:
      typeof loaded.maxParallelSessions === "number" &&
      Number.isFinite(loaded.maxParallelSessions) &&
      loaded.maxParallelSessions >= 1
        ? Math.floor(loaded.maxParallelSessions)
        : DEFAULT_SETTINGS.maxParallelSessions,
    // 手改设置文件时把空闲回收阈值夹回合法区间（0 = 关闭，非法回退默认）
    nativeFeatures: nativeFeatures(loaded.nativeFeatures),
    computerConsentVersion: computerConsentVersion(loaded.computerConsentVersion),
    voice: parseVoiceSettings(loaded.voice) ?? { ...DEFAULT_VOICE_SETTINGS },
    sessionIdleReclaimMinutes: normalizeSessionIdleReclaimMinutes(loaded.sessionIdleReclaimMinutes),
    notification: normalizeNotificationSettings(loaded.notification),
    // 手改设置文件时把侧栏宽度夹回合法区间（它同时是持久化值与设置同步项）
    navWidth: clampNavWidth(loaded.navWidth),
    // 手改设置文件时把未知打开目标回退默认，避免渲染层拿着脏值渲染菜单勾选
    workdirOpenTarget: loaded.workdirOpenTarget === "vscode" ? "vscode" : "explorer",
    // 手改设置文件时把字号夹回合法范围，非法值回退默认
    sessionStreamFontPx: clampSessionStreamFontPx(loaded.sessionStreamFontPx),
    fontUiPreset: normalizeFontUiPreset(loaded.fontUiPreset),
    fontMonoPreset: normalizeFontMonoPreset(loaded.fontMonoPreset),
    questionRailStyle: normalizeRailStyle(loaded.questionRailStyle),
    // 手改设置文件时把非法主题色回退默认，避免渲染层拿着脏值写 CSS 变量
    accentColor: normalizeAccentColor(loaded.accentColor),
    appIcon: normalizeAppIconId(loaded.appIcon),
    // 壁纸路径 / 遮罩强度同样归一：不支持的文件类型与非法强度都回退默认（docs/design/111）
    wallpaperPath: normalizeWallpaperPath(loaded.wallpaperPath),
    wallpaperDim: clampWallpaperDim(loaded.wallpaperDim),
    // 手改设置文件时把界面缩放夹回 50%–200% 并对齐步进
    uiZoom: normalizeUiZoom(loaded.uiZoom),
    // 手改设置文件时把未知形象 id 回退默认，避免渲染层拿着空值不画
    inputBuddy: normalizeInputBuddy(loaded.inputBuddy),
    // 手改设置文件时把未知思考动画 id 回退为原有 π 标记
    thinkingAnimation: normalizeThinkingAnimation(loaded.thinkingAnimation),
    inputEffect: normalizeInputEffect(loaded.inputEffect),
    // 快捷键只做结构校验：合法清单由渲染层注册表归一（hydrate 必经，兜底等价前移）
    shortcuts: sanitizeShortcutsRecord(loaded.shortcuts),
    // 启动动画：手改设置文件时也把标识 / 字号 / 速度 / 字体归一
    splashEnabled: typeof loaded.splashEnabled === "boolean" ? loaded.splashEnabled : true,
    splashLogoImage: normalizeSplashLogoImage(loaded.splashLogoImage),
    splashLogoSize: clampSplashLogoSize(loaded.splashLogoSize),
    splashFontPreset: normalizeSplashFontPreset(loaded.splashFontPreset),
    splashTextZh: normalizeSplashText(loaded.splashTextZh, DEFAULT_SPLASH_TEXT_ZH),
    splashTextEn: normalizeSplashText(loaded.splashTextEn, DEFAULT_SPLASH_TEXT_EN),
    splashTextSub: normalizeSplashText(loaded.splashTextSub, DEFAULT_SPLASH_TEXT_SUB),
    splashSpeed: clampSplashSpeed(loaded.splashSpeed),
  };
  setI18nLocale(resolveLocale(cache.locale, app.getLocale()));
  return cache;
}

/** 合并更新设置并写盘（写穿；调用频率低，同步写即可）。 */
export function updateSettings(patch: Partial<PideskSettings>): PideskSettings {
  const current = getSettings();
  if (readFailed) throw new Error("SETTINGS_UNREADABLE");
  const next: PideskSettings = { ...current, ...patch };
  next.projectFolders = normalizeProjectFolders(next.projectFolders, next.projects);
  next.locale = normalizeLocalePreference(next.locale);
  next.closeAction = isCloseAction(next.closeAction) ? next.closeAction : "ask";
  // 选择隐藏偏好时一并启用托盘；之后仍可单独关闭常驻图标。
  if (patch.closeAction === "tray") next.showInTray = true;
  next.fontUiPreset = normalizeFontUiPreset(next.fontUiPreset);
  next.fontMonoPreset = normalizeFontMonoPreset(next.fontMonoPreset);
  next.questionRailStyle = normalizeRailStyle(next.questionRailStyle);
  next.inputBuddy = normalizeInputBuddy(next.inputBuddy);
  next.thinkingAnimation = normalizeThinkingAnimation(next.thinkingAnimation);
  next.inputEffect = normalizeInputEffect(next.inputEffect);
  next.accentColor = normalizeAccentColor(next.accentColor);
  next.appIcon = normalizeAppIconId(next.appIcon);
  next.wallpaperPath = normalizeWallpaperPath(next.wallpaperPath);
  next.wallpaperDim = clampWallpaperDim(next.wallpaperDim);
  next.navWidth = clampNavWidth(next.navWidth);
  next.workdirOpenTarget = next.workdirOpenTarget === "vscode" ? "vscode" : "explorer";
  next.uiZoom = normalizeUiZoom(next.uiZoom);
  next.shortcuts = sanitizeShortcutsRecord(next.shortcuts);
  next.sessionOrder = sanitizeSessionOrder(next.sessionOrder) ?? DEFAULT_SETTINGS.sessionOrder;
  next.turnFileChangesHistory = normalizeTurnFileChangesHistory(next.turnFileChangesHistory);
  next.nativeFeatures = nativeFeatures(next.nativeFeatures);
  next.computerConsentVersion = computerConsentVersion(next.computerConsentVersion);
  next.sessionIdleReclaimMinutes = normalizeSessionIdleReclaimMinutes(
    next.sessionIdleReclaimMinutes,
  );
  next.splashEnabled = next.splashEnabled !== false;
  next.splashLogoImage = normalizeSplashLogoImage(next.splashLogoImage);
  next.splashLogoSize = clampSplashLogoSize(next.splashLogoSize);
  next.splashFontPreset = normalizeSplashFontPreset(next.splashFontPreset);
  next.splashTextZh = normalizeSplashText(next.splashTextZh, DEFAULT_SPLASH_TEXT_ZH);
  next.splashTextEn = normalizeSplashText(next.splashTextEn, DEFAULT_SPLASH_TEXT_EN);
  next.splashTextSub = normalizeSplashText(next.splashTextSub, DEFAULT_SPLASH_TEXT_SUB);
  next.splashSpeed = clampSplashSpeed(next.splashSpeed);
  if (patch.projects !== undefined) revokeRemoteForProjectChanges(current.projects, next.projects);
  const payload = legacySessionTitlesPresent
    ? { ...next, sessionTitles: legacySessionTitles }
    : next;
  writeProfileObject(settingsFilePath(), payload);
  // 写盘失败时保留已生效的设置，媒体协议不能读到尚未保存的新壁纸路径。
  cache = next;
  if (JSON.stringify(current.voice) !== JSON.stringify(next.voice)) {
    for (const listener of voiceSettingsListeners) {
      try {
        listener();
      } catch {
        /* The saved settings remain authoritative. */
      }
    }
  }
  if (
    current.computerConsentVersion !== next.computerConsentVersion ||
    nativeFeatureKeys.some((key) => current.nativeFeatures[key] !== next.nativeFeatures[key])
  ) {
    for (const listener of nativeSettingsListeners) {
      try {
        listener();
      } catch {
        /* A failed observer must not undo a saved preference. */
      }
    }
  }
  setI18nLocale(resolveLocale(next.locale, app.getLocale()));
  const featuresChanged = nativeCatalogFeatures.some(
    (key) => current.nativeFeatures[key] !== next.nativeFeatures[key],
  );
  if (featuresChanged || current.locale !== next.locale) {
    for (const listener of catalogListeners) {
      try {
        listener(featuresChanged);
      } catch {
        // 目录刷新失败不影响已保存的设置。
      }
    }
  }
  if (patch.projects !== undefined || patch.projectFolders !== undefined)
    publishProjectCatalogChange();
  return next;
}
