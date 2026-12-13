import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, SETTABLE_KEYS } from "../main/settings/schema";
import {
  normalizeProjectFolders,
  PROJECT_FOLDER_COLORS,
  PROJECT_FOLDER_ICONS,
  PROJECT_FOLDER_NAME_MAX_LENGTH,
  type ProjectFolder,
} from "./projectFolders";

const projects = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];

function folder(id: string, projectIds: string[] = []): ProjectFolder {
  return { id, name: "Work", icon: "briefcase", color: "blue", collapsed: true, projectIds };
}

describe("projectFolders", () => {
  it("roundtrips the settings schema and all supported presentation values", () => {
    expect(DEFAULT_SETTINGS.projectFolders).toEqual([]);
    expect(SETTABLE_KEYS).toContain("projectFolders");
    const folders = PROJECT_FOLDER_ICONS.map((icon, index) => ({
      ...folder(`f${index}`),
      icon,
      color: PROJECT_FOLDER_COLORS[index % PROJECT_FOLDER_COLORS.length],
    }));
    const loaded = JSON.parse(
      JSON.stringify({ ...DEFAULT_SETTINGS, projects, projectFolders: folders }),
    );
    expect(normalizeProjectFolders(loaded.projectFolders, loaded.projects)).toEqual(folders);
  });

  it("keeps the first folder ID and the first membership within and across folders", () => {
    expect(
      normalizeProjectFolders(
        [folder("a", ["p2", "p1", "p2"]), folder("a", ["p3"]), folder("b", ["p1", "p3"])],
        projects,
      ),
    ).toEqual([folder("a", ["p2", "p1"]), folder("b", ["p3"])]);
  });

  it("removes unknown and deleted projects while retaining empty folders", () => {
    const initial = normalizeProjectFolders(
      [folder("a", ["p1", "missing"]), folder("b", ["p2"])],
      projects,
    );
    expect(initial).toEqual([folder("a", ["p1"]), folder("b", ["p2"])]);
    expect(normalizeProjectFolders(initial, [{ id: "p2" }])).toEqual([
      folder("a"),
      folder("b", ["p2"]),
    ]);
  });

  it.each([undefined, null, false, 1, "folders", {}])(
    "falls back for corrupt top-level data: %s",
    (value) => {
      expect(normalizeProjectFolders(value, projects)).toEqual([]);
    },
  );

  it("skips invalid records without claiming projects and strips nesting and unknown fields", () => {
    const input = [
      null,
      false,
      [],
      {},
      { ...folder("bad", ["p1"]), name: "  " },
      { ...folder("  ", ["p2"]) },
      {
        ...folder("a"),
        icon: "unknown",
        color: null,
        collapsed: "true",
        projectIds: [null, 2, "p1"],
        children: [folder("nested", ["p2"])],
        extra: true,
      },
      { ...folder("b"), projectIds: {} },
      folder("c", ["p2"]),
    ];
    expect(normalizeProjectFolders(input, projects)).toEqual([
      { ...folder("a", ["p1"]), icon: "folder", color: "default", collapsed: false },
      folder("b"),
      folder("c", ["p2"]),
    ]);
  });

  it("trims and caps names and retains empty folders", () => {
    expect(
      normalizeProjectFolders(
        [
          { ...folder("a"), name: `  ${"x".repeat(100)}  ` },
          { id: "b", name: " Empty " },
        ],
        projects,
      ),
    ).toEqual([
      { ...folder("a"), name: "x".repeat(PROJECT_FOLDER_NAME_MAX_LENGTH) },
      {
        id: "b",
        name: "Empty",
        icon: "folder",
        color: "default",
        collapsed: false,
        projectIds: [],
      },
    ]);
  });

  it("caps valid folders at 100 without letting rejected folders claim membership", () => {
    const input = [
      null,
      ...Array.from({ length: 101 }, (_, i) => folder(`f${i}`, i === 100 ? ["p1"] : [])),
    ];
    const normalized = normalizeProjectFolders(input, projects);
    expect(normalized).toHaveLength(100);
    expect(normalized.at(-1)?.id).toBe("f99");
    expect(normalized.flatMap((item) => item.projectIds)).toEqual([]);
  });

  it("preserves opaque IDs and never mutates or shares folder data with inputs", () => {
    const opaqueProjects = Object.freeze(
      [{ id: " C:\\A/../Project " }, { id: "c:/project" }].map((project) => Object.freeze(project)),
    );
    const source = Object.freeze({
      ...folder(" f "),
      projectIds: Object.freeze([" C:\\A/../Project ", "c:/project"]),
    });
    const input = Object.freeze([source]);
    const normalized = normalizeProjectFolders(input, opaqueProjects);
    expect(normalized[0].id).toBe(" f ");
    expect(normalized[0].projectIds).toEqual(source.projectIds);
    expect(normalized[0]).not.toBe(source);
    expect(normalized[0].projectIds).not.toBe(source.projectIds);
  });
});
