import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PiSlashCommand } from "../../shared/ipc";
import { sessionService } from "./sessionService";
import { readSlashCommandCache, writeSlashCommandCache } from "./slashCommandCache";
import { readSlashCommandMenu } from "./slashCommandMenu";

vi.mock("./sessionService", () => ({
  sessionService: { getCommands: vi.fn(), getStaticCommands: vi.fn(), start: vi.fn() },
}));

const dynamic: PiSlashCommand[] = [{ name: "custom", source: "extension" }];
const statics: PiSlashCommand[] = [{ name: "review", source: "prompt" }];
let cwd: string;
let sequence = 0;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  cwd = `D:/menu-test/${sequence++}`;
  vi.mocked(sessionService.getCommands).mockResolvedValue(dynamic);
  vi.mocked(sessionService.getStaticCommands).mockResolvedValue(statics);
});
afterEach(() => vi.useRealTimers());

describe("slash menu lazy discovery", () => {
  it("reads static commands on a fresh cwd without starting or querying a session", async () => {
    expect(await readSlashCommandMenu(cwd, null, null)).toEqual(statics);
    expect(sessionService.getStaticCommands).toHaveBeenCalledWith(cwd);
    expect(sessionService.getCommands).not.toHaveBeenCalled();
    expect(sessionService.start).not.toHaveBeenCalled();
    expect(readSlashCommandCache(cwd)).toBeNull();
  });

  it("reads cached dynamic commands until expiry, then uses static discovery without starting", async () => {
    writeSlashCommandCache(cwd, dynamic);
    expect(await readSlashCommandMenu(cwd, null, null)).toEqual(dynamic);
    expect(sessionService.getStaticCommands).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5 * 60 * 1000 + 1);
    expect(await readSlashCommandMenu(cwd, null, null)).toEqual(statics);
    expect(sessionService.start).not.toHaveBeenCalled();
  });

  it("prefers the target live session over a same-cwd donor and updates the cache", async () => {
    expect(await readSlashCommandMenu(cwd, "target", "donor")).toEqual(dynamic);
    expect(sessionService.getCommands).toHaveBeenCalledExactlyOnceWith("target");
    expect(readSlashCommandCache(cwd)).toEqual(dynamic);
    expect(sessionService.getStaticCommands).not.toHaveBeenCalled();
  });

  it("borrows a same-cwd live session for a cold history", async () => {
    expect(await readSlashCommandMenu(cwd, null, "donor")).toEqual(dynamic);
    expect(sessionService.getCommands).toHaveBeenCalledExactlyOnceWith("donor");
    expect(sessionService.start).not.toHaveBeenCalled();
  });

  it("keeps the active session authoritative even when its command list is empty", async () => {
    writeSlashCommandCache(cwd, dynamic);
    vi.mocked(sessionService.getCommands).mockResolvedValue([]);
    expect(await readSlashCommandMenu(cwd, "target", "donor")).toEqual([]);
    expect(sessionService.getCommands).toHaveBeenCalledExactlyOnceWith("target");
    expect(sessionService.getStaticCommands).not.toHaveBeenCalled();
  });

  it("falls back when the donor exits and does not reuse another project's cache", async () => {
    writeSlashCommandCache("D:/unrelated", dynamic);
    vi.mocked(sessionService.getCommands).mockResolvedValue([]);
    expect(await readSlashCommandMenu(cwd, null, "exited")).toEqual(statics);
    expect(sessionService.start).not.toHaveBeenCalled();
  });

  it("reads the global static catalog when no cwd has been selected", async () => {
    expect(await readSlashCommandMenu(null, null, null)).toEqual(statics);
    expect(sessionService.getStaticCommands).toHaveBeenCalledWith(null);
    expect(sessionService.start).not.toHaveBeenCalled();
  });
});
