import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PideskProject } from "../../shared/ipc";
import { normalizeProjectFolders, type ProjectFolder } from "../../shared/projectFolders";
import { projectService } from "../services/projectService";
import { settingsService } from "../services/settingsService";
import {
  findProjectFolderId,
  orderSidebarProjects,
  moveProjectToFolder as organizeProject,
} from "../utils/projectOrganization";

type ProjectFolderDraft = Pick<ProjectFolder, "name" | "icon" | "color">;

interface ProjectStoreValue {
  projects: PideskProject[];
  projectFolders: ProjectFolder[];
  sidebarProjects: PideskProject[];
  createProjectFolder: (draft: ProjectFolderDraft) => string | null;
  updateProjectFolder: (id: string, draft: ProjectFolderDraft) => void;
  removeProjectFolder: (id: string) => void;
  setProjectFolderCollapsed: (id: string, collapsed: boolean) => void;
  revealProjectFolders: (projectIds: readonly string[]) => void;
  moveProjectFolder: (id: string, toIndex: number) => void;
  moveProjectToFolder: (projectId: string, folderId: string | null, toIndex?: number) => void;
  currentProject: PideskProject | null;
  /** 设置是否已加载（启动瞬间避免误判为"无项目"）。 */
  ready: boolean;
  selectProject: (id: string | null) => void;
  /** Read current selection synchronously when guarding asynchronous navigation. */
  readSelectedProjectId: () => string | null;
  removeProject: (id: string) => void;
  /** 把项目挪到所属分组或未分组列表的新下标；越界夹取，写出设置。 */
  moveProject: (id: string, toIndex: number) => void;
  /** 通过系统文件夹选择器添加项目；取消/失败返回 null。添加后自动选中。 */
  addProjectByPicker: () => Promise<PideskProject | null>;
}

const ProjectStoreContext = createContext<ProjectStoreValue | null>(null);

function basename(dir: string): string {
  const parts = dir.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? dir;
}

