import { describe, expect, it } from "vitest";
import {
  findPhoneViewport,
  fitCapturedPhoneViewport,
  fitPhoneViewport,
  normalizeBrowserViewport,
  PHONE_VIEWPORTS,
} from "../../shared/browserViewport";
import { browserViewLayout, rendererBoundsToDip } from "./browserBounds";

const BOUNDS = { x: 100.4, y: 22.7, width: 300.3, height: 180.2, visible: true };

describe("rendererBoundsToDip", () => {
  it("keeps CSS coordinates unchanged at the default UI zoom", () => {
    expect(rendererBoundsToDip(BOUNDS, 1)).toEqual({ x: 100, y: 23, width: 300, height: 180 });
  });

  it("scales coordinates and size to DIP at non-default UI zoom", () => {
    expect(rendererBoundsToDip(BOUNDS, 1.25)).toEqual({ x: 126, y: 28, width: 375, height: 225 });
  });

  it("falls back to 1x for invalid zoom values and keeps dimensions positive", () => {
    expect(rendererBoundsToDip({ ...BOUNDS, width: 0, height: 0 }, Number.NaN)).toEqual({
      x: 100,
      y: 23,
      width: 1,
      height: 1,
    });
  });
});

describe("browser phone viewports", () => {
  const host = { x: 100, y: 50, width: 300, height: 760, visible: true };

  it("uses distinct menu entries and round-trips every size to its original model", () => {
    expect(new Set(PHONE_VIEWPORTS.map(({ model }) => model)).size).toBe(PHONE_VIEWPORTS.length);
    for (const phone of PHONE_VIEWPORTS) {
      expect(findPhoneViewport(phone.width, phone.height)).toBe(phone);
      expect(findPhoneViewport(phone.width, null)).toBeUndefined();
    }
  });

  it("only enables emulation for a known pair, not a legacy width or invalid setting", () => {
    for (const { width, height } of PHONE_VIEWPORTS) {
      expect(normalizeBrowserViewport(width, height)).toEqual({ width, height });
    }
    expect(normalizeBrowserViewport(390)).toEqual({ width: 390, height: null });
    expect(normalizeBrowserViewport(390, 932)).toEqual({ width: 390, height: null });
    for (const width of [null, 0, -1, Number.NaN, Infinity, "390"]) {
      expect(normalizeBrowserViewport(width, 844)).toEqual({ width: null, height: null });
    }
  });

  it("keeps a phone layout in a narrow host, centered without cropping", () => {
    const phone = { width: 360, height: 800 };
    const layout = browserViewLayout(host, 1, phone);
    expect(layout.bounds).toEqual({ x: 100, y: 97, width: 300, height: 667 });
    expect(layout.phone).toEqual({ size: phone, scale: 300 / 360 });
  });

  it("preserves a captured frame's exact aspect ratio while fitting it to the host", () => {
    const captured = { width: 267, height: 579 };
    const fit = fitCapturedPhoneViewport(host, { width: 390, height: 844 }, captured);
    const phoneFit = fitPhoneViewport(host, { width: 390, height: 844 });
    expect(fit.width / fit.height).toBeCloseTo(captured.width / captured.height, 10);
    expect(fit.width).toBeLessThanOrEqual(phoneFit.width);
    expect(fit.height).toBeLessThanOrEqual(phoneFit.height);
  });

  it("fits to height at non-default UI zoom and never stretches a phone to fill a large host", () => {
    const phone = { width: 390, height: 844 };
    const short = browserViewLayout({ ...host, height: 422 }, 1.2, phone);
    expect(short.bounds).toEqual({ x: 183, y: 60, width: 234, height: 506 });
    expect(short.phone?.scale).toBeCloseTo(506 / 844);
    const large = browserViewLayout({ ...host, width: 600, height: 900 }, 1, phone);
    expect(large.bounds).toEqual({ x: 205, y: 78, width: 390, height: 844 });
    expect(large.phone?.scale).toBe(1);
  });

  it("leaves tablet, custom width and follow-panel bounds left aligned and full height", () => {
    for (const width of [768, 240, null]) {
      expect(browserViewLayout(host, 1, normalizeBrowserViewport(width))).toEqual({
        bounds: { x: 100, y: 50, width: width === 240 ? 240 : 300, height: 760 },
        phone: null,
      });
    }
  });
});
