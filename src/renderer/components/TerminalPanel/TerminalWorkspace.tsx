import {
  Plus,
  SquareSplitHorizontal,
  SquareSplitVertical,
  Terminal,
  X,
} from "@phosphor-icons/react";
import {
  Fragment,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { resolveFontMonoStack } from "../../../shared/fontPresets";
import { useT } from "../../hooks/useT";
import { terminalService } from "../../services/terminalService";
import { useProjectStore } from "../../stores/projectStore";
import type {
  TerminalSplitDirection,
  TerminalTab as TerminalTabData,
} from "../../stores/terminalPanes";
import {
  MAX_TERMINAL_TABS,
  type TerminalSurface,
  useTerminalStore,
} from "../../stores/terminalStore";
import { useUiStore } from "../../stores/uiStore";
import { Button } from "../ui/Button";
import { ContextMenu } from "../ui/ContextMenu";
import { IconButton } from "../ui/IconButton";
import type { MenuItem } from "../ui/Menu";
import { PtyTerminal, type PtyTerminalHandle } from "../ui/PtyTerminal";
import { TerminalTab } from "./TerminalTab";
import styles from "./TerminalWorkspace.module.css";

const MIN_SPLIT_RATIO = 0.2;
const MAX_SPLIT_RATIO = 0.8;

interface TerminalWorkspaceProps {
  surface: TerminalSurface;
  visible: boolean;
  onHide?: () => void;
}

interface SplitResizeSession {
  /** 按下时的指针坐标（row 取 clientX、column 取 clientY）。 */
  start: number;
  startRatio: number;
  /** 分屏容器在拖拽轴上的总尺寸，比例按像素增量换算。 */
  span: number;
  moved: boolean;
}

/** 底部面板与右侧栏共用的终端工作区：页签、工具条和分屏共用同一个 store。 */
export function TerminalWorkspace({ surface, visible, onHide }: TerminalWorkspaceProps) {
  const t = useT();
  const {
    tabs,
    activeTab,
    panes,
    focusedPane,
    split,
    createTab,
    closeTab,
    renameTab,
    setActiveTab,
    toggleSplit,
    focusPane,
    ensureInitialized,
    focusedSurface,
    focusSurface,
  } = useTerminalStore();
  const { currentProject, ready } = useProjectStore();
  const { fontMonoPreset, shortcuts } = useUiStore();
  const rootRef = useRef<HTMLDivElement>(null);
  const paneRefs = useRef<(PtyTerminalHandle | null)[]>([]);
  const groupRef = useRef<HTMLDivElement>(null);
  const splitResizeRef = useRef<SplitResizeSession | null>(null);
  // 每个显示位置独立记住拖拽比例，避免尺寸不同的两处互相挤压。
  const [splitRatio, setSplitRatio] = useState<Record<TerminalSplitDirection, number>>({
    row: 0.5,
    column: 0.5,
  });
  const [splitDragging, setSplitDragging] = useState(false);
  const [menu, setMenu] = useState<{ tabId: string; x: number; y: number } | null>(null);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);

  useEffect(() => {
    if (visible && ready) ensureInitialized(currentProject?.dir);
  }, [visible, ready, ensureInitialized, currentProject?.dir]);

  useEffect(() => {
    if (visible) focusSurface(surface);
  }, [visible, surface, focusSurface]);

  const activeTabId = activeTab?.id;
  useEffect(() => {
    if (!visible || focusedSurface !== surface || !activeTabId) return;
    if (
      document.activeElement instanceof HTMLInputElement &&
      rootRef.current?.contains(document.activeElement)
    )
      return;
    paneRefs.current[focusedPane]?.focus();
  }, [visible, activeTabId, focusedPane, focusedSurface, surface]);

  useEffect(
    () => () => {
      if (splitResizeRef.current?.moved) {
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }
    },
    [],
  );

  const newTerminal = (): void => {
    void createTab(currentProject?.dir);
  };

  const closeMenu = useCallback(() => setMenu(null), []);

  const openTabMenu = (tab: TerminalTabData, event: React.MouseEvent<HTMLElement>): void => {
    event.preventDefault();
    setMenu({ tabId: tab.id, x: event.clientX, y: event.clientY });
  };

  // 右键菜单条目：针对被右键的那个实例（不要求是当前激活 Tab）
  const menuItems: MenuItem[] = menu
    ? [
        {
          key: "rename",
          label: t("common.rename"),
          onSelect: () => {
            setRenamingTabId(menu.tabId);
            setMenu(null);
          },
        },
        {
          key: "new",
          label: t("panels.terminal.newTab"),
          onSelect: () => {
            newTerminal();
            setMenu(null);
          },
        },
        {
          key: "close",
          label: t("panels.terminal.closeTab"),
          onSelect: () => {
            closeTab(menu.tabId);
            setMenu(null);
          },
        },
      ]
    : [];

  // 点击窗格：把焦点（工具条高亮 / 分屏落点）与键盘输入都交给它。
  // 空白处点击不会落到 xterm 的 textarea 上，必须显式 focus 一次
  const focusPaneAt = (index: number): void => {
    focusPane(index);
    paneRefs.current[index]?.focus();
  };

  const onSplitResizeStart = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const group = groupRef.current;
    const direction = split;
    if (event.button !== 0 || !group || !direction) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = group.getBoundingClientRect();
    splitResizeRef.current = {
      start: direction === "row" ? event.clientX : event.clientY,
      startRatio: splitRatio[direction],
      span: direction === "row" ? rect.width : rect.height,
      moved: false,
    };
    setSplitDragging(true);
  };

  const onSplitResizeMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const session = splitResizeRef.current;
    const direction = split;
    if (!session || !direction || session.span <= 0) return;
    if (!session.moved) {
      session.moved = true;
      document.body.style.cursor = direction === "row" ? "col-resize" : "row-resize";
      document.body.style.userSelect = "none";
    }
    const position = direction === "row" ? event.clientX : event.clientY;
    const ratio = clampSplitRatio(session.startRatio + (position - session.start) / session.span);
    setSplitRatio((prev) => (prev[direction] === ratio ? prev : { ...prev, [direction]: ratio }));
  };

  const onSplitResizeEnd = (): void => {
    if (!splitResizeRef.current) return;
    splitResizeRef.current = null;
    setSplitDragging(false);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  };

  return (
    <div
      ref={rootRef}
      className={styles.workspace}
      data-terminal-surface={surface}
      onPointerDownCapture={() => focusSurface(surface)}
      onFocusCapture={(event) => {
        if (event.target instanceof HTMLTextAreaElement) focusSurface(surface);
      }}
    >
      <div className={styles.toolbar}>
        <div className={styles.tabs}>
          {surface === "bottom" && (
            <span className={styles.label}>
              <Terminal size={16} weight="regular" />
              {t("panels.terminal.title")}
            </span>
          )}
          {tabs.map((tab) => (
            <TerminalTab
              key={tab.id}
              tab={tab}
              active={tab.id === activeTab?.id}
              renaming={tab.id === renamingTabId}
              onSelect={() => {
                focusSurface(surface);
                setActiveTab(tab.id);
                paneRefs.current[focusedPane]?.focus();
              }}
              onClose={() => closeTab(tab.id)}
              onContextMenu={(event) => openTabMenu(tab, event)}
              onStartRename={() => setRenamingTabId(tab.id)}
              onRenameCommit={(title) => {
                renameTab(tab.id, title);
                setRenamingTabId(null);
              }}
              onRenameCancel={() => setRenamingTabId(null)}
            />
          ))}
          <IconButton
            className={styles.iconBtnCompact}
            title={
              tabs.length >= MAX_TERMINAL_TABS
                ? t("terminal.maxTabs", { count: MAX_TERMINAL_TABS })
                : t("terminal.newInstance")
            }
            disabled={tabs.length >= MAX_TERMINAL_TABS}
            onClick={newTerminal}
          >
            <Plus size={16} weight="regular" />
          </IconButton>
        </div>
        <div className={styles.actions}>
          <IconButton
            className={styles.iconBtnCompact}
            title={split === "row" ? t("terminal.unsplit") : t("terminal.splitRow")}
            active={split === "row"}
            disabled={!activeTab}
            onClick={() => void toggleSplit("row", currentProject?.dir)}
          >
            <SquareSplitHorizontal size={16} weight={split === "row" ? "fill" : "regular"} />
          </IconButton>
          <IconButton
            className={styles.iconBtnCompact}
            title={split === "column" ? t("terminal.unsplit") : t("terminal.splitColumn")}
            active={split === "column"}
            disabled={!activeTab}
            onClick={() => void toggleSplit("column", currentProject?.dir)}
          >
            <SquareSplitVertical size={16} weight={split === "column" ? "fill" : "regular"} />
          </IconButton>
          {onHide && (
            <IconButton
              className={styles.iconBtnCompact}
              title={t("titleBar.hideTerminal", { shortcut: shortcuts.toggleTerminal })}
              onClick={onHide}
            >
              <X size={16} weight="regular" />
            </IconButton>
          )}
        </div>
      </div>
      <div className={styles.content}>
        {panes.length > 0 ? (
          <div
            ref={groupRef}
            className={[
              styles.paneGroup,
              split === "row" ? styles.splitRow : split === "column" ? styles.splitColumn : "",
            ].join(" ")}
          >
            {panes.map((paneId, index) => {
              const tab = tabs.find((item) => item.id === paneId) ?? null;
              return (
                <Fragment key={paneId}>
                  {index > 0 && (
                    <div
                      className={[
                        styles.splitHandle,
                        splitDragging ? styles.splitHandleDragging : "",
                      ].join(" ")}
                      title={t("terminal.splitHandle")}
                      onPointerDown={onSplitResizeStart}
                      onPointerMove={onSplitResizeMove}
                      onPointerUp={onSplitResizeEnd}
                      onPointerCancel={onSplitResizeEnd}
                    />
                  )}
                  <div
                    className={[
                      styles.pane,
                      split !== null && index === focusedPane ? styles.paneFocused : "",
                    ].join(" ")}
                    style={
                      split
                        ? { flexGrow: index === 0 ? splitRatio[split] : 1 - splitRatio[split] }
                        : undefined
                    }
                    onPointerDown={() => focusPaneAt(index)}
                  >
                    {tab?.exited ? (
                      <div className={styles.exitState}>
                        <p>
                          {t("panels.terminal.exited", {
                            code: tab.exitCode ?? t("common.unknown"),
                          })}
                        </p>
                        <Button onClick={newTerminal}>{t("panels.terminal.newTab")}</Button>
                      </div>
                    ) : tab ? (
                      <PtyTerminal
                        ref={(handle) => {
                          paneRefs.current[index] = handle;
                          return () => {
                            paneRefs.current[index] = null;
                          };
                        }}
                        ariaLabel={t("terminal.instanceAria", { title: tab.title })}
                        fontFamily={resolveFontMonoStack(fontMonoPreset)}
                        subscribeData={(callback) =>
                          terminalService.subscribeData(tab.id, callback)
                        }
                        replay={() => terminalService.getReplay(tab.id)}
                        windowsPty={terminalService.getWindowsPty(tab.id)}
                        onData={(data) => terminalService.write(tab.id, data)}
                        visible={visible}
                        connectViewport={(apply) => terminalService.connectViewport(tab.id, apply)}
                      />
                    ) : null}
                  </div>
                </Fragment>
              );
            })}
          </div>
        ) : (
          <div className={styles.emptyState}>
            <p>{t("terminal.empty")}</p>
            <Button onClick={newTerminal}>{t("panels.terminal.newTab")}</Button>
          </div>
        )}
      </div>
      {menu && (
        <ContextMenu position={{ x: menu.x, y: menu.y }} items={menuItems} onClose={closeMenu} />
      )}
    </div>
  );
}

function clampSplitRatio(value: number): number {
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, value));
}
