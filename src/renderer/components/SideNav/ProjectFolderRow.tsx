import { CaretDown, CaretRight, PencilSimple } from "@phosphor-icons/react";
import { memo, type ReactNode } from "react";
import type { ProjectFolder } from "../../../shared/projectFolders";
import { useCollapseAnimation } from "../../hooks/useCollapseAnimation";
import { useT } from "../../hooks/useT";
import { PROJECT_FOLDER_COLOR_VALUES, ProjectFolderIcon } from "./ProjectFolderIcon";
import folderStyles from "./ProjectFolders.module.css";
import { deleteItem, moveItem, RowMenu } from "./RowMenu";
import styles from "./SideNav.module.css";

interface ProjectFolderRowProps {
  folder: ProjectFolder;
  index: number;
  total: number;
  dropTarget: boolean;
  onToggle: (id: string) => void;
  onEdit: (folder: ProjectFolder) => void;
  onDelete: (folder: ProjectFolder) => void;
  onMove: (id: string, toIndex: number) => void;
  children: ReactNode;
}

/** 虚拟文件夹只有展示与折叠职责，不切换项目上下文。 */
export const ProjectFolderRow = memo(function ProjectFolderRow({
  folder,
  index,
  total,
  dropTarget,
  onToggle,
  onEdit,
  onDelete,
  onMove,
  children,
}: ProjectFolderRowProps) {
  const t = useT();
  const open = !folder.collapsed;
  const collapse = useCollapseAnimation<HTMLDivElement, HTMLUListElement>(open);
  return (
    <li data-project-folder={folder.id}>
      <div
        className={[styles.projectRow, folderStyles.folderRow].join(" ")}
        data-side-row=""
        data-side-hover=""
        data-project-folder-row=""
        data-drop-target={dropTarget ? "" : undefined}
      >
        <button
          type="button"
          className={styles.projectRowHit}
          aria-expanded={open}
          aria-label={`${t(open ? "sidenav.folders.collapse" : "sidenav.folders.expand", {
            name: folder.name,
          })}, ${t("sidenav.folders.count", { count: folder.projectIds.length })}`}
          onClick={() => onToggle(folder.id)}
        />
        <div className={styles.projectMain}>
          <ProjectFolderIcon icon={folder.icon} color={folder.color} />
          <span
            className={styles.itemText}
            style={{ color: PROJECT_FOLDER_COLOR_VALUES[folder.color] }}
          >
            {folder.name}
          </span>
        </div>
        <span
          className={folderStyles.count}
          aria-hidden="true"
          title={t("sidenav.folders.count", { count: folder.projectIds.length })}
        >
          {folder.projectIds.length}
        </span>
        <div className={styles.projectActions}>
          <RowMenu
            label={t("sidenav.row.moreActionsFor", { name: folder.name })}
            items={[
              {
                key: "edit-folder",
                label: t("sidenav.folders.edit"),
                icon: <PencilSimple size={16} weight="regular" />,
                onSelect: () => onEdit(folder),
              },
              total > 1 ? moveItem("up", index === 0, () => onMove(folder.id, index - 1)) : null,
              total > 1
                ? moveItem("down", index === total - 1, () => onMove(folder.id, index + 1))
                : null,
              deleteItem(t("sidenav.folders.delete"), () => onDelete(folder)),
            ]}
          />
        </div>
        <span className={styles.projectCaret} aria-hidden="true">
          {open ? (
            <CaretDown size={16} weight="regular" />
          ) : (
            <CaretRight size={16} weight="regular" />
          )}
        </span>
      </div>
      {collapse.rendered && (
        <div ref={collapse.ref} className={styles.collapseRoot} data-side-nav-clip="">
          <ul
            ref={collapse.innerRef}
            className={folderStyles.children}
            data-project-scope={folder.id}
          >
            {children}
          </ul>
        </div>
      )}
    </li>
  );
});
