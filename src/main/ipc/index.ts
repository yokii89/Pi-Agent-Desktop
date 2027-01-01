import type { IpcResult } from "../../shared/ipc";
import { registerBrowserIpc } from "../browser/browserIpc";
import { registerClipboardIpc } from "../clipboard/clipboardIpc";
import { registerComputerIpc } from "../computer/computerIpc";
import { registerCatalogIpc } from "../extension/catalogIpc";
import { registerExtensionIpc } from "../extension/extensionIpc";
import { registerNativeServices } from "../extension/nativeServices";
import { registerWorkerIpc } from "../extension/workerIpc";
import { registerFaviconIpc } from "../favicon/faviconIpc";
import { registerFsIpc } from "../fs/fsIpc";
import { registerGitIpc } from "../git/gitIpc";
import { registerGitHubIpc } from "../github/githubIpc";
import { registerMcpIpc } from "../mcp/mcpIpc";
import { registerModelOverridesIpc } from "../models/modelOverridesIpc";
import { registerNotificationIpc } from "../notification/notificationIpc";
import { registerProcIpc } from "../proc/processIpc";
import { registerProjectIpc } from "../project/projectIpc";
import { registerRemoteIpc } from "../remote/remoteIpc";
import { registerSchedulerIpc } from "../scheduler/schedulerIpc";
import { registerRuntimeIpc } from "../session/runtimeIpc";
import { registerSessionIpc } from "../session/sessionIpc";
import { registerSessionUiIpc } from "../session/sessionUiIpc";
import { registerSettingsIpc } from "../settings/settingsIpc";
import { registerTerminalIpc } from "../terminal/terminalIpc";
import { registerUpdaterIpc } from "../updater/updaterIpc";
import { registerUsageIpc } from "../usage/usageIpc";
import { registerViewActivateIpc } from "../view/viewActivateIpc";
import { registerViewIpc } from "../view/viewIpc";
import { registerContinuousVoiceIpc } from "../voice/continuousVoiceIpc";
import { registerVoiceIpc } from "../voice/voiceIpc";
import { registerWallpaperIpc } from "../wallpaper/wallpaperIpc";
import { registerInspectorFloatIpc } from "../window/inspectorFloatIpc";
import { registerSystemAccentColorIpc } from "../window/systemAccentColor";
import { registerWindowIpc } from "../window/windowIpc";

/** 集中注册所有 IPC handler。各域 handler 就近放在对应功能模块内。 */
export function registerIpc(): void {
  const registrars = [
    registerWindowIpc,
    registerClipboardIpc,
    registerSettingsIpc,
    registerSystemAccentColorIpc,
    registerNotificationIpc,
    registerProjectIpc,
    registerRemoteIpc,
    registerSessionIpc,
    registerSessionUiIpc,
    registerProcIpc,
    registerRuntimeIpc,
    registerSchedulerIpc,
    registerTerminalIpc,
    registerUsageIpc,
    registerVoiceIpc,
    registerContinuousVoiceIpc,
    registerComputerIpc,
    registerFsIpc,
    registerGitIpc,
    registerGitHubIpc,
    registerMcpIpc,
    registerModelOverridesIpc,
    registerBrowserIpc,
    registerExtensionIpc,
    registerNativeServices,
    registerCatalogIpc,
    registerWorkerIpc,
    registerFaviconIpc,
    registerViewIpc,
    registerViewActivateIpc,
    registerWallpaperIpc,
    registerUpdaterIpc,
    registerInspectorFloatIpc,
  ] as const;
  for (const register of registrars) {
    register();
  }
}

/** 渲染层 invoke 的统一入口类型提示（仅供主进程内部参考）。 */
export type IpcRegistrar = () => IpcResult<void>;
