import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalPushMessage } from "../../shared/ipc";

const backend = vi.hoisted(() => ({
  create: vi.fn(),
  input: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
  onOutput: vi.fn(),
}));
vi.mock("./pideskApi", () => ({ pideskApi: () => ({ terminal: backend }) }));

let terminalService: typeof import("./terminalService")["terminalService"];
let push: (message: TerminalPushMessage) => void;

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  backend.onOutput.mockImplementation((listener: typeof push) => {
    push = listener;
    return () => {};
  });
  backend.create.mockResolvedValue({
    ok: true,
    data: { id: "term-1", windowsPty: { backend: "conpty", buildNumber: 26200 } },
  });
  backend.input.mockResolvedValue({ ok: true, data: null });
  backend.resize.mockResolvedValue({ ok: true, data: null });
  backend.dispose.mockResolvedValue({ ok: true, data: null });
  ({ terminalService } = await import("./terminalService"));
});

describe("shared terminal service", () => {
  it("创建前绑定输出，两个显示位置收到同一份数据，卸载视图不销毁 pty", async () => {
    backend.create.mockImplementation(async () => {
      push({ id: "term-1", type: "data", payload: "startup\r\n" });
      return {
        ok: true,
        data: { id: "term-1", windowsPty: { backend: "conpty", buildNumber: 26200 } },
      };
    });
    const id = await terminalService.create("D:/project");
    expect(id).toBe("term-1");
    expect(terminalService.peekBacklog("term-1")).toBe("startup\r\n");
    const bottomOutput = vi.fn();
    const sidebarOutput = vi.fn();
    const unsubscribe = terminalService.subscribeData("term-1", bottomOutput);
    terminalService.subscribeData("term-1", sidebarOutput);
    const bottom = terminalService.connectViewport("term-1", vi.fn());
    const sidebar = terminalService.connectViewport("term-1", vi.fn());
    bottom.measure(100, 12);
    bottom.setVisible(true);
    sidebar.measure(35, 40);
    sidebar.setVisible(true);

    push({ id: "term-1", type: "data", payload: "shared output\r\n" });
    expect(bottomOutput).toHaveBeenCalledExactlyOnceWith("shared output\r\n");
    expect(sidebarOutput).toHaveBeenCalledExactlyOnceWith("shared output\r\n");
    expect(backend.onOutput).toHaveBeenCalledTimes(1);
    expect(backend.create).toHaveBeenCalledTimes(1);

    sidebar.dispose();
    unsubscribe();
    push({ id: "term-1", type: "data", payload: "still running\r\n" });
    expect(backend.dispose).not.toHaveBeenCalled();
    expect(terminalService.peekBacklog("term-1")).toBe(
      "startup\r\nshared output\r\nstill running\r\n",
    );
    expect(backend.resize).toHaveBeenLastCalledWith("term-1", 100, 12);
  });

  it("不同终端输出按 id 隔离，关闭实例只清理该实例", async () => {
    await terminalService.create();
    const first = vi.fn();
    const second = vi.fn();
    terminalService.subscribeData("term-1", first);
    terminalService.subscribeData("term-2", second);
    push({ id: "term-1", type: "data", payload: "one" });
    push({ id: "term-2", type: "data", payload: "two" });
    terminalService.dispose("term-1");
    expect(backend.dispose).toHaveBeenCalledExactlyOnceWith("term-1");
    expect(first).toHaveBeenCalledExactlyOnceWith("one");
    expect(second).toHaveBeenCalledExactlyOnceWith("two");
    expect(terminalService.peekBacklog("term-1")).toBe("");
    expect(terminalService.peekBacklog("term-2")).toBe("two");
  });

  it("preserves Windows PTY metadata and resize history when a view unmounts", async () => {
    await terminalService.create();
    push({ id: "term-1", type: "data", payload: "startup" });
    const bottom = terminalService.connectViewport("term-1", vi.fn());
    bottom.measure(100, 12);
    bottom.setVisible(true);
    push({ id: "term-1", type: "data", payload: "bottom" });
    const sidebar = terminalService.connectViewport("term-1", vi.fn());
    sidebar.measure(35, 40);
    sidebar.setVisible(true);
    push({ id: "term-1", type: "data", payload: "sidebar" });
    sidebar.dispose();
    expect(terminalService.getWindowsPty("term-1")).toEqual({
      backend: "conpty",
      buildNumber: 26200,
    });
    expect(terminalService.getReplay("term-1")).toEqual({
      initialSize: { cols: 80, rows: 24 },
      events: [
        { type: "data", data: "startup" },
        { type: "resize", cols: 100, rows: 12 },
        { type: "data", data: "bottom" },
        { type: "resize", cols: 35, rows: 40 },
        { type: "data", data: "sidebar" },
        { type: "resize", cols: 100, rows: 12 },
      ],
    });
    expect(backend.dispose).not.toHaveBeenCalled();
  });

  it("clears runtime metadata and resize history only when an instance ends", async () => {
    await terminalService.create();
    terminalService.resize("term-1", 100, 12);
    push({ id: "term-1", type: "data", payload: "old history" });
    terminalService.dispose("term-1");
    expect(terminalService.getWindowsPty("term-1")).toBeUndefined();
    expect(terminalService.getReplay("term-1")).toEqual({
      initialSize: { cols: 80, rows: 24 },
      events: [],
    });
    await terminalService.create();
    push({ id: "term-1", type: "data", payload: "new history" });
    push({ id: "term-1", type: "exit", payload: 0 });
    expect(terminalService.getWindowsPty("term-1")).toBeUndefined();
    expect(terminalService.peekBacklog("term-1")).toBe("");
  });

  it("leaves Windows compatibility disabled for a non-Windows pty", async () => {
    backend.create.mockResolvedValueOnce({ ok: true, data: { id: "term-2" } });
    expect(await terminalService.create()).toBe("term-2");
    expect(terminalService.getWindowsPty("term-2")).toBeUndefined();
  });

  it("preserves the failed-create result contract", async () => {
    backend.create.mockResolvedValueOnce({ ok: false, error: "spawn failed" });
    expect(await terminalService.create()).toBeNull();
  });
});
