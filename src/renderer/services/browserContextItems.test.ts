import { describe, expect, it } from "vitest";
import type { BrowserScreenshotResult } from "../../shared/ipc";
import type { BrowserContextItem } from "./browserService";
import {
  markBrowserTargetStale,
  styleReviewItemFromElement,
  upsertBrowserContextItem,
  verificationItemFromElement,
} from "./browserService";

const element: BrowserContextItem = {
  id: "picked-1",
  kind: "element",
  nodeId: 42,
  url: "http://localhost:5173/page",
  at: 10,
  tag: "button",
  selector: ".primary",
  label: "button.primary",
  outerHTML: '<button class="primary">Apply</button>',
  textSummary: "Apply",
  a11y: 'role=button name="Apply"',
  rect: { x: 10, y: 20, width: 80, height: 32 },
  viewport: { width: 390, height: 844 },
  styles: "color: blue",
  screenshot: { base64: "ORIGINAL", path: "original.png" },
  attached: false,
  stale: false,
};

const cleanScreenshot: BrowserScreenshotResult = {
  base64: "CLEAN",
  path: "clean.png",
  url: "http://localhost:5173/page",
  width: 390,
  height: 844,
};

describe("browser style review context items", () => {
  it("keeps element, URL, viewport and CSS while respecting optional tryout screenshots", () => {
    const withoutScreenshot = styleReviewItemFromElement(
      element,
      ".primary { color: red; }",
      false,
    );
    const withScreenshot = styleReviewItemFromElement(element, ".primary { color: red; }", true);

    expect(withoutScreenshot).toMatchObject({
      kind: "element",
      url: element.url,
      selector: element.selector,
      viewport: element.viewport,
      liveCss: ".primary { color: red; }",
      screenshot: null,
    });
    expect(withScreenshot.screenshot).toEqual(element.screenshot);
    expect(withoutScreenshot.id).not.toBe(element.id);
  });

  it("uses the clean post-reload screenshot for verification context", () => {
    const withoutScreenshot = verificationItemFromElement(
      element,
      cleanScreenshot,
      ".primary { color: red; }",
      false,
      1,
    );
    const withScreenshot = verificationItemFromElement(
      element,
      cleanScreenshot,
      ".primary { color: red; }",
      true,
      2,
    );

    expect(withoutScreenshot).toMatchObject({
      url: cleanScreenshot.url,
      viewport: { width: 390, height: 844 },
      liveCss: ".primary { color: red; }",
      screenshot: null,
    });
    expect(withScreenshot.screenshot).toEqual({ base64: "CLEAN", path: "clean.png" });
    expect(withScreenshot.screenshotKind).toBe("verification");
  });

  it("marks a picked browser target stale without mutating its saved context", () => {
    const stale = markBrowserTargetStale(element);
    expect(stale?.stale).toBe(true);
    expect(element.stale).toBe(false);
    expect(markBrowserTargetStale(null)).toBeNull();
  });

  it("repeated exports replace one inline review while preserving ordinary references at capacity", () => {
    const original = Array.from({ length: 11 }, (_, i) => ({ ...element, id: `ordinary-${i}` }));
    const first = styleReviewItemFromElement(element, ".primary { color: red; }", false);
    const inserted = upsertBrowserContextItem(original, first, "page-1", 12);
    const repeated = { ...first, id: "new-export", at: first.at + 1 };
    expect(upsertBrowserContextItem(inserted, repeated, "page-1", 12)).toBe(inserted);
    const changed = {
      ...repeated,
      liveCss: ".primary { color: green; }",
      screenshot: { base64: "NEW", path: "new.png" },
      screenshotKind: "preview" as const,
    };
    const replaced = upsertBrowserContextItem(inserted, changed, "page-1", 12);
    expect(replaced).toHaveLength(12);
    expect(replaced.slice(0, 11)).toEqual(original);
    expect(replaced[11]).toMatchObject({
      id: first.id,
      liveCss: changed.liveCss,
      screenshot: changed.screenshot,
    });
  });

  it("keeps pages, URLs, review phases and distinct picked targets separate despite equal selectors", () => {
    const first = styleReviewItemFromElement(element, "a {}", false);
    const inserted = upsertBrowserContextItem([], first, "page-1", 12);
    for (const [pageId, candidate] of [
      ["page-2", first],
      ["page-1", { ...first, url: "http://localhost/other" }],
      ["page-1", verificationItemFromElement(first, cleanScreenshot, "a {}", true, 1)],
      ["page-1", styleReviewItemFromElement({ ...element, id: "other-pick" }, "a {}", false)],
    ] as const) {
      expect(upsertBrowserContextItem(inserted, candidate, pageId, 12)).toHaveLength(2);
    }
    expect(upsertBrowserContextItem([element], first, "page-1", 12)).toHaveLength(2);
  });
});
