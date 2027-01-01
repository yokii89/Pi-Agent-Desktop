import { beforeEach, expect, it, vi } from "vitest";
import { SETTINGS_IPC } from "../shared/ipc";
import { pickSyncableSettings, SYNCABLE_SETTINGS_KEYS } from "../shared/settingsSync";

const fixture = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  handlers: new Map<string, (event: unknown, patch?: unknown) => unknown>(),
}));
vi.mock("electron", () => ({
  app: { getPath: () => "D:/test-profile", getLocale: () => "en-US" },
  ipcMain: {
    handle: (key: string, handler: (event: unknown, patch?: unknown) => unknown) =>
      fixture.handlers.set(key, handler),
  },
}));
vi.mock("./settings/profileFile", () => ({
  readProfileObject: fixture.read,
  writeProfileObject: fixture.write,
}));
vi.mock("./settings/remoteStore", () => ({ revokeRemoteForProjectChanges: vi.fn() }));
vi.mock("./window/appIconApply", () => ({ applyAppIcon: vi.fn() }));
vi.mock("./window/tray", () => ({ applyTrayEnabled: vi.fn() }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  fixture.handlers.clear();
  fixture.read.mockReturnValue({ sessionPrefetchEnabled: true, theme: "dark" });
});

it("ignores the retired preference on load, write and account sync", async () => {
  const { getSettings, updateSettings } = await import("./settings/settings");
  expect(getSettings()).not.toHaveProperty("sessionPrefetchEnabled");
  expect(pickSyncableSettings(getSettings())).not.toHaveProperty("sessionPrefetchEnabled");
  expect(SYNCABLE_SETTINGS_KEYS).not.toContain("sessionPrefetchEnabled");
  updateSettings({ theme: "light" });
  expect(fixture.write.mock.calls.at(-1)?.[1]).not.toHaveProperty("sessionPrefetchEnabled");
});

it("does not accept the retired field through settings IPC", async () => {
  const { registerSettingsIpc } = await import("./settings/settingsIpc");
  registerSettingsIpc();
  const set = fixture.handlers.get(SETTINGS_IPC.set);
  expect(set).toBeTypeOf("function");
  expect(set?.({}, { sessionPrefetchEnabled: true, theme: "light" })).toMatchObject({
    ok: true,
    data: { theme: "light" },
  });
  expect(fixture.write.mock.calls.at(-1)?.[1]).not.toHaveProperty("sessionPrefetchEnabled");
});
