import React, { type CSSProperties, useEffect, useRef, useState } from "react";
import { t } from "../shared/i18n";
import styles from "./App.module.css";
import { CommandPalette } from "./components/CommandPalette/CommandPalette";
import { ComputerConsentDialog } from "./components/ComputerUse/ComputerConsentDialog";
import { DesktopVoiceInput } from "./components/ComputerUse/DesktopVoiceInput";
import { ContextSidebar } from "./components/ContextSidebar/ContextSidebar";
import { ExtensionsPage } from "./components/Extensions/ExtensionsPage";
import { ExtensionViewHost } from "./components/ExtensionView/ExtensionViewHost";
import { HistoryQuoteDialogHost } from "./components/HistorySearch/HistoryQuoteDialog";
import { McpPage } from "./components/Mcp/McpPage";
import { MobilePage } from "./components/Mobile/MobilePage";
import { ReviewCommentEditorHost } from "./components/Review/ReviewCommentEditorHost";
import { RollbackPromptHost } from "./components/Review/RollbackPromptHost";
import { ReviewWindow } from "./components/ReviewWindow/ReviewWindow";
import { ScheduledTasksPage } from "./components/ScheduledTasks/ScheduledTasksPage";
import { SessionArea } from "./components/SessionArea/SessionArea";
import { SessionMonitor } from "./components/SessionMonitor/SessionMonitor";
import { ExtensionUiDialogHost } from "./components/SessionUi/ExtensionUiDialogHost";
import { SettingsDialog } from "./components/Settings/SettingsDialog";
import { SideNav } from "./components/SideNav/SideNav";
import { SplashGate } from "./components/Splash/SplashGate";
import { TerminalPanel } from "./components/TerminalPanel/TerminalPanel";
import { TitleBar } from "./components/TitleBar/TitleBar";
import { Toast } from "./components/ui/Toast";
import { ContinuousVoiceInput } from "./components/Voice/ContinuousVoiceInput";
import { VoiceSetupHost } from "./components/Voice/VoiceSetupDialog";
import { WallpaperBackground } from "./components/Wallpaper/WallpaperBackground";
import { CloseRequestDialogHost } from "./components/Window/CloseRequestDialog";
import { useContextSidebarCollapse } from "./hooks/useContextSidebarCollapse";
import { useGlobalShortcuts } from "./hooks/useGlobalShortcuts";
import { useNotificationSounds } from "./hooks/useNotificationSounds";
import { useSessionMonitorDock } from "./hooks/useSessionMonitorDock";
import { useSessionUsageHeartbeat } from "./hooks/useSessionUsageHeartbeat";
import { useVoiceEngineNotices } from "./hooks/useVoiceEngineNotices";
import { procService } from "./services/procService";
import { ComposerProvider } from "./stores/composerStore";
import { ExtensionViewProvider, useExtensionViewStore } from "./stores/extensionViewStore";
import { HistoryNavigationProvider } from "./stores/historyNavigation";
import { InspectorProvider } from "./stores/inspectorStore";
import { ProjectProvider } from "./stores/projectStore";
import { ReviewProvider } from "./stores/reviewStore";
import { SessionBrowserProvider } from "./stores/SessionBrowserProvider";
import { SchedulerProvider, useSchedulerStore } from "./stores/schedulerStore";
import { SessionProvider, useSessionMeta } from "./stores/sessionStore";
import { StyleEditProvider } from "./stores/styleEditStore";
import { TerminalProvider } from "./stores/terminalStore";
import { UiProvider, useUiStore } from "./stores/uiStore";
import { bindUpdateStatusStream } from "./stores/updateStore";

function CentralPage() {
  const { page } = useUiStore();
  switch (page) {
    case "extensions":
      return <ExtensionsPage />;
    case "scheduled":
      return <ScheduledTasksPage />;
    case "mcp":
      return <McpPage />;
    default:
      return <SessionArea />;
  }
}

/**
 * 定时任务 → 侧栏桥：调度器派发新会话是主进程侧落盘，侧栏历史不会自发重扫；
 * 检测到新「已派发」运行记录时拉一次 listAll，让侧栏立刻出现这条会话。
 */
