import { describe, expect, it } from "vitest";
import type { PideskProject } from "../../shared/ipc";
import type { ProjectFolder } from "../../shared/projectFolders";
import {
  findProjectFolderId,
  moveProjectToFolder,
  orderSidebarProjects,
} from "./projectOrganization";

function fixtures() {
  const projects: PideskProject[] = ["a", "b", "c", "d", "e", "f"].map((id) => ({
    id,
    name: `Project ${id}`,
    dir: `D:\\Work\\${id}`,
  }));
  const folders: ProjectFolder[] = [
    {
      id: "one",
      name: "One",
      icon: "folder",
      color: "default",
      collapsed: true,
      projectIds: ["c", "a"],
    },
    { id: "two", name: "Two", icon: "code", color: "blue", collapsed: false, projectIds: ["e"] },
  ];
  return { projects, folders };
}

const ids = (projects: PideskProject[]) => projects.map((project) => project.id);
const visible = (result: ReturnType<typeof moveProjectToFolder>) =>
  ids(orderSidebarProjects(result.projects, result.projectFolders));

describe("project organization", () => {
  it("orders folders first, including collapsed members, followed by roots in global order", () => {
    const { projects, folders } = fixtures();
    expect(ids(orderSidebarProjects(projects, folders))).toEqual(["c", "a", "e", "b", "d", "f"]);
    expect(findProjectFolderId(folders, "a")).toBe("one");
    expect(findProjectFolderId(folders, "b")).toBeNull();
    expect(findProjectFolderId(folders, "missing")).toBeNull();
  });

  it("ignores stale and repeated memberships in sidebar traversal", () => {
    const { projects, folders } = fixtures();
    folders[1].projectIds.push("missing", "a", "e");
    expect(ids(orderSidebarProjects(projects, folders))).toEqual(["c", "a", "e", "b", "d", "f"]);
  });

  it.each([0, 1, 999])("moves between folders at final index %s", (index) => {
    const { projects, folders } = fixtures();
    const next = moveProjectToFolder(projects, folders, "a", "two", index);
    expect(next.projects).toBe(projects);
    expect(next.projectFolders[0].projectIds).toEqual(["c"]);
    expect(next.projectFolders[1].projectIds).toEqual(index === 0 ? ["a", "e"] : ["e", "a"]);
    expect(visible(next)).toHaveLength(projects.length);
    expect(new Set(visible(next)).size).toBe(projects.length);
  });

  it("appends into a different folder by default", () => {
    const { projects, folders } = fixtures();
    const next = moveProjectToFolder(projects, folders, "b", "one");
    expect(next.projectFolders[0].projectIds).toEqual(["c", "a", "b"]);
    expect(visible(next)).toEqual(["c", "a", "b", "e", "d", "f"]);
  });

  it.each([
    [0, ["a", "b", "d", "f"]],
    [2, ["b", "d", "a", "f"]],
    [999, ["b", "d", "f", "a"]],
    [undefined, ["b", "d", "f", "a"]],
  ] as const)("ungroups at root final index %s", (index, roots) => {
    const { projects, folders } = fixtures();
    const next = moveProjectToFolder(projects, folders, "a", null, index);
    expect(visible(next)).toEqual(["c", "e", ...roots]);
    expect(next.projectFolders[0].projectIds).toEqual(["c"]);
    expect(next.projects[2]).toBe(projects[2]);
    expect(next.projects[4]).toBe(projects[4]);
  });

  it("reorders only root slots while retaining folder order and all objects", () => {
    const { projects, folders } = fixtures();
    const next = moveProjectToFolder(projects, folders, "f", null, 0);
    expect(ids(next.projects)).toEqual(["a", "f", "c", "b", "e", "d"]);
    expect(next.projectFolders).toBe(folders);
    expect(visible(next)).toEqual(["c", "a", "e", "f", "b", "d"]);
    for (const project of next.projects)
      expect(project).toBe(projects.find((p) => p.id === project.id));
  });

  it("reorders within the same folder using the final index after removal", () => {
    const { projects, folders } = fixtures();
    const next = moveProjectToFolder(projects, folders, "c", "one", 1);
    expect(next.projects).toBe(projects);
    expect(next.projectFolders[0].projectIds).toEqual(["a", "c"]);
    expect(
      moveProjectToFolder(projects, folders, "a", "one", 0).projectFolders[0].projectIds,
    ).toEqual(["a", "c"]);
  });

  it("leaves invalid destinations, missing projects and same-scope implicit moves unchanged", () => {
    const { projects, folders } = fixtures();
    for (const [id, target, index] of [
      ["a", "deleted", 0],
      ["missing", "one", 0],
      ["a", "one", undefined],
      ["b", null, undefined],
      ["c", "one", 0],
      ["b", null, 0],
    ] as const) {
      const next = moveProjectToFolder(projects, folders, id, target, index);
      expect(next.projects).toBe(projects);
      expect(next.projectFolders).toBe(folders);
    }
  });

  it("normalizes duplicate memberships on a valid move", () => {
    const { projects, folders } = fixtures();
    folders[1].projectIds.push("a", "e", "stale");
    const next = moveProjectToFolder(projects, folders, "a", "two", 0);
    expect(next.projectFolders.map((folder) => folder.projectIds)).toEqual([["c"], ["a", "e"]]);
  });

  it("never mutates input arrays, project objects, names or paths", () => {
    const { projects, folders } = fixtures();
    const snapshot = JSON.stringify({ projects, folders });
    for (const project of projects) Object.freeze(project);
    for (const folder of folders) {
      Object.freeze(folder.projectIds);
      Object.freeze(folder);
    }
    Object.freeze(projects);
    Object.freeze(folders);
    const next = moveProjectToFolder(projects, folders, "c", null, 0);
    expect(JSON.stringify({ projects, folders })).toBe(snapshot);
    expect(new Set(next.projects)).toEqual(new Set(projects));
  });

  it("removing a folder restores its projects to root in retained global order", () => {
    const { projects, folders } = fixtures();
    const remaining = folders.filter((folder) => folder.id !== "one");
    expect(ids(orderSidebarProjects(projects, remaining))).toEqual(["e", "a", "b", "c", "d", "f"]);
    expect(projects).toHaveLength(6);
  });
});
