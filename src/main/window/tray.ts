import { app, BrowserWindow, Menu, Tray } from "electron";
import { t } from "../../shared/i18n";
import { resolveAppIconImage } from "../appIcon";
import { getSettings } from "../settings/settings";

/**
 * 系统托盘（设置「在系统托盘显示」）。
 * 常驻图标与关窗行为分别设置；托盘菜单提供「显示主窗口 / 退出」。
 *
 * 不 import createMainWindow：避免与 close-to-tray 形成模块环。
 * 单窗口应用，显示时直接取当前 BrowserWindow 即可。
 */

let tray: Tray | null = null;
interface ComputerTrayStatus {
  title: string;
  statusKey?: string;
  stop: () => void;
  paused?: boolean;
  pause?: () => void;
  resume?: () => void;
  reveal?: () => void;
}
let computer: ComputerTrayStatus | undefined;
let voice: { phase: string; cancel: () => void } | undefined;
let continuous: { phase: string; stop: () => void } | undefined;
/** 用户显式选择退出（托盘菜单）时置 true，允许 close 真正销毁窗口。 */
let quitting = false;

/** 是否正在走应用退出流程（close-to-tray 需据此放行 close）。 */
export function isQuittingApp(): boolean {
  return quitting;
}

export function markQuitting(): void {
  quitting = true;
}

/** 原生退出确认取消后恢复正常关窗询问。 */
export function cancelQuitting(): void {
  quitting = false;
}

function showMainWindow(onlyIfHidden = false): void {
  const win = BrowserWindow.getAllWindows().find((candidate) => candidate.getTitle() === "PiDesk");
  if (!win || (onlyIfHidden && win.isVisible())) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray(): void {
  const icon = resolveAppIconImage();
  // 无图标时 Tray 构造可能失败；宁可不显示托盘也不让设置写入崩溃
  if (!icon) return;
  tray = new Tray(icon);
  refreshTrayMenu();
  // Windows 左键单击：显示/聚焦主窗口
  tray.on("click", () => showMainWindow());
}

function refreshTrayMenu(): void {
  if (!tray || tray.isDestroyed()) return;
  const task = computer;
  tray.setToolTip(
    continuous
      ? `PiDesk · ${t(`voice.continuous.${continuous.phase}`)}`
      : voice
        ? `PiDesk · ${t(`voice.desktop.${voice.phase}`)}`
        : computer
          ? `PiDesk · ${t(computer.statusKey ?? (computer.paused ? "computer.paused" : "computer.active"))} · ${computer.title}`.slice(
              0,
              120,
            )
          : "PiDesk",
  );
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "显示主窗口", click: () => showMainWindow() },
      ...(task
        ? [
            {
              label:
                `${t(task.statusKey ?? (task.paused ? "computer.paused" : "computer.active"))} · ${task.title}`.slice(
                  0,
                  160,
                ),
              enabled: false,
            },
            ...(task.reveal ? [{ label: t("computer.task.return"), click: task.reveal }] : []),
            ...(task.paused
              ? [{ label: t("computer.resume"), click: task.resume }]
              : task.pause
                ? [{ label: t("computer.task.pause"), click: task.pause }]
                : []),
            { label: t("computer.stop"), click: task.stop },
          ]
        : []),
      ...(voice ? [{ label: t("voice.capture.cancel"), click: () => voice?.cancel() }] : []),
      ...(continuous
        ? [{ label: t("voice.continuous.stop"), click: () => continuous?.stop() }]
        : []),
      { type: "separator" },
      {
        label: "退出 PiDesk",
        click: () => {
          markQuitting();
          app.quit();
        },
      },
    ]),
  );
}

/** An active computer lease supplies a visible tray status and a model-independent stop action. */
export function setComputerTrayStatus(status?: ComputerTrayStatus): void {
  computer = status;
  if (status) applyTrayEnabled(true);
  else if (!voice && !continuous && !getSettings().showInTray) {
    destroyTray();
    return;
  }
  refreshTrayMenu();
}

/** Capture remains visible and cancellable even while the target application has focus. */
export function setVoiceTrayStatus(status?: { phase: string; cancel: () => void }): void {
  voice = status;
  if (status) applyTrayEnabled(true);
  else if (!computer && !continuous && !getSettings().showInTray) {
    destroyTray();
    return;
  }
  refreshTrayMenu();
}

/** Continuous capture has a distinct owner so an idle hold-to-talk refresh cannot clear it. */
export function setContinuousVoiceTrayStatus(status?: { phase: string; stop: () => void }): void {
  continuous = status;
  if (status) applyTrayEnabled(true);
  else if (!voice && !computer && !getSettings().showInTray) {
    destroyTray();
    return;
  }
  refreshTrayMenu();
}

function destroyTray(): void {
  tray?.destroy();
  tray = null;
}

/** 图标变体切换后就地换图；托盘未创建（设置关闭）或已销毁时静默跳过。 */
export function refreshTrayIcon(): void {
  if (!tray || tray.isDestroyed()) return;
  const icon = resolveAppIconImage();
  if (icon) tray.setImage(icon);
}

/** 按设置同步托盘显隐；重复调用幂等。 */
export function applyTrayEnabled(enabled: boolean): void {
  enabled ||= computer !== undefined || voice !== undefined || continuous !== undefined;
  if (enabled) {
    if (!tray || tray.isDestroyed()) {
      try {
        createTray();
      } catch (error) {
        destroyTray();
        console.warn("[tray] 创建托盘失败", error);
      }
    }
  } else {
    // 移除唯一可恢复入口之前先把主窗口带回来。
    if (tray) showMainWindow(true);
    destroyTray();
  }
}

/** 确保隐藏窗口之后仍有恢复入口；失败时调用方必须保持窗口可见。 */
export function ensureTrayForHide(): boolean {
  applyTrayEnabled(true);
  return tray !== null && !tray.isDestroyed();
}

/** 启动时按已持久化设置拉起/关闭托盘（createMainWindow 之后调用）。 */
export function initTrayFromSettings(): void {
  try {
    applyTrayEnabled(getSettings().showInTray);
  } catch {
    // 读设置失败不阻塞启动；用户可在设置页再开关一次
  }
}

/** 应用退出时释放托盘图标。 */
export function disposeTray(): void {
  destroyTray();
}
