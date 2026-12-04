import { describe, expect, it, vi } from "vitest";
import { TerminalViewports } from "./terminalViewports";

function setup() {
  const resizePty = vi.fn();
  const coordinator = new TerminalViewports(resizePty);
  const applyBottom = vi.fn();
  const bottom = coordinator.connect(applyBottom);
  bottom.measure(100, 12);
  bottom.setVisible(true);
  const applySidebar = vi.fn();
  const sidebar = coordinator.connect(applySidebar);
  sidebar.measure(35, 40);
  return { coordinator, resizePty, applyBottom, applySidebar, bottom, sidebar };
}

describe("TerminalViewports", () => {
  it("新显示的位置接管尺寸，两处始终应用相同字符网格", () => {
    const { resizePty, applyBottom, applySidebar, bottom, sidebar } = setup();
    sidebar.setVisible(true);
    expect(resizePty.mock.calls).toEqual([
      [100, 12],
      [35, 40],
    ]);
    expect(applyBottom).toHaveBeenLastCalledWith(35, 40);
    expect(applySidebar).toHaveBeenLastCalledWith(35, 40);
    expect(bottom.isActive()).toBe(false);
    expect(sidebar.isActive()).toBe(true);
  });

  it("后台显示位置的尺寸变化不影响 pty，聚焦后才应用最新尺寸", () => {
    const { resizePty, bottom, sidebar } = setup();
    sidebar.setVisible(true);
    resizePty.mockClear();
    bottom.measure(120, 14);
    expect(resizePty).not.toHaveBeenCalled();
    bottom.activate();
    expect(resizePty).toHaveBeenCalledExactlyOnceWith(120, 14);
    expect(bottom.isActive()).toBe(true);
    expect(sidebar.isActive()).toBe(false);
  });

  it("隐藏和卸载当前显示位置会回到另一处，全隐藏时保留最后尺寸", () => {
    const { resizePty, bottom, sidebar } = setup();
    sidebar.setVisible(true);
    sidebar.setVisible(false);
    expect(resizePty).toHaveBeenLastCalledWith(100, 12);
    expect(bottom.isActive()).toBe(true);
    sidebar.setVisible(true);
    sidebar.dispose();
    expect(bottom.isActive()).toBe(true);
    resizePty.mockClear();
    bottom.setVisible(false);
    bottom.measure(2, 2);
    expect(resizePty).not.toHaveBeenCalled();
    expect(bottom.isActive()).toBe(false);
    expect(sidebar.isActive()).toBe(false);
  });

  it("失效尺寸与卸载后的迟到回调不会抢走控制权", () => {
    const { resizePty, bottom, sidebar } = setup();
    resizePty.mockClear();
    sidebar.setVisible(true);
    sidebar.measure(0, 0);
    sidebar.measure(Number.NaN, 20);
    sidebar.measure(35.5, 40);
    expect(resizePty).toHaveBeenCalledExactlyOnceWith(35, 40);
    sidebar.dispose();
    resizePty.mockClear();
    sidebar.setVisible(true);
    sidebar.measure(80, 24);
    sidebar.activate();
    expect(resizePty).not.toHaveBeenCalled();
    expect(bottom.isActive()).toBe(true);
  });

  it("相同尺寸不重复发送 resize，但操作权仍然只有一个", () => {
    const { resizePty, bottom, sidebar } = setup();
    sidebar.measure(100, 12);
    resizePty.mockClear();
    sidebar.setVisible(true);
    bottom.activate();
    bottom.measure(100, 12);
    expect(resizePty).not.toHaveBeenCalled();
    expect(bottom.isActive()).toBe(true);
    expect(sidebar.isActive()).toBe(false);
  });

  it("尚未得到有效测量的视图不能接管，重新挂载会先收到共享尺寸", () => {
    const { coordinator, resizePty, bottom } = setup();
    const applyNew = vi.fn();
    const next = coordinator.connect(applyNew);
    expect(applyNew).toHaveBeenCalledExactlyOnceWith(100, 12);
    next.setVisible(true);
    next.activate();
    expect(bottom.isActive()).toBe(true);
    resizePty.mockClear();
    next.measure(30, 30);
    expect(resizePty).toHaveBeenCalledExactlyOnceWith(30, 30);
    expect(next.isActive()).toBe(true);
  });
});
