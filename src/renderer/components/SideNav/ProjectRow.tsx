import { CaretDown, CaretRight, Folder, FolderOpen, PlusCircle } from "@phosphor-icons/react";
import { memo, useEffect, useRef } from "react";
import type { PideskProject } from "../../../shared/ipc";
import type { ProjectFolder } from "../../../shared/projectFolders";
import { useCollapseAnimation } from "../../hooks/useCollapseAnimation";
import { useT } from "../../hooks/useT";
import { loadGsap, prefersReducedMotion } from "../../utils/animation";
import { NAV_MOTION } from "../../utils/motionTokens";
import type { ProjectSessionGroup } from "../../utils/sessionGroups";
import { HistoryList } from "./HistoryList";
import { ProjectFolderIcon } from "./ProjectFolderIcon";
import { RevealOnRowHover } from "./RevealOnRowHover";
import { deleteItem, moveItem, openFolderItem, RowMenu } from "./RowMenu";
import styles from "./SideNav.module.css";

interface ProjectRowProps {
  project: PideskProject;
  sessions: ProjectSessionGroup["sessions"];
  /** 在项目列表里的下标（行菜单的上移/下移与边界禁用都用它）。 */
  index: number;
  total: number;
  folderId: string | null;
  nameColor?: string;
  folders: readonly ProjectFolder[];
  open: boolean;
  active: boolean;
  /** 正被长按拖动：原行淡出，跟手浮层由列表渲染。 */
  dragging: boolean;
  onToggle: (id: string) => void;
  onNewSession: (id: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, toIndex: number) => void;
  onMoveToFolder: (id: string, folderId: string | null) => void;
  /** 项目组内会话的手动顺序写入（docs/design/109）。 */
  onSessionOrder: (groupKey: string, files: string[]) => void;
  /** 长按拖动松手后的 click 要吞掉（否则会顺带把项目展开/收起）。 */
  consumeDragClick: () => boolean;
  showToast: (message: string) => void;
}

/**
 * 单个项目行：折叠状态由父级持有（分区收起再展开时保留各项目的展开态），
 * 本组件单独 memo——切换某个项目只重渲染这一行，其余项目（含已展开的历史列表）不动。
 */
