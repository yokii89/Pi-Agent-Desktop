import { beforeEach, expect, it, vi } from "vitest";

interface MenuEntry {
  label?: string;
  click?: () => void;
}
const f = vi.hoisted(() => ({
  menu: [] as MenuEntry[],
  destroy: vi.fn(),
  tooltip: vi.fn(),
  create: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { quit: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  Menu: {
    buildFromTemplate: (entries: MenuEntry[]) => {
      f.menu = entries;
      return entries;
    },
  },
  Tray: class {
    constructor() {
      f.create();
    }
    isDestroyed = () => false;
    destroy = f.destroy;
    setToolTip = f.tooltip;
    setContextMenu = vi.fn();
    on = vi.fn();
  },
}));
vi.mock("../appIcon", () => ({ resolveAppIconImage: () => ({}) }));
vi.mock("../settings/settings", () => ({ getSettings: () => ({ showInTray: false }) }));
vi.mock("../../shared/i18n", () => ({ t: (key: string) => key }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  f.menu = [];
});

it("keeps an independent Stop menu available while a desktop task owns the tray", async () => {
  const tray = await import("./tray");
  const stop = vi.fn();
  tray.setComputerTrayStatus({ title: "Application A", stop });
  tray.applyTrayEnabled(false);
  expect(f.create).toHaveBeenCalledOnce();
  expect(f.destroy).not.toHaveBeenCalled();
  expect(tray.ensureTrayForHide()).toBe(true);
  f.menu.find((entry) => entry.label === "computer.stop")?.click?.();
  expect(stop).toHaveBeenCalledOnce();
  expect(f.menu.some((entry) => entry.label === "computer.resume")).toBe(false);
});

it("routes a paused task's Resume action locally and removes it after continuing", async () => {
  const tray = await import("./tray");
  const resume = vi.fn();
  const stop = vi.fn();
  tray.setComputerTrayStatus({ title: "Application B", stop, paused: true, resume });
  f.menu.find((entry) => entry.label === "computer.resume")?.click?.();
  expect(resume).toHaveBeenCalledOnce();
  tray.setComputerTrayStatus({ title: "Application B", stop });
  expect(f.menu.some((entry) => entry.label === "computer.resume")).toBe(false);
  tray.setComputerTrayStatus();
  expect(f.destroy).toHaveBeenCalledOnce();
});
it("shows task state and routes return, pause and stop through the captured task callbacks", async () => {
  const tray = await import("./tray");
  const pause = vi.fn();
  const reveal = vi.fn();
  const oldStop = vi.fn();
  tray.setComputerTrayStatus({
    title: "App A",
    statusKey: "computer.task.verifying",
    pause,
    reveal,
    stop: oldStop,
  });
  expect(f.tooltip).toHaveBeenLastCalledWith("PiDesk · computer.task.verifying · App A");
  f.menu.find((entry) => entry.label === "computer.task.return")?.click?.();
  f.menu.find((entry) => entry.label === "computer.task.pause")?.click?.();
  expect(reveal).toHaveBeenCalledOnce();
  expect(pause).toHaveBeenCalledOnce();
  const oldAction = f.menu.find((entry) => entry.label === "computer.stop")?.click;
  const newStop = vi.fn();
  tray.setComputerTrayStatus({ title: "App B", stop: newStop });
  oldAction?.();
  expect(oldStop).toHaveBeenCalledOnce();
  expect(newStop).not.toHaveBeenCalled();
});
