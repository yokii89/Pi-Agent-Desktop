import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const profile = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", () => ({
  app: { getPath: () => profile.dir, getLocale: () => "zh-CN" },
}));
vi.mock("./session/piInfo", () => ({ getPiAgentDir: () => path.join(profile.dir, "agent") }));

const file = (name: string) => path.join(profile.dir, name);
const project = { id: "old", dir: "D:/work/旧项目", name: "旧项目" };
const original = {
  projects: [project],
  lastProjectId: project.id,
  locale: "en-US",
  theme: "light",
  terminalShell: "cmd",
  navWidth: 312,
  sessionIdleReclaimMinutes: 60,
  pinnedSessions: ["one.jsonl"],
  globalPinnedSessions: ["two.jsonl"],
  sessionOrder: { old: ["two.jsonl", "one.jsonl"] },
  archivedSessions: { "archived.jsonl": 100 },
  shortcuts: { "session.new": "Ctrl+Alt+H" },
  notification: { enabled: false, volume: 0.25 },
  wallpaperPath: "D:/work/图片.png",
  wallpaperDim: 34,
  splashTextZh: "开始工作",
  customPreference: { retained: true },
};

beforeEach(() => {
  vi.resetModules();
  profile.dir = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-upgrade-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(profile.dir, { recursive: true, force: true });
});

describe("profile continuity on update", () => {
  it.each(["", "\uFEFF"])(
    "keeps pre-folder settings through first write and restart (BOM: %j)",
    async (bom) => {
      const settings = file("settings.json");
      const titles = { "one.jsonl": "Previous title" };
      fs.writeFileSync(
        settings,
        bom +
          JSON.stringify({
            ...original,
            sessionTitles: titles,
            piExecutablePath: "D:/tools/pi.cmd",
          }),
      );
      const store = await import("./settings/settings");
      expect(store.getSettings()).toMatchObject({
        ...original,
        projectFolders: [],
        turnFileChangesHistory: [],
      });
      expect(store.getSettings()).not.toHaveProperty("piExecutablePath");
      store.updateSettings({ uiZoom: 1.2 });
      expect(JSON.parse(fs.readFileSync(settings, "utf8"))).not.toHaveProperty("piExecutablePath");
      vi.resetModules();
      const restarted = await import("./settings/settings");
      expect(restarted.getSettings()).toMatchObject({ ...original, uiZoom: 1.2 });
      expect(restarted.getSettings()).not.toHaveProperty("piExecutablePath");
      expect(restarted.takeLegacySessionTitles().titles).toEqual(titles);
    },
  );

  it.each(["{", "null", "[]", '{"projects":null}', '{"projects":[null]}'])(
    "does not overwrite invalid settings %s with startup defaults",
    async (raw) => {
      fs.writeFileSync(file("settings.json"), raw);
      const store = await import("./settings/settings");
      expect(store.getSettings().projects).toEqual([]);
      expect(() => store.updateSettings({ theme: "dark" })).toThrow();
      expect(fs.readFileSync(file("settings.json"), "utf8")).toBe(raw);
    },
  );

  it("does not let automatic writes destroy a profile that was temporarily locked", async () => {
    const settings = file("settings.json");
    fs.writeFileSync(settings, JSON.stringify(original));
    const store = await import("./settings/settings");
    const read = vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    });
    expect(store.getSettings().projects).toEqual([]);
    read.mockRestore();
    expect(() => store.updateSettings({ projects: [] })).toThrow();
    expect(JSON.parse(fs.readFileSync(settings, "utf8"))).toEqual(original);
    expect(store.retrySettingsLoad()).toBe(true);
    expect(store.getSettings()).toMatchObject(original);
  });

  it("keeps the last complete settings and scheduled tasks if replacement fails", async () => {
    const store = await import("./settings/settings");
    const tasks = await import("./settings/scheduledTaskStore");
    store.updateSettings({ projects: [project], theme: "light" });
    const task = {
      id: "task",
      name: "Example",
      prompt: "Example",
      cwd: project.dir,
      sessionFile: null,
      rule: { kind: "interval" as const, minutes: 30 },
      enabled: false,
      nextRunAt: null,
      createdAt: 100,
      updatedAt: 100,
      lastRunAt: null,
      runCount: 0,
      skipCount: 0,
    };
    tasks.saveScheduledTasks({ tasks: [task], runs: [] });
    vi.spyOn(fs, "renameSync").mockImplementation(() => {
      throw new Error("busy");
    });
    expect(() => store.updateSettings({ theme: "dark" })).toThrow();
    expect(() => tasks.saveScheduledTasks({ tasks: [], runs: [] })).toThrow();
    expect(store.getSettings().theme).toBe("light");
    expect(fs.readdirSync(profile.dir).sort()).toEqual(["scheduled-tasks.json", "settings.json"]);
    vi.resetModules();
    expect((await import("./settings/settings")).getSettings().theme).toBe("light");
    expect(tasks.loadScheduledTasks()).toEqual({ tasks: [task], runs: [] });
  });

  it("keeps an unreadable task file instead of saving an empty snapshot over it", async () => {
    const tasks = await import("./settings/scheduledTaskStore");
    fs.writeFileSync(file("scheduled-tasks.json"), "{");
    const fallback = tasks.loadScheduledTasks();
    expect(() => tasks.saveScheduledTasks(fallback)).toThrow();
    expect(fs.readFileSync(file("scheduled-tasks.json"), "utf8")).toBe("{");
  });

  it("does not run first-use model migration over an unreadable existing registry", async () => {
    fs.mkdirSync(file("agent"));
    fs.writeFileSync(file("agent/auth.json"), JSON.stringify({ example: { type: "oauth" } }));
    fs.writeFileSync(file("credentials.json"), "{");
    const models = await import("./session/piCredentials");
    expect(() => models.reassertActiveCredential()).not.toThrow();
    expect(() => models.listCredentials()).toThrow();
    expect(fs.readFileSync(file("credentials.json"), "utf8")).toBe("{");
  });
});
