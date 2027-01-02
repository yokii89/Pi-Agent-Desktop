import { expect, it, vi } from "vitest";
import type { ComputerTarget, ComputerWindow } from "../../shared/computer/protocol";
import { ComputerTargetRegistry } from "./targetRegistry";

const window = (pid: number): ComputerWindow => ({
  title: "Same title",
  target: { pid, hwnd: String(pid), created: "1" },
  application: { executable: "App.exe" },
  bounds: [0, 0, 800, 600],
  dpi: 96,
});
it("binds cursors to their filter and page while keeping visited identities selectable", async () => {
  const windows = Array.from({ length: 150 }, (_, i) => window(i + 1));
  const desktopWindows = vi.fn(async ({ offset = 0 }: { offset?: number; query?: string }) => ({
    windows: windows.slice(offset, offset + 64),
    ...(offset + 64 < windows.length ? { nextOffset: offset + 64 } : {}),
  }));
  const registry = new ComputerTargetRegistry({ windows: async () => windows, desktopWindows });
  const signal = new AbortController().signal;
  const first = await registry.list("App", undefined, signal);
  const original = await registry.resolve(first.windows[0].id, signal);
  registry.remember(original, first.windows[0].id);
  await expect(registry.list("Different", first.cursor, signal)).rejects.toThrow(
    "COMPUTER_SELECTION",
  );
  const second = await registry.list(undefined, first.cursor, signal);
  expect(desktopWindows).toHaveBeenLastCalledWith({ offset: 64, query: "App" }, signal);
  expect(second.windows).toHaveLength(64);
  await expect(registry.resolve(first.windows[1].id, signal)).rejects.toThrow("COMPUTER_SELECTION");
  await expect(registry.resolve(first.windows[0].id, signal)).resolves.toEqual(original);
  const third = await registry.list(undefined, second.cursor, signal);
  expect(third.windows).toHaveLength(22);
  expect(third.cursor).toBeUndefined();
  expect(JSON.stringify(third)).not.toMatch(/hwnd|created|"pid"/);
});
it("rejects a closed or replaced target after discovery and accepts a newly discovered identity", async () => {
  let live = window(1);
  const registry = new ComputerTargetRegistry({
    windows: async () => [live],
    window: async (target: ComputerTarget) => {
      if (JSON.stringify(target) !== JSON.stringify(live.target))
        throw new Error("Computer helper: stale_target");
      return live;
    },
  });
  const signal = new AbortController().signal;
  const first = await registry.list(undefined, undefined, signal);
  live = window(2);
  await expect(registry.resolve(first.windows[0].id, signal)).rejects.toThrow("COMPUTER_TARGET");
  const replacement = await registry.list(undefined, undefined, signal);
  expect(replacement.windows[0].id).not.toBe(first.windows[0].id);
  await expect(registry.resolve(replacement.windows[0].id, signal)).resolves.toEqual(live);
});
