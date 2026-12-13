import type { PideskProject } from "../../shared/ipc";
import { normalizeProjectFolders, type ProjectFolder } from "../../shared/projectFolders";

/** Find the first owning folder; null represents the ungrouped scope. */
export function findProjectFolderId(
  folders: readonly ProjectFolder[],
  projectId: string,
): string | null {
  return folders.find((folder) => folder.projectIds.includes(projectId))?.id ?? null;
}

/** Derive sidebar traversal order without changing project objects or hiding collapsed members. */
export function orderSidebarProjects(
  projects: readonly PideskProject[],
  folders: readonly ProjectFolder[],
): PideskProject[] {
  const remaining = new Map(projects.map((project) => [project.id, project]));
  const ordered: PideskProject[] = [];
  for (const folder of folders) {
    for (const id of folder.projectIds) {
      const project = remaining.get(id);
      if (!project) continue;
      ordered.push(project);
      remaining.delete(id);
    }
  }
  ordered.push(...remaining.values());
  return ordered;
}

function insertionIndex(index: number | undefined, length: number): number {
  return index === undefined || Number.isNaN(index)
    ? length
    : Math.min(Math.max(Math.trunc(index), 0), length);
}

/** Move to a final index within a folder or root, preserving all project identities and paths. */
export function moveProjectToFolder(
  projects: PideskProject[],
  folders: ProjectFolder[],
  projectId: string,
  folderId: string | null,
  toIndex?: number,
): { projects: PideskProject[]; projectFolders: ProjectFolder[] } {
  const unchanged = { projects, projectFolders: folders };
  const moved = projects.find((project) => project.id === projectId);
  if (!moved || (folderId !== null && !folders.some((folder) => folder.id === folderId))) {
    return unchanged;
  }
  if (findProjectFolderId(folders, projectId) === folderId && toIndex === undefined) {
    return unchanged;
  }
  const nextFolders = normalizeProjectFolders(folders, projects).map((folder) => {
    const projectIds = folder.projectIds.filter((id) => id !== projectId);
    if (folder.id === folderId) {
      projectIds.splice(insertionIndex(toIndex, projectIds.length), 0, projectId);
    }
    return { ...folder, projectIds };
  });
  let nextProjects = projects;
  if (folderId === null) {
    const grouped = new Set(nextFolders.flatMap((folder) => folder.projectIds));
    const roots = projects.filter(
      (project) => !grouped.has(project.id) && project.id !== projectId,
    );
    roots.splice(insertionIndex(toIndex, roots.length), 0, moved);
    let rootIndex = 0;
    // Only root slots change, so grouped projects keep their global positions.
    const reordered = projects.map((project) =>
      grouped.has(project.id) ? project : roots[rootIndex++],
    );
    if (reordered.some((project, index) => project !== projects[index])) nextProjects = reordered;
  }
  return {
    projects: nextProjects,
    projectFolders: JSON.stringify(nextFolders) === JSON.stringify(folders) ? folders : nextFolders,
  };
}