function SchedulerSessionBridge() {
  const { runs } = useSchedulerStore();
  const { refreshSidebarSessions } = useSessionMeta();
  const seenRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const seen = seenRef.current;
    const fresh = runs.filter((run) => run.status === "dispatched" && !seen.has(run.id));
    if (fresh.length === 0) return;
    for (const run of fresh) seen.add(run.id);
    void refreshSidebarSessions();
  }, [runs, refreshSidebarSessions]);
  return null;
}

/**
 * 把 active SessionId 同步给 ExtensionViewStore（多会话过滤扩展 View）。
 * 单独桥接组件：sessionStore 不依赖 extensionViewStore，避免 Provider/HMR 环。
 */
function ExtensionViewSessionBridge() {
  const { activeSessionId } = useSessionMeta();
  const { bindActiveViewSession } = useExtensionViewStore();
  useEffect(() => {
    bindActiveViewSession(activeSessionId);
  }, [activeSessionId, bindActiveViewSession]);
  return null;
}

/** 系统提示音：在 SessionProvider 内挂载，旁路订阅会话/终端/扩展事件（docs/design/18）。 */
function NotificationSoundsBridge() {
  useNotificationSounds();
  return null;
}

/** 应用更新状态流：订阅主进程 push，供设置导航角标与 About 面板共用（docs/design/35）。 */
function UpdateStatusBridge() {
  useEffect(() => bindUpdateStatusStream(), []);
  return null;
}

/** 后台进程退出保护：保留上次异常退出残留服务提示，具体生命周期由主进程管理。 */
function ProcStreamBridge() {
  const { showToast } = useUiStore();
  useEffect(() => {
    void procService.residualNotice().then((hit) => {
      if (hit) showToast(t("proc.residual.warning"));
    });
  }, [showToast]);
  return null;
}

/** 简单错误边界：扩展 View store 异常时不拖垮整个会话区/输入栏。 */
class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, color: "#f5a8a8", fontFamily: "sans-serif" }}>
          <p>{t("common.appError.title")}</p>
          <p style={{ opacity: 0.7, fontSize: 12 }}>{String(this.state.error.message)}</p>
          <button type="button" onClick={() => this.setState({ error: null })}>
            {t("common.appError.retry")}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * 底部终端面板宿主：首次展开后保持挂载，隐藏只是 display:none，
 * 保证 xterm 缓冲与 pty 会话不因收起面板而丢失（可见性 ≠ 进程生命周期）。
 */
function TerminalPanelHost() {
  const { terminalPanelVisible } = useUiStore();
  const [mounted, setMounted] = useState(terminalPanelVisible);
  useEffect(() => {
    if (terminalPanelVisible) setMounted(true);
  }, [terminalPanelVisible]);
  if (!mounted) return null;
  return <TerminalPanel hidden={!terminalPanelVisible} />;
}

