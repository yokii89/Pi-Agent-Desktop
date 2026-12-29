import { describe, expect, it } from "vitest";
import { layoutPdfPages, pdfPageWindow, pdfReadingLeft, pdfScrollAnchor } from "./pdfLayout";

const portrait = { width: 600, height: 900 };
const landscape = { width: 900, height: 600 };
const viewport = { width: 300, height: 400, gap: 16 };

describe("continuous PDF layout", () => {
  it("fits mixed page orientations separately and includes only inter-page gaps", () => {
    const pages = [portrait, landscape, portrait];
    const fit = layoutPdfPages(pages, viewport, null, 2);
    expect(fit.pages.map(({ top, size }) => [top, size.width, size.height])).toEqual([
      [0, 300, 450],
      [466, 300, 200],
      [682, 300, 450],
    ]);
    expect(fit.height).toBe(1132);
    expect(fit.width).toBe(viewport.width);
    const actual = layoutPdfPages(pages, viewport, 1, 1);
    expect(actual.width).toBe(1200);
    expect(actual.height).toBe(3232);
  });

  it("bounds the render window even after a long scrollbar jump", () => {
    const layout = layoutPdfPages(Array<typeof portrait>(10_000).fill(portrait), viewport, null, 1);
    expect(pdfPageWindow(layout, 0)).toEqual({ first: 0, current: 0, last: 1 });
    expect(pdfPageWindow(layout, layout.pages[7000].top)).toEqual({
      first: 6999,
      current: 7000,
      last: 7001,
    });
    expect(pdfPageWindow(layout, layout.height - viewport.height)).toEqual({
      first: 9998,
      current: 9999,
      last: 9999,
    });
  });

  it("keeps the first short page active at the top and reaches a short final page at the bottom", () => {
    const single = layoutPdfPages([landscape], viewport, null, 1);
    expect(pdfPageWindow(single, 0)).toEqual({ first: 0, current: 0, last: 0 });
    const layout = layoutPdfPages([landscape, portrait, landscape], viewport, null, 1);
    expect(pdfPageWindow(layout, 0).current).toBe(0);
    expect(pdfPageWindow(layout, 130).current).toBe(1);
    expect(pdfPageWindow(layout, layout.height - viewport.height).current).toBe(2);
  });

  it("brings a completely clipped narrow page into view without fighting normal horizontal scrolling", () => {
    const narrow = { width: 100, height: 900 };
    const layout = layoutPdfPages([landscape, portrait, narrow], viewport, 3, 1);
    expect(pdfReadingLeft(layout, 1, 0)).toBe(600);
    expect(pdfReadingLeft(layout, 1, 3300)).toBe(2700);
    expect(pdfReadingLeft(layout, 1, 500)).toBe(500);
    expect(pdfReadingLeft(layout, 0, 3300)).toBe(3300);
    const fitted = layoutPdfPages([landscape, narrow], viewport, 1, 1);
    expect(pdfReadingLeft(fitted, 1, 0)).toBe(450);
  });

  it("compensates for a newly measured preceding page without moving the reading position", () => {
    const before = layoutPdfPages([portrait, portrait, portrait], viewport, null, 1);
    const after = layoutPdfPages([portrait, landscape, portrait], viewport, null, 1);
    const position = { current: 2, left: 0, top: before.pages[2].top - 90 };
    expect(pdfScrollAnchor(before, after, position)).toEqual({
      left: 0,
      top: after.pages[2].top - 90,
    });
  });

  it("pins a natural end scroll, but not a direct jump, when the last page grows", () => {
    const before = layoutPdfPages([portrait, landscape], viewport, null, 1);
    const after = layoutPdfPages([portrait, portrait], viewport, null, 1);
    const atEnd = { current: 1, left: 0, top: before.height - viewport.height };
    expect(pdfScrollAnchor(before, after, atEnd).top).toBe(after.height - viewport.height);
    expect(pdfScrollAnchor(before, after, { ...atEnd, jumped: true }).top).toBe(after.pages[1].top);
    expect(pdfPageWindow(before, atEnd.top, 0).current).toBe(0);
    expect(pdfPageWindow(before, atEnd.top, 2).current).toBe(1);
  });

  it("does not jump past a short page when zooming into a multi-page viewport", () => {
    const pages = [landscape, landscape, landscape, landscape];
    const tall = { ...viewport, height: 600 };
    const before = layoutPdfPages(pages, tall, null, 1);
    const after = layoutPdfPages(pages, tall, 1.5, 1);
    const position = { current: 1, left: 0, top: before.pages[1].top + 20 };
    const anchor = pdfScrollAnchor(before, after, position);
    expect(pdfPageWindow(after, anchor.top).current).toBe(1);
    expect(anchor.top - after.pages[1].top).toBe(420);
  });

  it("keeps the same point centered inside a zoomed page without scaling gaps or DPR", () => {
    const pages = [portrait, portrait];
    const before = layoutPdfPages(pages, viewport, 1, 1);
    const after = layoutPdfPages(pages, viewport, 2, 2);
    const position = { current: 1, left: 150, top: before.pages[1].top + 300 };
    expect(pdfScrollAnchor(before, after, position)).toEqual({
      left: 450,
      top: after.pages[1].top + 800,
    });
    expect(pdfScrollAnchor(before, after, { ...position, top: before.pages[1].top }).top).toBe(
      after.pages[1].top,
    );
  });
});
