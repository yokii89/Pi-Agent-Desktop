import type { ProjectFolder } from "../../shared/projectFolders";
import { dropTargetIndex, insertionIndexAt, type ListDropTarget } from "./listReorder";

interface ProjectDropRow {
  id: string;
  top: number;
  titleHeight: number;
  bottom: number;
}

interface ProjectDropScope {
  id: string;
  top: number;
  bottom: number;
  headerBottom?: number;
  projectIds: readonly string[];
  rows: ProjectDropRow[];
}

export interface ProjectDropLayout {
  top: number;
  bottom: number;
  folders: ProjectDropScope[];
  root: ProjectDropScope;
}

/** 文件夹标题接收归类，项目行之间接收排序；两种落点共用最终下标语义。 */
export function resolveProjectDropTarget(
  layout: ProjectDropLayout,
  projectId: string,
  y: number,
): ListDropTarget | null {
  if (y < layout.top || y >= layout.bottom) return null;
  const scope = [...layout.folders, layout.root].find(
    (candidate) => y >= candidate.top && y < candidate.bottom,
  );
  if (!scope) return null;
  if (scope.headerBottom !== undefined && y < scope.headerBottom) {
    return {
      scope: scope.id,
      index: scope.projectIds.filter((id) => id !== projectId).length,
      lineY: null,
      highlightId: scope.id,
    };
  }
  if (scope.rows.length === 0) {
    return { scope: scope.id, index: 0, lineY: null, highlightId: scope.id };
  }
  const insert = insertionIndexAt(
    scope.rows.map((row) => ({ top: row.top, height: row.titleHeight })),
    y,
  );
  const from = scope.rows.findIndex((row) => row.id === projectId);
  const index = from < 0 ? insert : dropTargetIndex(insert, from);
  const boundary =
    insert >= scope.rows.length ? scope.rows[scope.rows.length - 1].bottom : scope.rows[insert].top;
  return {
    scope: scope.id,
    index,
    lineY: from === index ? null : Math.max(0, boundary - layout.top - 1),
  };
}

/** 只量当前可见的项目范围；折叠内容和侧栏固定底栏不参与接收。 */
export function measureProjectDropTarget({
  id,
  container,
  clientX,
  clientY,
  folders,
}: {
  id: string;
  container: HTMLElement;
  clientX: number;
  clientY: number;
  folders: readonly ProjectFolder[];
}): ListDropTarget | null {
  const bounds = container.getBoundingClientRect();
  if (clientX < bounds.left || clientX >= bounds.right) return null;
  const readRows = (scope: HTMLElement | null): ProjectDropRow[] =>
    scope
      ? [...scope.querySelectorAll<HTMLElement>("[data-project-row]")]
          .filter((row) => row.closest("[data-project-scope]") === scope)
          .map((row) => {
            const title = row.getBoundingClientRect();
            const group = row.closest("[data-project-group]")?.getBoundingClientRect() ?? title;
            return {
              id: row.dataset.reorderId ?? "",
              top: title.top,
              titleHeight: title.height,
              bottom: group.bottom,
            };
          })
      : [];
  const folderBands: ProjectDropScope[] = [];
  for (const item of container.querySelectorAll<HTMLElement>("[data-project-folder]")) {
    const folder = folders.find((candidate) => candidate.id === item.dataset.projectFolder);
    const header = item.querySelector<HTMLElement>("[data-project-folder-row]");
    if (!folder || !header) continue;
    const rect = item.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    folderBands.push({
      id: folder.id,
      top: rect.top,
      bottom: folder.collapsed ? headerRect.bottom : rect.bottom,
      headerBottom: headerRect.bottom,
      projectIds: folder.projectIds,
      rows: folder.collapsed ? [] : readRows(item.querySelector("[data-project-scope]")),
    });
  }
  const rootSection = container.querySelector<HTMLElement>("[data-project-root-section]");
  const rootScope = container.matches("[data-project-root-scope]")
    ? container
    : container.querySelector<HTMLElement>("[data-project-root-scope]");
  const rootBounds = rootSection?.getBoundingClientRect() ?? bounds;
  const rootRows = readRows(rootScope);
  const rootHeader = rootSection?.querySelector("[data-project-root-drop]");
  return resolveProjectDropTarget(
    {
      top: bounds.top,
      bottom: bounds.bottom,
      folders: folderBands,
      root: {
        id: "",
        top: rootBounds.top,
        bottom: rootBounds.bottom,
        headerBottom: rootHeader?.getBoundingClientRect().bottom,
        projectIds: rootRows.map((row) => row.id),
        rows: rootRows,
      },
    },
    id,
    clientY,
  );
}
