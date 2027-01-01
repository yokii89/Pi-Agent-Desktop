import { describe, expect, it } from "vitest";
import type { PideskSettings } from "./ipc";
import { DEFAULT_NATIVE_FEATURES } from "./nativeFeatures";
import {
  diffSyncableSettings,
  parseSettingsSyncEnvelope,
  pickSyncableSettings,
  SYNCABLE_SETTINGS_KEYS,
  summarizeSettingValue,
} from "./settingsSync";
import { DEFAULT_VOICE_SETTINGS } from "./voice";

function fakeSettings(): PideskSettings {
  return {
    projects: [{ id: "p1", name: "demo", dir: "C:/demo" }],
    projectFolders: [
      {
        id: "f1",
        name: "Work",
        icon: "folder",
        color: "blue",
        collapsed: false,
        projectIds: ["p1"],
      },
    ],
    lastProjectId: "p1",
    terminalShell: "powershell",
    terminalTabCompletion: "cycle",
    theme: "dark",
    accentColor: null,
    appIcon: "classic",
    wallpaperPath: null,
    wallpaperDim: 70,
    uiZoom: 1,
    locale: "zh-CN",
    navCollapsed: true,
    navWidth: 248,
    workdirOpenTarget: "explorer",
    pinnedSessions: ["C:/s/a.jsonl"],
    globalPinnedSessions: ["C:/s/c.jsonl"],
    archivedSessions: { "C:/s/b.jsonl": 1 },
    sessionOrder: { p1: ["C:/s/a.jsonl"] },
    browserRecentUrls: [],
    defaultProjectDir: "C:/projects",
    showInTray: true,
    closeAction: "ask",
    browserEnabled: true,
    maxParallelSessions: 4,
    nativeFeatures: { ...DEFAULT_NATIVE_FEATURES },
    voice: { ...DEFAULT_VOICE_SETTINGS },
    sessionPrefetchEnabled: false,
    sessionIdleReclaimMinutes: 60,
    welcomeRecentsEnabled: true,
    notification: {
      enabled: true,
      volume: 0.5,
      focusPolicy: "always",
      sounds: {},
      scenarios: {},
    } as unknown as PideskSettings["notification"],
    sessionStreamFontPx: 16,
    fontUiPreset: "default",
    fontMonoPreset: "cascadia",
    questionRailStyle: "line",
    inputBuddy: "dog",
    thinkingAnimation: "pi",
    inputEffect: "ember",
    shortcuts: {},
    splashEnabled: true,
    splashLogoImage: "data:image/png;base64,AAAA",
    splashLogoSize: 140,
    splashFontPreset: "cascadia",
    splashTextZh: "求知 · 探索",
    splashTextEn: "Slow down and enjoy life.",
    splashTextSub: "Pi HARNESS",
    splashSpeed: 1,
  } as PideskSettings;
}

describe("settingsSync whitelist", () => {
  it("pick 只保留用户偏好，不含路径与会话键", () => {
    const picked = pickSyncableSettings(fakeSettings());
    expect(Object.keys(picked).sort()).toEqual([...SYNCABLE_SETTINGS_KEYS].sort());
    expect(picked).not.toHaveProperty("projects");
    expect(picked).not.toHaveProperty("projectFolders");
    expect(picked).not.toHaveProperty("piExecutablePath");
    // 标识图片是本机资产，不进 Gist；其余开屏偏好可同步
    expect(picked).not.toHaveProperty("splashLogoImage");
    // 壁纸路径 / 遮罩都是本机素材的附属状态，同样不进 Gist
    expect(picked).not.toHaveProperty("wallpaperPath");
    expect(picked).not.toHaveProperty("wallpaperDim");
    expect(picked).not.toHaveProperty("appIcon");
    expect(picked).not.toHaveProperty("voice");
    expect(picked.splashTextZh).toBe("求知 · 探索");
    expect(picked.theme).toBe("dark");
    // 侧栏宽度是用户偏好（docs/design/137）：跨端同步，不是本机机器状态
    expect(picked.navWidth).toBe(248);
    expect(picked.welcomeRecentsEnabled).toBe(true);
    expect(picked.thinkingAnimation).toBe("pi");
    expect(picked.inputEffect).toBe("ember");
  });

  it("解析合法信封", () => {
    const envelope = parseSettingsSyncEnvelope({
      format: 1,
      updatedAt: 100,
      appVersion: "0.3.0",
      deviceName: "PC",
      settings: pickSyncableSettings(fakeSettings()),
    });
    expect(envelope?.updatedAt).toBe(100);
    expect(envelope?.deviceName).toBe("PC");
  });

  it("拒绝未知 format 与坏形状", () => {
    expect(parseSettingsSyncEnvelope({ format: 2, updatedAt: 1, settings: {} })).toBeNull();
    expect(
      parseSettingsSyncEnvelope({ format: 1, updatedAt: Number.NaN, settings: {} }),
    ).toBeNull();
    expect(parseSettingsSyncEnvelope(null)).toBeNull();
  });

  it("diff 只列有差异的键，对象走 JSON 比较", () => {
    const local = pickSyncableSettings(fakeSettings());
    const remote = {
      ...local,
      theme: "light" as const,
      welcomeRecentsEnabled: false,
      thinkingAnimation: "twins" as const,
      inputEffect: "nebula" as const,
      navWidth: 320,
    };
    const changes = diffSyncableSettings(local, remote);
    expect(changes.map((c) => c.key).sort()).toEqual([
      "inputEffect",
      "navWidth",
      "theme",
      "thinkingAnimation",
      "welcomeRecentsEnabled",
    ]);
    expect(changes.find((c) => c.key === "navWidth")).toMatchObject({
      local: "248",
      remote: "320",
    });
    expect(changes.find((c) => c.key === "theme")).toMatchObject({
      local: "dark",
      remote: "light",
    });
  });

  it("summarize 标量原样、嵌套收成短文案", () => {
    expect(summarizeSettingValue(true)).toBe("true");
    expect(summarizeSettingValue("hello")).toBe("hello");
    expect(summarizeSettingValue([1, 2])).toBe("列表(2)");
    expect(summarizeSettingValue({ a: 1 })).toBe("对象");
    expect(summarizeSettingValue(null)).toBe("—");
  });
});
