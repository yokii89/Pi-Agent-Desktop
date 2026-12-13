import {
  ClockCounterClockwise,
  DeviceMobile,
  Folder,
  GearSix,
  Plugs,
  PlusCircle,
  PuzzlePiece,
  Timer,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavResize } from "../../hooks/useNavResize";
import { useSelectionPill } from "../../hooks/useSelectionPill";
import { useT } from "../../hooks/useT";
import { useExtensionViewStore } from "../../stores/extensionViewStore";
import { useProjectStore } from "../../stores/projectStore";
import { useSessionMeta } from "../../stores/sessionStore";
import { type PageId, useUiStore } from "../../stores/uiStore";
import { loadGsap, prefersReducedMotion } from "../../utils/animation";
import { buildSessionTree, excludeArchivedSessions } from "../../utils/sessionGroups";
import { SidebarMount } from "../ExtensionView/SidebarMount";
import { IconButton } from "../ui/IconButton";
import { PinnedList } from "./PinnedList";
import { ProjectList } from "./ProjectList";
import styles from "./SideNav.module.css";
import { TaskList } from "./TaskList";
import { UpdateButton } from "./UpdateButton";

/** ② 左侧导航：品牌、新建任务、扩展、项目树、任务（无项目归属的历史）、设置入口；支持折叠为图标列。 */
export function SideNav() {
  const t = useT();
  const {
    navCollapsed,
    navWidth,
    rightSidebarOpen,
    rightSidebarWidth,
    page,
    navigate,
    dispatch,
    settingsOpen,
    openSettings,
    mobileOpen,
    openMobile,
    shortcuts,
  } = useUiStore();
  const { newSession, allSessions, pinnedFiles, globalPinnedFiles, archivedFiles, sessionOrder } =
    useSessionMeta();
  const { sidebarProjects } = useProjectStore();
  const { sidebars: visibleSidebars } = useExtensionViewStore();
  // 设置快捷键可从配对浮窗内调用，此时高亮留给上层设置。
  const pairingActive = mobileOpen && !settingsOpen;
  const navPage = settingsOpen || mobileOpen ? null : page;

  // 选中药丸（docs/design/54）：选中真值 = page / settingsOpen / mobileOpen / activeSessionFile
  // 推导出的 data-side-active 标记，标记换行时药丸沿下拉曲线滑过去。
  const [navEl, setNavEl] = useState<HTMLElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const { pillRef } = useSelectionPill(navEl, scrollEl);

  // 拖拽调宽（docs/design/137）：把手贴在右缘，宽度持久化进设置。
  // 拖拽帧直写网格轨道，松手才提交 store（与右栏把手同一套语义）。
  const shellRef = useRef<HTMLDivElement>(null);
  const commitNavWidth = useMemo(
    () => (width: number) => dispatch({ type: "setNavWidth", width }),
    [dispatch],
  );
  const resize = useNavResize({
    shellRef,
    width: navWidth,
    collapsed: navCollapsed,
    sidebarOpen: rightSidebarOpen,
    sidebarWidth: rightSidebarWidth,
    commit: commitNavWidth,
  });

  // History → Project 归属：全局置顶条目提出进「置顶」分区；有工作目录且命中项目的进项目，
  // 其余进"任务"（无重复）；组内置顶由 buildSessionTree 提到各自列表最前；
  // 项目组再叠加用户拖拽出的手动顺序（docs/design/109）；
  // 已归档条目不进主列表（docs/design/32）
  const tree = useMemo(
    () =>
      buildSessionTree(
        excludeArchivedSessions(allSessions, archivedFiles),
        sidebarProjects,
        pinnedFiles,
        globalPinnedFiles,
        sessionOrder,
      ),
    [allSessions, archivedFiles, sidebarProjects, pinnedFiles, globalPinnedFiles, sessionOrder],
  );

  // 启动空闲时预热 GSAP chunk：首次展开项目的图标回弹、行内操作揭示不再等下载。
  // 仍是动态 import 的独立 chunk（不塞回主 bundle），只是把下载时机提前到空闲期。
  useEffect(() => {
    if (prefersReducedMotion()) return;
    const id = window.requestIdleCallback(() => void loadGsap(), { timeout: 2500 });
    return () => window.cancelIdleCallback(id);
  }, []);

  if (navCollapsed) {
    return (
      <div ref={shellRef} className={[styles.shell, styles.shellCollapsed].join(" ")}>
        {/* 折叠态不放把手：56px 是图标列的固定宽度，拖它没有可表达的结果
            （展开/折叠是开关的事）；把手只出现在展开态。 */}
        <nav
          className={[styles.nav, styles.collapsed].join(" ")}
          aria-label={t("sidenav.aria.main")}
        >
          <div className={styles.scrollArea}>
            <div className={styles.brandMini}>P</div>
            <IconButton
              title={t("sidenav.newTask.title", { shortcut: shortcuts.newTask })}
              onClick={newSession}
            >
              <PlusCircle size={20} weight="regular" />
            </IconButton>
            <IconButton
              title={t("sidenav.extensions")}
              active={navPage === "extensions"}
              onClick={() => navigate("extensions")}
            >
              <PuzzlePiece size={20} weight="regular" />
            </IconButton>
            <IconButton
              title={t("sidenav.mcp")}
              active={navPage === "mcp"}
              onClick={() => navigate("mcp")}
            >
              <Plugs size={20} weight="regular" />
            </IconButton>
            <IconButton
              title={t("sidenav.scheduled")}
              active={navPage === "scheduled"}
              onClick={() => navigate("scheduled")}
            >
              <Timer size={20} weight="regular" />
            </IconButton>
            <IconButton
              title={t("sidenav.projects")}
              onClick={() => dispatch({ type: "toggleNavCollapsed" })}
            >
              <Folder size={20} weight="regular" />
            </IconButton>
            <IconButton
              title={t("sidenav.tasks")}
              onClick={() => dispatch({ type: "toggleNavCollapsed" })}
            >
              <ClockCounterClockwise size={20} weight="regular" />
            </IconButton>
          </div>
          <div className={styles.bottomActions}>
            <UpdateButton collapsed />
            <IconButton
              title={t("remote.title")}
              active={pairingActive}
              onClick={openMobile}
              aria-haspopup="dialog"
            >
              <DeviceMobile size={20} weight="regular" />
            </IconButton>
            <IconButton
              title={t("sidenav.settings")}
              active={settingsOpen}
              onClick={openSettings}
              aria-haspopup="dialog"
            >
              <GearSix size={20} weight="regular" />
            </IconButton>
          </div>
        </nav>
      </div>
    );
  }

  return (
    <div ref={shellRef} className={styles.shell}>
      {/* 拖拽把手（docs/design/137）：贴在右缘，向右拖增宽、向左拖变窄。
          命中区 8px 但视觉提示只有居中 2px 渐隐竖线（与右栏把手同一形态，docs/design/65）。 */}
      <div
        className={[styles.resizeHandle, resize.dragging ? styles.resizeHandleDragging : ""].join(
          " ",
        )}
        title={t("sidenav.resizeWidth")}
        onPointerDown={resize.onPointerDown}
        onPointerMove={resize.onPointerMove}
      />
      <nav ref={setNavEl} className={styles.nav} aria-label={t("sidenav.aria.main")}>
        {/* 列表和固定底部入口仍共用同一块选中药丸。 */}
        <span ref={pillRef} className={styles.selectionPill} aria-hidden="true" />
        <div ref={setScrollEl} className={styles.scrollArea} data-side-nav-scroll="">
          <div className={styles.scrollContent}>
            <div className={styles.brand}>
              <span className={styles.brandName}>PiDesk</span>
              <span className={styles.beta}>{t("common.beta")}</span>
            </div>

            <button
              type="button"
              className={styles.newTask}
              data-side-hover=""
              onClick={newSession}
            >
              <PlusCircle size={20} weight="regular" />
              {t("sidenav.newTask")}
            </button>

            <button
              type="button"
              className={[
                styles.navItem,
                navPage === "extensions" ? styles.navItemActive : "",
              ].join(" ")}
              data-side-active={navPage === "extensions" ? "page" : undefined}
              data-side-hover=""
              onClick={() => navigate("extensions" satisfies PageId)}
            >
              <PuzzlePiece size={20} weight="regular" />
              {t("sidenav.extensions")}
            </button>

            <button
              type="button"
              className={[styles.navItem, navPage === "mcp" ? styles.navItemActive : ""].join(" ")}
              data-side-active={navPage === "mcp" ? "page" : undefined}
              data-side-hover=""
              onClick={() => navigate("mcp" satisfies PageId)}
            >
              <Plugs size={20} weight="regular" />
              {t("sidenav.mcp")}
            </button>

            <button
              type="button"
              className={[styles.navItem, navPage === "scheduled" ? styles.navItemActive : ""].join(
                " ",
              )}
              data-side-active={navPage === "scheduled" ? "page" : undefined}
              data-side-hover=""
              onClick={() => navigate("scheduled" satisfies PageId)}
            >
              <Timer size={20} weight="regular" />
              {t("sidenav.scheduled")}
            </button>

            <div className={styles.divider} />
            {tree.globalPinned.length > 0 ? (
              <>
                <PinnedList sessions={tree.globalPinned} />
                <div className={styles.divider} />
              </>
            ) : null}
            <ProjectList groups={tree.projectGroups} />

            <div className={styles.divider} />
            <TaskList tasks={tree.tasks} />

            {visibleSidebars.length > 0 ? (
              <>
                <div className={styles.divider} />
                <div className={styles.extSlots}>
                  {visibleSidebars.map((entry) => (
                    <SidebarMount key={entry.id} entry={entry} />
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </div>

        <div className={styles.bottomActions}>
          <button
            type="button"
            className={[styles.navItem, pairingActive ? styles.navItemActive : ""].join(" ")}
            data-side-active={pairingActive ? "page" : undefined}
            data-side-hover=""
            aria-haspopup="dialog"
            title={t("remote.title")}
            onClick={openMobile}
          >
            <DeviceMobile size={20} weight="regular" />
            <span className={styles.itemText}>{t("remote.title")}</span>
          </button>
          <div className={styles.footer}>
            <button
              type="button"
              className={[styles.navItem, settingsOpen ? styles.navItemActive : ""].join(" ")}
              data-side-active={settingsOpen ? "page" : undefined}
              data-side-hover=""
              aria-haspopup="dialog"
              title={t("sidenav.settings")}
              onClick={openSettings}
            >
              <GearSix size={20} weight="regular" />
              <span className={styles.itemText}>{t("sidenav.settings")}</span>
            </button>
            <UpdateButton />
          </div>
        </div>
      </nav>
    </div>
  );
}
