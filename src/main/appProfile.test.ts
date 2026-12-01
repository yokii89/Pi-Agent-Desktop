import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mkdirSync: vi.fn(),
  app: {
    isPackaged: false,
    commandLine: { hasSwitch: vi.fn() },
    getPath: vi.fn(),
    setPath: vi.fn(),
  },
}));

vi.mock("node:fs", () => ({ default: { mkdirSync: mocks.mkdirSync } }));
vi.mock("electron", () => ({ app: mocks.app }));

describe("application profile isolation", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.app.isPackaged = false;
    mocks.app.commandLine.hasSwitch.mockReturnValue(false);
    mocks.app.getPath.mockReturnValue("C:/profiles/PiDesk");
  });

  it("isolates unpackaged launches from the installed application's profile and lock", async () => {
    await import("./appProfile");

    expect(mocks.mkdirSync).toHaveBeenCalledExactlyOnceWith("C:/profiles/PiDesk-development", {
      recursive: true,
    });
    expect(mocks.app.setPath).toHaveBeenCalledExactlyOnceWith(
      "userData",
      "C:/profiles/PiDesk-development",
    );
    expect(mocks.mkdirSync.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.app.setPath.mock.invocationCallOrder[0],
    );
  });

  it("preserves the installed application's existing data directory", async () => {
    mocks.app.isPackaged = true;

    await import("./appProfile");

    expect(mocks.app.getPath).not.toHaveBeenCalled();
    expect(mocks.mkdirSync).not.toHaveBeenCalled();
    expect(mocks.app.setPath).not.toHaveBeenCalled();
  });

  it("honors an explicit user data directory for parallel development instances", async () => {
    mocks.app.commandLine.hasSwitch.mockImplementation((name: string) => name === "user-data-dir");

    await import("./appProfile");

    expect(mocks.app.getPath).not.toHaveBeenCalled();
    expect(mocks.mkdirSync).not.toHaveBeenCalled();
    expect(mocks.app.setPath).not.toHaveBeenCalled();
  });
});
