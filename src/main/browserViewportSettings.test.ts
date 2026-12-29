import { beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_IPC } from "../shared/ipc";

const fixtures = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  handlers: new Map<string, (event: unknown, patch?: unknown) => unknown>(),
}));

vi.mock("electron", () => ({
  app: { getPath: () => "D:/test-profile", getLocale: () => "en-US" },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, patch?: unknown) => unknown) => {
      fixtures.handlers.set(channel, handler);
    },
  },
}));
vi.mock("./settings/profileFile", () => ({
  readProfileObject: fixtures.read,
  writeProfileObject: fixtures.write,
}));
vi.mock("./settings/remoteStore", () => ({ revokeRemoteForProjectChanges: vi.fn() }));
vi.mock("./session/speculativePrefetch", () => ({ onPrefetchSettingChanged: vi.fn() }));
vi.mock("./window/appIconApply", () => ({ applyAppIcon: vi.fn() }));
vi.mock("./window/tray", () => ({ applyTrayEnabled: vi.fn() }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  fixtures.handlers.clear();
  fixtures.read.mockReturnValue({
    browserViewportWidth: 375,
    browserViewportHeight: 812,
    browserRecentUrls: [{ url: "https://example.test/", at: 1 }],
    theme: "dark",
  });
});

describe("retired global browser viewport settings", () => {
  it("drops legacy dimensions on load and does not write them back with other settings", async () => {
    const { getSettings, updateSettings } = await import("./settings/settings");
    expect(getSettings()).not.toHaveProperty("browserViewportWidth");
    expect(getSettings()).not.toHaveProperty("browserViewportHeight");
    expect(getSettings().browserRecentUrls).toEqual([{ url: "https://example.test/", at: 1 }]);
    updateSettings({ theme: "light" });
    const saved: unknown = fixtures.write.mock.calls.at(-1)?.[1];
    expect(saved).toMatchObject({ theme: "light" });
    expect(saved).not.toHaveProperty("browserViewportWidth");
    expect(saved).not.toHaveProperty("browserViewportHeight");
  });

  it("does not accept global viewport dimensions through settings IPC", async () => {
    const { registerSettingsIpc } = await import("./settings/settingsIpc");
    registerSettingsIpc();
    const handler = fixtures.handlers.get(SETTINGS_IPC.set);
    if (!handler) throw new Error("Missing settings handler");
    const result = handler({}, { browserViewportWidth: 390, browserViewportHeight: 844 });
    expect(result).toMatchObject({ ok: true });
    const saved: unknown = fixtures.write.mock.calls.at(-1)?.[1];
    expect(saved).not.toHaveProperty("browserViewportWidth");
    expect(saved).not.toHaveProperty("browserViewportHeight");
  });
});
