import { describe, expect, it } from "vitest";
import type { BrowserContextItem } from "../services/browserService";
import { selectStyleReviewSource } from "./styleReviewContext";

function element(id: string): BrowserContextItem {
  return {
    id,
    kind: "element",
    nodeId: 1,
    url: "http://localhost:5173",
    at: 100,
    tag: "button",
    selector: `#${id}`,
    label: id,
    outerHTML: `<button id="${id}">${id}</button>`,
    textSummary: id,
    a11y: null,
    rect: null,
    viewport: { width: 390, height: 844 },
    styles: "",
    screenshot: null,
    attached: false,
    stale: false,
  };
}

const remembered = { ...element("old"), liveCss: "#old { padding: 12px; }" };
const picked = element("new");

describe("style review target selection", () => {
  it.each(["draft", "implement"] as const)(
    "does not combine saved CSS with a freshly picked element when adding a %s",
    (action) => {
      expect(
        selectStyleReviewSource({ action, remembered, picked, hasAdjustments: false }),
      ).toBeNull();
    },
  );

  it("verifies a newly adjusted element using that element instead of the saved old target", () => {
    expect(
      selectStyleReviewSource({ action: "verify", remembered, picked, hasAdjustments: true }),
    ).toBe(picked);
  });

  it("retains the complete saved target after reload when there are no current edits", () => {
    expect(
      selectStyleReviewSource({
        action: "verify",
        remembered,
        picked: null,
        hasAdjustments: false,
      }),
    ).toBe(remembered);
  });

  it("does not use an old saved target to mask invalidated current edits", () => {
    expect(
      selectStyleReviewSource({
        action: "verify",
        remembered,
        picked: { ...picked, stale: true },
        hasAdjustments: true,
      }),
    ).toBeNull();
  });
});
