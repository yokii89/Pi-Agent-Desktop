/** 图标与颜色是虚拟分组的展示偏好，不对应磁盘目录。 */
export const PROJECT_FOLDER_ICONS = [
  "folder",
  "briefcase",
  "code",
  "star",
  "heart",
  "book",
  "rocket",
  "flask",
  "palette",
  "globe",
  "lightning",
  "stack",
] as const;

export const PROJECT_FOLDER_COLORS = [
  "default",
  "blue",
  "green",
  "amber",
  "purple",
  "cyan",
  "rose",
] as const;

export type ProjectFolderIcon = (typeof PROJECT_FOLDER_ICONS)[number];
export type ProjectFolderColor = (typeof PROJECT_FOLDER_COLORS)[number];

/** 仅组织现有本机项目的平面虚拟分组。 */
export interface ProjectFolder {
  id: string;
  name: string;
  icon: ProjectFolderIcon;
  color: ProjectFolderColor;
  collapsed: boolean;
  projectIds: string[];
}

export const PROJECT_FOLDER_NAME_MAX_LENGTH = 80;

/** 读取和写入共用归一化：保留首个分组与项目归属，不修改项目或输入。 */
export function normalizeProjectFolders(
  value: unknown,
  projects: readonly { id: string }[],
): ProjectFolder[] {
  if (!Array.isArray(value)) return [];
  const existingProjects = new Set(
    projects
      .filter((project) => project && typeof project.id === "string")
      .map((project) => project.id),
  );
  const folderIds = new Set<string>();
  const claimedProjects = new Set<string>();
  const folders: ProjectFolder[] = [];
  for (const raw of value) {
    if (folders.length >= 100) break;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== "string" || !item.id.trim() || folderIds.has(item.id)) continue;
    if (typeof item.name !== "string" || !item.name.trim()) continue;
    folderIds.add(item.id);
    const projectIds: string[] = [];
    if (Array.isArray(item.projectIds)) {
      for (const id of item.projectIds) {
        if (typeof id !== "string" || !existingProjects.has(id) || claimedProjects.has(id)) {
          continue;
        }
        claimedProjects.add(id);
        projectIds.push(id);
      }
    }
    folders.push({
      id: item.id,
      name: item.name.trim().slice(0, PROJECT_FOLDER_NAME_MAX_LENGTH),
      icon: PROJECT_FOLDER_ICONS.find((icon) => icon === item.icon) ?? "folder",
      color: PROJECT_FOLDER_COLORS.find((color) => color === item.color) ?? "default",
      collapsed: item.collapsed === true,
      projectIds,
    });
  }
  return folders;
}
