import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcResult, PideskSettings } from "../shared/ipc";
import { SETTINGS_IPC } from "../shared/ipc";
import type { ProjectFolder } from "../shared/projectFolders";

const fixtures = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (event: unknown, patch?: unknown) => unknown>(),
  revoke: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getPath: () => fixtures.dir, getLocale: () => "en-US" },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, patch?: unknown) => unknown) => {
      fixtures.handlers.set(channel, handler);
    },
  },
}));
vi.mock("./settings/remoteStore", () => ({ revokeRemoteForProjectChanges: fixtures.revoke }));
vi.mock("./session/speculativePrefetch", () => ({ onPrefetchSettingChanged: vi.fn() }));
vi.mock("./window/appIconApply", () => ({ applyAppIcon: vi.fn() }));
vi.mock("./window/tray", () => ({ applyTrayEnabled: vi.fn() }));

const projects = [
  { id: "one", name: "One", dir: "D:/work/one" },
  { id: "two", name: "Two", dir: "E:/other/two" },
];
const folder: ProjectFolder = {
  id: "folder-work",
  name: "Work",
  icon: "rocket",
  color: "cyan",
  collapsed: true,
  projectIds: ["one"],
};

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  fixtures.handlers.clear();
  fixtures.dir = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-project-folders-"));
  fs.writeFileSync(
    path.join(fixtures.dir, "settings.json"),
    JSON.stringify({ projects, projectFolders: [folder], lastProjectId: "one" }),
  );
});

afterEach(() => {
  fs.rmSync(fixtures.dir, { recursive: true, force: true });
});

async function patchSettings(patch: unknown): Promise<PideskSettings> {
  const { registerSettingsIpc } = await import("./settings/settingsIpc");
  registerSettingsIpc();
  const handler = fixtures.handlers.get(SETTINGS_IPC.set);
  if (!handler) throw new Error("Missing settings handler");
  const result = handler({}, patch) as IpcResult<PideskSettings>;
  expect(result.ok).toBe(true);
  if (!result.data) throw new Error(result.error ?? "Missing settings result");
  return result.data;
}

describe("virtual project folders through settings IPC and disk", () => {
  it("signals catalog edits only after the new settings are visible", async () => {
    const { subscribeProjectCatalog } = await import("./settings/projectCatalogEvents");
    const { getSettings } = await import("./settings/settings");
    const changes = vi.fn(() => getSettings().projectFolders);
    const unsubscribe = subscribeProjectCatalog(changes);
    await patchSettings({ theme: "dark" });
    expect(changes).not.toHaveBeenCalled();
    await patchSettings({ projectFolders: [{ ...folder, collapsed: false }] });
    expect(changes).toHaveReturnedWith([{ ...folder, collapsed: false }]);
    await patchSettings({ projects: [projects[1]] });
    expect(changes).toHaveLastReturnedWith([{ ...folder, collapsed: false, projectIds: [] }]);
    unsubscribe();
    await patchSettings({ projectFolders: [] });
    expect(changes).toHaveBeenCalledTimes(2);
  });

  it("restores presentation, order and collapse state after a fresh settings load", async () => {
    const next = { ...folder, projectIds: ["two", "one"] };
    const saved = await patchSettings({ projectFolders: [next] });
    expect(saved.projectFolders).toEqual([next]);
    expect(saved.projects).toEqual(projects);
    expect(fixtures.revoke).not.toHaveBeenCalled();
    vi.resetModules();
    const { getSettings } = await import("./settings/settings");
    expect(getSettings().projectFolders).toEqual([next]);
    expect(getSettings().lastProjectId).toBe("one");
  });

  it("validates membership against projects from the same patch", async () => {
    const added = { id: "new", name: "New", dir: "F:/new" };
    const saved = await patchSettings({
      projectFolders: [{ ...folder, projectIds: ["one", "new"] }],
      projects: [added],
    });
    expect(saved.projectFolders?.[0].projectIds).toEqual(["new"]);
    expect(saved.projects).toEqual([added]);
  });

  it("keeps existing folders when the entire IPC field is malformed", async () => {
    const saved = await patchSettings({ projectFolders: { children: [] } });
    expect(saved.projectFolders).toEqual([folder]);
    expect(saved.projects).toEqual(projects);
  });

  it("prunes removed projects even when the patch does not include folders", async () => {
    const saved = await patchSettings({ projects: [projects[1]] });
    expect(saved.projectFolders).toEqual([{ ...folder, projectIds: [] }]);
    expect(
      JSON.parse(fs.readFileSync(path.join(fixtures.dir, "settings.json"), "utf8")).projectFolders,
    ).toEqual([{ ...folder, projectIds: [] }]);
  });

  it("deletes only folder metadata, preserving projects, selection and grants", async () => {
    const saved = await patchSettings({ projectFolders: [] });
    expect(saved.projectFolders).toEqual([]);
    expect(saved.projects).toEqual(projects);
    expect(saved.lastProjectId).toBe("one");
    expect(fixtures.revoke).not.toHaveBeenCalled();
  });
});