/** 项目状态：项目 = 本地目录，列表持久化到 PiDesk 设置（docs/design/03 §2）。 */
export function ProjectProvider({ children }: { children: ReactNode }) {
  const [projects, setProjects] = useState<PideskProject[]>([]);
  const [projectFolders, setProjectFolders] = useState<ProjectFolder[]>([]);
  const foldersRef = useRef<ProjectFolder[]>([]);
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const selectedProjectRef = useRef(currentProjectId);
  const readSelectedProjectId = useCallback(() => selectedProjectRef.current, []);
  const [ready, setReady] = useState(false);
  // 异步回调里需要最新列表做去重，setState updater 不保证同步执行
  const projectsRef = useRef<PideskProject[]>([]);

  const persistOrganization = useCallback(
    (nextProjects: PideskProject[], nextFolders: ProjectFolder[]) => {
      const projectsChanged = nextProjects !== projectsRef.current;
      const foldersChanged = nextFolders !== foldersRef.current;
      if (!projectsChanged && !foldersChanged) return;
      projectsRef.current = nextProjects;
      foldersRef.current = nextFolders;
      if (projectsChanged) setProjects(nextProjects);
      if (foldersChanged) setProjectFolders(nextFolders);
      settingsService.set({
        ...(projectsChanged ? { projects: nextProjects } : {}),
        ...(foldersChanged ? { projectFolders: nextFolders } : {}),
      });
    },
    [],
  );

  const persistFolders = useCallback(
    (next: ProjectFolder[]) => {
      if (JSON.stringify(next) === JSON.stringify(foldersRef.current)) return;
      persistOrganization(projectsRef.current, next);
    },
    [persistOrganization],
  );

  // 启动时从设置恢复项目列表与上次选中的项目
  useEffect(() => {
    let cancelled = false;
    settingsService.get().then((settings) => {
      if (cancelled) return;
      if (settings) {
        projectsRef.current = settings.projects;
        const folders = normalizeProjectFolders(settings.projectFolders, settings.projects);
        foldersRef.current = folders;
        selectedProjectRef.current = settings.lastProjectId ?? null;
        setProjects(settings.projects);
        setProjectFolders(folders);
        setCurrentProjectId(selectedProjectRef.current);
      }
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectProject = useCallback((id: string | null) => {
    selectedProjectRef.current = id;
    setCurrentProjectId(id);
    settingsService.set({ lastProjectId: id });
  }, []);

  const removeProject = useCallback((id: string) => {
    const next = projectsRef.current.filter((p) => p.id !== id);
    if (next.length === projectsRef.current.length) return;
    const folders = normalizeProjectFolders(foldersRef.current, next);
    // Persist deletion and membership cleanup together, including empty folder lists.
    projectsRef.current = next;
    foldersRef.current = folders;
    setProjects(next);
    setProjectFolders(folders);
    settingsService.set({ projects: next, projectFolders: folders });
    if (selectedProjectRef.current === id) {
      selectedProjectRef.current = null;
      setCurrentProjectId(null);
      settingsService.set({ lastProjectId: null });
    }
  }, []);

  const moveProjectToFolder = useCallback(
    (projectId: string, folderId: string | null, toIndex?: number) => {
      const next = organizeProject(
        projectsRef.current,
        foldersRef.current,
        projectId,
        folderId,
        toIndex,
      );
      persistOrganization(next.projects, next.projectFolders);
    },
    [persistOrganization],
  );

  const moveProject = useCallback(
    (id: string, toIndex: number) => {
      moveProjectToFolder(id, findProjectFolderId(foldersRef.current, id), toIndex);
    },
    [moveProjectToFolder],
  );

  const createProjectFolder = useCallback(
    (draft: ProjectFolderDraft): string | null => {
      if (foldersRef.current.length >= 100) return null;
      const id = `folder-${crypto.randomUUID()}`;
      const [folder] = normalizeProjectFolders(
        [{ ...draft, id, collapsed: false, projectIds: [] }],
        projectsRef.current,
      );
      if (!folder) return null;
      persistFolders([...foldersRef.current, folder]);
      return id;
    },
    [persistFolders],
  );

  const updateProjectFolder = useCallback(
    (id: string, draft: ProjectFolderDraft) => {
      const current = foldersRef.current.find((folder) => folder.id === id);
      if (!current) return;
      const [updated] = normalizeProjectFolders([{ ...current, ...draft }], projectsRef.current);
      if (!updated) return;
      persistFolders(foldersRef.current.map((folder) => (folder.id === id ? updated : folder)));
    },
    [persistFolders],
  );

  const removeProjectFolder = useCallback(
    (id: string) => persistFolders(foldersRef.current.filter((folder) => folder.id !== id)),
    [persistFolders],
  );

  const setProjectFolderCollapsed = useCallback(
    (id: string, collapsed: boolean) => {
      persistFolders(
        foldersRef.current.map((folder) => (folder.id === id ? { ...folder, collapsed } : folder)),
      );
    },
    [persistFolders],
  );

  const revealProjectFolders = useCallback(
    (projectIds: readonly string[]) => {
      const ids = new Set(projectIds);
      persistFolders(
        foldersRef.current.map((folder) =>
          folder.collapsed && folder.projectIds.some((id) => ids.has(id))
            ? { ...folder, collapsed: false }
            : folder,
        ),
      );
    },
    [persistFolders],
  );

  const moveProjectFolder = useCallback(
    (id: string, toIndex: number) => {
      const current = foldersRef.current;
      const from = current.findIndex((folder) => folder.id === id);
      if (from < 0 || Number.isNaN(toIndex)) return;
      const to = Math.min(Math.max(Math.trunc(toIndex), 0), current.length - 1);
      if (from === to) return;
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      persistFolders(next);
    },
    [persistFolders],
  );

  const addProjectByPicker = useCallback(async (): Promise<PideskProject | null> => {
    const settings = await settingsService.get();
    const dir = await projectService.pickDirectory(settings?.defaultProjectDir ?? null);
    if (!dir) return null;
    const normalized = dir.replace(/[\\/]+$/, "");
    const existing = projectsRef.current.find(
      (p) => p.dir.toLowerCase() === normalized.toLowerCase(),
    );
    if (existing) {
      selectProject(existing.id);
      return existing;
    }
    const added: PideskProject = {
      id: `proj-${crypto.randomUUID()}`,
      name: basename(normalized),
      dir: normalized,
    };
    const next = [...projectsRef.current, added];
    projectsRef.current = next;
    setProjects(next);
    settingsService.set({ projects: next });
    selectProject(added.id);
    return added;
  }, [selectProject]);

  const sidebarProjects = useMemo(
    () => orderSidebarProjects(projects, projectFolders),
    [projects, projectFolders],
  );

  const value = useMemo<ProjectStoreValue>(
    () => ({
      projects,
      projectFolders,
      sidebarProjects,
      createProjectFolder,
      updateProjectFolder,
      removeProjectFolder,
      setProjectFolderCollapsed,
      revealProjectFolders,
      moveProjectFolder,
      moveProjectToFolder,
      currentProject: projects.find((p) => p.id === currentProjectId) ?? null,
      ready,
      selectProject,
      readSelectedProjectId,
      removeProject,
      moveProject,
      addProjectByPicker,
    }),
    [
      projects,
      projectFolders,
      sidebarProjects,
      createProjectFolder,
      updateProjectFolder,
      removeProjectFolder,
      setProjectFolderCollapsed,
      revealProjectFolders,
      moveProjectFolder,
      moveProjectToFolder,
      currentProjectId,
      ready,
      selectProject,
      readSelectedProjectId,
      removeProject,
      moveProject,
      addProjectByPicker,
    ],
  );

  return <ProjectStoreContext.Provider value={value}>{children}</ProjectStoreContext.Provider>;
}

export function useProjectStore(): ProjectStoreValue {
  const ctx = useContext(ProjectStoreContext);
  if (!ctx) throw new Error("useProjectStore 必须在 ProjectProvider 内使用");
  return ctx;
}
