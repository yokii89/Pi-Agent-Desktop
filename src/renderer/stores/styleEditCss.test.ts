import { describe, expect, it } from "vitest";
import { captureStyleCssIntent, formatStyleCssIntent } from "./styleEditCss";

const radius = { name: "border-radius", value: "12px", enabled: true, important: false };

describe("style review CSS intent", () => {
  it("uses the resolved ancestor selector after applying without losing removed declarations", () => {
    const applied = new Map([[1, { selector: "", declarations: [radius] }]]);
    const drafts = new Map([[1, { selector: "", declarations: [] }]]);
    const intent = captureStyleCssIntent(applied, drafts);
    applied.clear();
    drafts.clear();
    const css = formatStyleCssIntent(intent, "localhost", new Map([[1, "main > section"]]));
    expect(css).toBe("/* Remove from main > section: border-radius */");
  });

  it("rejects the entire export when an enabled rule has no selector", () => {
    const intent = captureStyleCssIntent(
      new Map([[1, { selector: "#known", declarations: [radius] }]]),
      new Map([[2, { selector: "", declarations: [radius] }]]),
    );
    expect(formatStyleCssIntent(intent, "localhost")).toBe("");
    const css = formatStyleCssIntent(intent, "localhost", new Map([[2, "#resolved"]]));
    expect(css).toContain("#known {");
    expect(css).toContain("#resolved {");
  });

  it("keeps a frozen target when the editable declarations change later", () => {
    const patch = { selector: "#apply", declarations: [{ ...radius }] };
    const intent = captureStyleCssIntent(new Map(), new Map([[1, patch]]));
    patch.declarations[0].value = "90px";
    expect(formatStyleCssIntent(intent, "localhost")).toContain("border-radius: 12px;");
  });

  it("preserves custom property case and records disabled declarations as removals", () => {
    const brand = { ...radius, name: "--Brand", value: "blue" };
    const intent = captureStyleCssIntent(
      new Map([[1, { selector: "#apply", declarations: [brand, radius] }]]),
      new Map([
        [
          1,
          {
            selector: "#apply",
            declarations: [
              { ...brand, name: "--brand" },
              { ...radius, enabled: false },
            ],
          },
        ],
      ]),
    );
    const css = formatStyleCssIntent(intent, "localhost");
    expect(css).toContain("--brand: blue;");
    expect(css).toContain("Remove from #apply: --Brand, border-radius");
    expect(css).not.toContain("border-radius: 12px");
  });
});