export const ProjectRow = memo(function ProjectRow({
  project,
  sessions,
  index,
  total,
  folderId,
  nameColor,
  folders,
  open,
  active,
  dragging,
  onToggle,
  onNewSession,
  onRemove,
  onMove,
  onMoveToFolder,
  onSessionOrder,
  consumeDragClick,
  showToast,
}: ProjectRowProps) {
  const t = useT();
  return (
    <li data-project-group="">
      <div
        className={[styles.projectRow, active ? styles.projectRowActive : ""].join(" ")}
        data-side-row=""
        data-side-hover=""
        data-project-row=""
        data-reorder-id={project.id}
        data-reorder-label={project.name}
        data-dragging={dragging ? "" : undefined}
      >
        {/* 整行可点的展开/收起开关：透明按钮拉伸铺满行，
            操作按钮（更多/新建）浮在其上层，点击不会落到开关上。
            长按拖拽也从这个按钮起手（列表 hook 委托在 ul 上判定）。 */}
        <button
          type="button"
          className={styles.projectRowHit}
          data-project-row-hit=""
          aria-expanded={open}
          aria-label={
            open
              ? t("sidenav.projects.collapseSessions", { name: project.name })
              : t("sidenav.projects.expandSessions", { name: project.name })
          }
          title={dragging ? undefined : project.dir}
          onClick={() => {
            if (consumeDragClick()) return;
            onToggle(project.id);
          }}
        />
        <div className={styles.projectMain}>
          <FolderGlyph open={open} active={active} />
          <span className={styles.itemText} style={{ color: nameColor }}>
            {project.name}
          </span>
        </div>
        <div className={styles.projectActions}>
          <RowMenu
            label={t("sidenav.row.moreActionsFor", { name: project.name })}
            items={[
              openFolderItem(project.dir, showToast),
              folders.length > 0
                ? {
                    key: "move-to-folder",
                    label: t("sidenav.folders.moveTo"),
                    icon: <Folder size={16} weight="regular" />,
                    submenu: [
                      {
                        key: "ungrouped",
                        label: t("sidenav.folders.ungrouped"),
                        selected: folderId === null,
                        disabled: folderId === null,
                        onSelect: () => onMoveToFolder(project.id, null),
                      },
                      ...folders.map((folder) => ({
                        key: folder.id,
                        label: folder.name,
                        icon: (
                          <ProjectFolderIcon icon={folder.icon} color={folder.color} size={16} />
                        ),
                        selected: folderId === folder.id,
                        disabled: folderId === folder.id,
                        onSelect: () => onMoveToFolder(project.id, folder.id),
                      })),
                    ],
                  }
                : null,
              total > 1 ? moveItem("up", index === 0, () => onMove(project.id, index - 1)) : null,
              total > 1
                ? moveItem("down", index === total - 1, () => onMove(project.id, index + 1))
                : null,
              deleteItem(t("sidenav.projects.delete"), () => onRemove(project.id)),
            ]}
          />
          <RevealOnRowHover>
            <button
              type="button"
              className={styles.rowButton}
              title={t("sidenav.projects.newSession")}
              aria-label={t("sidenav.projects.newSessionIn", { name: project.name })}
              onClick={() => onNewSession(project.id)}
            >
              <PlusCircle size={16} weight="regular" />
            </button>
          </RevealOnRowHover>
        </div>
        {/* 展开箭头固定在行最右缘：与操作按钮构成右缘信息区，各项目行横向对齐 */}
        <span className={styles.projectCaret} aria-hidden="true">
          {open ? (
            <CaretDown size={16} weight="regular" />
          ) : (
            <CaretRight size={16} weight="regular" />
          )}
        </span>
      </div>
      <ProjectSessions
        open={open}
        sessions={sessions}
        projectId={project.id}
        onSessionOrder={onSessionOrder}
      />
    </li>
  );
});

/**
 * 项目图标：展开态决定 Folder / FolderOpen（收起后必须回到闭合图标，否则与箭头语义打架），
 * 当前项目用 fill 强调——底色已由选中药丸表达，图标不能同时兼任两个含义。
 * 开合时用一次缩放回弹强调"打开/收起"这个动作。
 */
function FolderGlyph({ open, active }: { open: boolean; active: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const firstRun = useRef(true);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    if (prefersReducedMotion()) return;
    let cancelled = false;
    void loadGsap().then((gsap) => {
      if (cancelled || !element.isConnected) return;
      gsap.fromTo(
        element,
        { scale: 0.78, rotate: open ? -12 : 0 },
        { scale: 1, rotate: 0, duration: NAV_MOTION.press, ease: NAV_MOTION.easeBack },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const weight: "fill" | "regular" = active ? "fill" : "regular";
  return (
    <span ref={ref} className={styles.projectGlyph}>
      {open ? <FolderOpen size={20} weight={weight} /> : <Folder size={20} weight={weight} />}
    </span>
  );
}

/** 项目名下的会话子列表：独立一份折叠动画，与项目分区折叠互不干扰。 */
function ProjectSessions({
  open,
  sessions,
  projectId,
  onSessionOrder,
}: {
  open: boolean;
  sessions: ProjectSessionGroup["sessions"];
  projectId: string;
  onSessionOrder: (groupKey: string, files: string[]) => void;
}) {
  const t = useT();
  const collapse = useCollapseAnimation<HTMLDivElement, HTMLUListElement>(open);

  if (!collapse.rendered) return null;

  return (
    <div className={styles.nestedWrap}>
      <HistoryList
        containerRef={collapse.ref}
        innerRef={collapse.innerRef}
        sessions={sessions}
        projectId={projectId}
        emptyText={t("sidenav.projects.noHistory")}
        className={styles.nestedList}
        withTreeGuides
        reorder={{ onReorder: (files) => onSessionOrder(projectId, files) }}
      />
    </div>
  );
}
