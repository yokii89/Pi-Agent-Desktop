import { describe, expect, it } from "vitest";
import { layoutOfficeBlocks, officeBlockWindow, officeScrollAnchor } from "./officeLayout";
import { liveScrollOffset } from "./previewScroll";

describe("Office 连续阅读窗口", () => {
  it("按真实高度留页间距，首尾不额外占位", () => {
    expect(layoutOfficeBlocks([600, 950, 350], 8)).toEqual({
      height: 1916,
      blocks: [
        { top: 0, height: 600 },
        { top: 608, height: 950 },
        { top: 1566, height: 350 },
      ],
    });
  });

  it("密集长页按视口中点切换，前后预读不会把整篇文档挂上来", () => {
    const layout = layoutOfficeBlocks(Array(120).fill(1500), 8);
    expect(officeBlockWindow(layout, 0, 600)).toEqual({ first: 0, last: 0, current: 0 });
    expect(officeBlockWindow(layout, 1100, 600)).toEqual({ first: 0, last: 1, current: 0 });
    expect(officeBlockWindow(layout, 1300, 600)).toEqual({ first: 0, last: 1, current: 1 });
    expect(officeBlockWindow(layout, 1508 * 110, 600)).toEqual({
      first: 109,
      last: 110,
      current: 110,
    });
  });

  it("多张短幻灯片同屏，末尾的显式跳转和自然滚动各自保持正确页码", () => {
    const layout = layoutOfficeBlocks(Array(10).fill(200));
    expect(officeBlockWindow(layout, 0, 700).current).toBe(0);
    expect(officeBlockWindow(layout, 130, 700).current).toBe(1);
    expect(officeBlockWindow(layout, 1300, 700).current).toBe(9);
    expect(officeBlockWindow(layout, 1300, 700, 7).current).toBe(7);
    expect(officeBlockWindow(layout, 1300, 700, 0).current).toBe(9);
    expect(officeBlockWindow(layout, 0, 2200, 8).current).toBe(8);
  });

  it("表格跨块不留白，最后不足一个行块也可见", () => {
    const layout = layoutOfficeBlocks([1300, 1500, 26]);
    expect(officeBlockWindow(layout, 1000, 650)).toEqual({ first: 0, last: 1, current: 1 });
    expect(officeBlockWindow(layout, 2176, 650)).toEqual({ first: 1, last: 2, current: 2 });
  });

  it("补测前的滚动优先，只有布局缩短导致的夹回才沿用旧锚点", () => {
    expect(liveScrollOffset(80, 250, 800)).toBe(250);
    expect(liveScrollOffset(800, 599.6, 600)).toBe(800);
    expect(liveScrollOffset(800, 100, 600)).toBe(100);
  });

  it("补测后的长末页，显式跳页从页首开始，自然滚到底则仍看到末尾", () => {
    const before = layoutOfficeBlocks([800, 180]);
    const after = layoutOfficeBlocks([800, 1100]);
    expect(officeScrollAnchor(before, after, 1, 480, 500, true)).toBe(800);
    expect(officeScrollAnchor(before, after, 1, 480, 500)).toBe(1900);
  });

  it("修正上方补测高度、调宽后保留页内位置与末尾锚点", () => {
    const before = layoutOfficeBlocks([600, 800, 400], 8);
    const after = layoutOfficeBlocks([900, 400, 700], 8);
    expect(officeScrollAnchor(before, after, 1, 550, 350)).toBe(850);
    expect(officeScrollAnchor(before, after, 1, 808, 350)).toBe(1008);
    expect(officeScrollAnchor(before, after, 2, before.height - 350, 350)).toBe(after.height);
    expect(officeScrollAnchor(before, after, 0, 0, 2000)).toBe(0);
  });
});
