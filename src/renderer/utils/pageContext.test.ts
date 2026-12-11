import { describe, expect, it } from "vitest";
import type { BrowserContextItem } from "../services/browserService";
import { buildPageContext } from "./pageContext";

const reviewItem: BrowserContextItem = {
  id: "review-1",
  kind: "element",
  nodeId: 7,
  url: "http://localhost:5173/demo",
  at: 10,
  tag: "button",
  selector: "button.primary",
  label: "button.primary",
  outerHTML: '<button class="primary">Save</button>',
  textSummary: "Save",
  a11y: 'role=button name="Save"',
  rect: { x: 4, y: 8, width: 120, height: 36 },
  viewport: { width: 390, height: 844 },
  styles: "color: blue",
  screenshot: null,
  liveCss: "button.primary {\n  border-radius: 8px;\n}",
  attached: true,
  stale: false,
};

describe("page context for browser style reviews", () => {
  it("includes the live CSS together with element, URL and viewport context", () => {
    const context = buildPageContext({
      text: "Make this match",
      items: [reviewItem],
      consoleErrors: [],
    });

    expect(context).toContain("页面 URL: http://localhost:5173/demo");
    expect(context).toContain("视口: 390×844");
    expect(context).toContain("selector: button.primary");
    expect(context).toContain("临时调整 CSS");
    expect(context).toContain("border-radius: 8px");
    expect(context).toContain("Make this match");
  });

  it("labels screenshots from tryout and clean verification as distinct evidence", () => {
    const previewContext = buildPageContext({
      text: "",
      items: [
        {
          ...reviewItem,
          screenshot: { base64: "PREVIEW", path: "preview.png" },
          screenshotKind: "preview",
        },
      ],
      consoleErrors: [],
    });
    const verificationContext = buildPageContext({
      text: "",
      items: [
        {
          ...reviewItem,
          screenshot: { base64: "CLEAN", path: "clean.png" },
          screenshotKind: "verification",
          reviewPhase: "verification",
        },
      ],
      consoleErrors: [],
    });

    expect(previewContext).toContain("试调后视口截图: preview.png");
    expect(verificationContext).toContain("核对后视口截图: clean.png");
    expect(verificationContext).toContain("元素定位线索来自刷新前");
  });

  it("does not add a CSS section for regular browser context items", () => {
    const { liveCss: _liveCss, ...regularItem } = reviewItem;
    const context = buildPageContext({ text: "Inspect", items: [regularItem], consoleErrors: [] });

    expect(context).not.toContain("临时调整 CSS");
  });
});