function AppLayout() {
  const {
    navCollapsed,
    navWidth,
    rightSidebarOpen,
    rightSidebarWidth,
    reviewWindowOpen,
    page,
    wallpaperPath,
    wallpaperRevision,
    wallpaperDim,
  } = useUiStore();
  const { phase } = useSessionMeta();
  // 右侧侧栏收展走下拉曲线补间（docs/design/53）：mounted/closed 滞后于 store，
  // 收起演完才卸载 aside、才套 sidebarClosed，补间写的就是下面的同一个 CSS 变量
  const sidebar = useContextSidebarCollapse(rightSidebarOpen, rightSidebarWidth);
  // 会话监控卡（docs/design/96）：只在「会话页 + 有会话 + 右侧栏收起」的落点上出现，
  // 宽度让位与侧栏补间互补，中央区列宽在开/关侧栏之间不跳
  const monitorVisible = page === "session" && phase !== "empty" && !rightSidebarOpen;
  // 只有侧栏收展才补间：切页 / 回到空态本来就瞬时，再挤一下新页面反而更晃
  const monitorAnimated = page === "session" && phase !== "empty";
  const monitorMounted = useSessionMonitorDock(sidebar.ref, monitorVisible, monitorAnimated);
  useGlobalShortcuts();
  useVoiceEngineNotices();
  // 会话使用心跳（docs/design/138）：后台会话空闲回收靠它知道「用户还在看这个会话」
  useSessionUsageHeartbeat();

  return (
    <div
      ref={sidebar.ref}
      className={[
        styles.app,
        navCollapsed ? styles.navCollapsed : "",
        sidebar.closed ? styles.sidebarClosed : "",
      ]
        .filter(Boolean)
        .join(" ")}
      // 两侧栏宽度的静态真值（CSS 兜底 + 首帧）：网格轨道在运行时由 utils/panelGeometry
      // 直写（左栏拖拽 / 右栏收展补间 / 窗口夹取），不逐帧改这些继承型变量（见该文件头）。
      // 折叠宽度不在这里重复声明：--nav-track 由 .navCollapsed 切到 --nav-width-collapsed，
      // 而网格轨道在运行时被内联值接管，所以折叠宽度同样经 writePanelGeometry 写数值。
      style={
        {
          "--nav-width": `${navWidth}px`,
          "--context-sidebar-width": `${rightSidebarWidth}px`,
        } as CSSProperties
      }
    >
      {wallpaperPath ? (
        <WallpaperBackground
          key={`${wallpaperPath}:${wallpaperRevision}`}
          path={wallpaperPath}
          revision={wallpaperRevision}
          dim={wallpaperDim}
        />
      ) : null}
      <TitleBar />
      <DesktopVoiceInput />
      <ContinuousVoiceInput />
      <VoiceSetupHost />
      <ComputerConsentDialog />
      <SideNav />
      <main className={styles.main}>
        <div className={styles.pageArea}>
          <div className={styles.pageStage}>
            <CentralPage />
          </div>
          {monitorMounted ? (
            <div className={styles.monitorDock} data-panel-geo="monitor-dock">
              <SessionMonitor active={monitorVisible} />
            </div>
          ) : null}
        </div>
        <TerminalPanelHost />
      </main>
      {sidebar.mounted && <ContextSidebar />}
      <SettingsDialog />
      <MobilePage />
      <AppErrorBoundary>
        <ExtensionViewHost />
        <ExtensionUiDialogHost />
      </AppErrorBoundary>
      <CommandPalette />
      <HistoryQuoteDialogHost />
      {reviewWindowOpen && <ReviewWindow />}
      <CloseRequestDialogHost />
      <Toast />
    </div>
  );
}

/** 应用根组件：Provider 组合 + 三栏布局骨架（左导航 → 中央会话 → 右侧上下文）。 */
export function App() {
  return (
    <>
      {/* 启动动画在 Provider 之外挂载：不依赖任何 store，首帧就能接管黑幕 */}
      <SplashGate />
      <UiProvider>
        <ProjectProvider>
          <ComposerProvider>
            {/* 边界放在 ExtensionViewProvider 外：Provider 自身崩溃时输入区仍可恢复 */}
            <AppErrorBoundary>
              <ExtensionViewProvider>
                <SessionProvider>
                  <ExtensionViewSessionBridge />
                  <NotificationSoundsBridge />
                  <SchedulerProvider>
                    <SchedulerSessionBridge />
                    <ReviewProvider>
                      <RollbackPromptHost />
                      <ReviewCommentEditorHost />
                      <TerminalProvider>
                        <SessionBrowserProvider>
                          <InspectorProvider>
                            <StyleEditProvider>
                              <UpdateStatusBridge />
                              <ProcStreamBridge />
                              <HistoryNavigationProvider>
                                <AppLayout />
                              </HistoryNavigationProvider>
                            </StyleEditProvider>
                          </InspectorProvider>
                        </SessionBrowserProvider>
                      </TerminalProvider>
                    </ReviewProvider>
                  </SchedulerProvider>
                </SessionProvider>
              </ExtensionViewProvider>
            </AppErrorBoundary>
          </ComposerProvider>
        </ProjectProvider>
      </UiProvider>
    </>
  );
}
