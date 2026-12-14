import { Folder, FolderPlus, Plus } from "@phosphor-icons/react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ProjectFolder } from "../../../shared/projectFolders";
import { useCollapseAnimation } from "../../hooks/useCollapseAnimation";
import { useT } from "../../hooks/useT";
import { useProjectStore } from "../../stores/projectStore";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import { measureProjectDropTarget } from "../../utils/projectDropTargets";
import type { ProjectSessionGroup } from "../../utils/sessionGroups";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { ProjectFolderDialog } from "./ProjectFolderDialog";
import { PROJECT_FOLDER_COLOR_VALUES } from "./ProjectFolderIcon";
import { ProjectFolderRow } from "./ProjectFolderRow";
import folderStyles from "./ProjectFolders.module.css";
import { ProjectRow } from "./ProjectRow";
import { noteNewPendingSessions } from "./revealPending";
import { SectionHeader } from "./SectionHeader";
import styles from "./SideNav.module.css";
import { useLongPressReorder } from "./useLongPressReorder";

interface ProjectListProps {
  groups: ProjectSessionGroup[];
}

/** 项目与会话保留真实归属，一级虚拟文件夹只负责侧栏整理。 */
export const ProjectList = memo(function ProjectList({ groups }: ProjectListProps) {
  const t = useT();
  const {
    currentProject,
    projectFolders,
    selectProject,
    addProjectByPicker,
    removeProject,
    moveProject,
    moveProjectToFolder,
    createProjectFolder,
    updateProjectFolder,
    removeProjectFolder,
    moveProjectFolder,
    setProjectFolderCollapsed,
    revealProjectFolders,
  } = useProjectStore();
  const { newSession, setSessionOrder } = useSessionMeta();
  const { showToast } = useUiStore();
  const [expanded, setExpanded] = useState(true);
  const collapse = useCollapseAnimation<HTMLDivElement, HTMLUListElement>(expanded);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  const [editingFolder, setEditingFolder] = useState<ProjectFolder | "new" | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<ProjectFolder | null>(null);
  const seenPendingRef = useRef(new Set<string>());
  const groupsById = useMemo(
    () => new Map(groups.map((group) => [group.project.id, group])),
    [groups],
  );
  const folderByProject = useMemo(() => {
    const byId = new Map<string, ProjectFolder>();
    for (const folder of projectFolders) {
      for (const id of folder.projectIds) byId.set(id, folder);
    }
    return byId;
  }, [projectFolders]);
  const ungrouped = useMemo(
    () => groups.filter((group) => !folderByProject.has(group.project.id)),
    [groups, folderByProject],
  );

  const projectNameColor = (id: string) => {
    const color = folderByProject.get(id)?.color;
    return color && color !== "default" ? PROJECT_FOLDER_COLOR_VALUES[color] : undefined;
  };

  const { drag, handlers, consumeDragClick } = useLongPressReorder({
    containerRef: collapse.innerRef,
    enabled: groups.length > 1 || (groups.length > 0 && projectFolders.length > 0),
    itemSelector: "[data-project-row]",
    handleSelector: "[data-project-row-hit]",
    measureDropTarget: (context) =>
      measureProjectDropTarget({ ...context, folders: projectFolders }),
    onDrop: (id, target) => {
      moveProjectToFolder(id, target.scope || null, target.index);
      revealProjectFolders([id]);
    },
  });

  useEffect(() => {
    const revealed: string[] = [];
    for (const group of groups) {
      if (noteNewPendingSessions(group.sessions, seenPendingRef.current))
        revealed.push(group.project.id);
    }
    if (revealed.length === 0) return;
    setExpanded(true);
    revealProjectFolders(revealed);
    setExpandedIds((prev) => new Set([...prev, ...revealed]));
  }, [groups, revealProjectFolders]);

  const openProject = useCallback(
    (id: string): void => {
      selectProject(id);
      setExpandedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [selectProject],
  );

  const newSessionIn = useCallback(
    (id: string): void => {
      selectProject(id);
      newSession();
    },
    [newSession, selectProject],
  );

  const moveToFolder = useCallback(
    (id: string, folderId: string | null): void => {
      moveProjectToFolder(id, folderId);
      revealProjectFolders([id]);
    },
    [moveProjectToFolder, revealProjectFolders],
  );

  const toggleFolder = useCallback(
    (id: string): void => {
      const folder = projectFolders.find((item) => item.id === id);
      if (folder) setProjectFolderCollapsed(id, !folder.collapsed);
    },
    [projectFolders, setProjectFolderCollapsed],
  );

  const editFolder = useCallback((folder: ProjectFolder) => setEditingFolder(folder), []);
  const deleteFolder = useCallback((folder: ProjectFolder) => setDeletingFolder(folder), []);

  const renderProjects = (items: ProjectSessionGroup[]) =>
    items.map(({ project, sessions }, index) => (
      <ProjectRow
        key={project.id}
        project={project}
        sessions={sessions}
        index={index}
        total={items.length}
        folderId={folderByProject.get(project.id)?.id ?? null}
        nameColor={projectNameColor(project.id)}
        folders={projectFolders}
        open={expandedIds.has(project.id)}
        active={currentProject?.id === project.id}
        dragging={drag?.id === project.id}
        onToggle={openProject}
        onNewSession={newSessionIn}
        onRemove={removeProject}
        onMove={moveProject}
        onMoveToFolder={moveToFolder}
        onSessionOrder={setSessionOrder}
        consumeDragClick={consumeDragClick}
        showToast={showToast}
      />
    ));

  return (
    <section>
      <SectionHeader
        label={t("sidenav.projects")}
        expanded={expanded}
        onToggle={() => setExpanded((value) => !value)}
        action={
          <div className={folderStyles.headerActions}>
            <button
              type="button"
              className={styles.rowButton}
              title={t("sidenav.folders.create")}
              aria-label={t("sidenav.folders.create")}
              aria-haspopup="dialog"
              onClick={() => setEditingFolder("new")}
            >
              <FolderPlus size={16} weight="regular" />
            </button>
            <button
              type="button"
              className={styles.rowButton}
              title={t("sidenav.projects.add")}
              aria-label={t("sidenav.projects.add")}
              onClick={() => {
                setExpanded(true);
                void addProjectByPicker();
              }}
            >
              <Plus size={16} weight="regular" />
            </button>
          </div>
        }
      />
      {collapse.rendered && (
        <div ref={collapse.ref} className={styles.collapseRoot} data-side-nav-clip="">
          <ul
            ref={collapse.innerRef}
            className={[styles.list, styles.reorderList].join(" ")}
            data-reordering={drag ? "" : undefined}
            data-project-scope={projectFolders.length === 0 ? "" : undefined}
            data-project-root-scope={projectFolders.length === 0 ? "" : undefined}
            {...handlers}
          >
            {projectFolders.map((folder, index) => (
              <ProjectFolderRow
                key={folder.id}
                folder={folder}
                index={index}
                total={projectFolders.length}
                dropTarget={drag?.target?.highlightId === folder.id}
                onToggle={toggleFolder}
                onEdit={editFolder}
                onDelete={deleteFolder}
                onMove={moveProjectFolder}
              >
                {renderProjects(
                  folder.projectIds.flatMap((id) => {
                    const group = groupsById.get(id);
                    return group ? [group] : [];
                  }),
                )}
                {folder.projectIds.length === 0 && (
                  <li className={folderStyles.empty}>{t("sidenav.folders.empty")}</li>
                )}
              </ProjectFolderRow>
            ))}
            {projectFolders.length > 0 ? (
              <li className={folderStyles.rootSection} data-project-root-section="">
                <div
                  className={folderStyles.rootHeader}
                  data-project-root-drop=""
                  data-drop-target={drag?.target?.highlightId === "" ? "" : undefined}
                >
                  {t("sidenav.folders.ungrouped")}
                </div>
                <ul className={styles.list} data-project-scope="" data-project-root-scope="">
                  {renderProjects(ungrouped)}
                  {ungrouped.length === 0 && (
                    <li className={folderStyles.empty}>{t("sidenav.folders.ungroupedEmpty")}</li>
                  )}
                </ul>
              </li>
            ) : (
              renderProjects(ungrouped)
            )}
            {groups.length === 0 && projectFolders.length === 0 && (
              <li className={folderStyles.empty}>{t("sidenav.projects.empty")}</li>
            )}
            {drag?.lineY != null && (
              <li
                className={styles.dropLine}
                data-project-drop-line=""
                style={{ top: drag.lineY }}
                aria-hidden="true"
              />
            )}
          </ul>
        </div>
      )}
      {editingFolder !== null && (
        <ProjectFolderDialog
          key={editingFolder === "new" ? "new" : editingFolder.id}
          folder={editingFolder === "new" ? undefined : editingFolder}
          onClose={() => setEditingFolder(null)}
          onSave={(draft) => {
            if (editingFolder === "new") {
              if (!createProjectFolder(draft)) {
                showToast(t("sidenav.folders.limit"));
                return;
              }
            } else updateProjectFolder(editingFolder.id, draft);
            setExpanded(true);
            setEditingFolder(null);
          }}
        />
      )}
      <ConfirmDialog
        open={deletingFolder !== null}
        title={t("sidenav.folders.deleteTitle")}
        message={t("sidenav.folders.deleteMessage", { name: deletingFolder?.name ?? "" })}
        confirmLabel={t("sidenav.folders.delete")}
        onCancel={() => setDeletingFolder(null)}
        onConfirm={() => {
          if (deletingFolder) removeProjectFolder(deletingFolder.id);
          setDeletingFolder(null);
        }}
      />
      {drag &&
        createPortal(
          <div
            className={styles.dragGhost}
            data-project-ghost=""
            style={{
              left: drag.rect.left,
              top: drag.rect.top,
              width: drag.rect.width,
              transform: `translateY(${drag.dy}px)`,
            }}
            aria-hidden="true"
          >
            <Folder size={20} weight="regular" />
            <span
              className={[styles.itemText, styles.dragGhostLabel].join(" ")}
              style={{ color: projectNameColor(drag.id) }}
            >
              {drag.label}
            </span>
          </div>,
          document.body,
        )}
    </section>
  );
});
