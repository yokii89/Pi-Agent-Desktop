import { describe, expect, it } from "vitest";
import type { BrowserContextItem } from "../services/browserService";
import { buildPageContext } from "../utils/pageContext";
import { lastUserRetryPayload } from "./sessionRetryPayload";
import { type SessionEntry, sessionEntriesReducer } from "./sessionTranscript";

function element(): BrowserContextItem {
  return {
    id: "element-1",
    kind: "element",
    url: "http://localhost:3000",
    at: 1,
    tag: "div",
    selector: "#example",
    label: "example",
    outerHTML: "<div>Example</div>",
    textSummary: "Example",
    a11y: null,
    rect: null,
    viewport: { width: 800, height: 600 },
    styles: "",
    screenshot: null,
    attached: true,
    stale: false,
  };
}

describe("lastUserRetryPayload", () => {
  it("reconstructs the original page context and image bytes from the saved user entry", () => {
    const original = {
      text: "fix the selected element",
      items: [element()],
      consoleErrors: [
        { id: "error-1", message: "original error", source: "app.ts", line: 10, at: 1 },
      ],
      images: [{ src: "data:image/png;base64,AA==", mimeType: "image/png", name: "a.png" }],
    };
    const entries = sessionEntriesReducer([], { type: "userMessage", ...original });
    const payload = lastUserRetryPayload(entries);
    expect(payload).not.toBeNull();
    if (!payload) throw new Error("missing retry payload");
    expect(payload.images).toEqual([{ type: "image", data: "AA==", mimeType: "image/png" }]);
    expect(payload.displayImages).toEqual(original.images);
    expect(
      buildPageContext({
        text: payload.text,
        items: payload.items ?? [],
        consoleErrors: payload.consoleErrors ?? [],
      }),
    ).toBe(buildPageContext(original));
    expect(payload.items).not.toBe(original.items);
    expect(payload.consoleErrors).not.toBe(original.consoleErrors);
  });

  it("can retry a captured screenshot even without separate text or image attachments", () => {
    const screenshot: BrowserContextItem = {
      ...element(),
      kind: "screenshot",
      screenshot: { path: "C:/captures/original.png", base64: "AA==" },
    };
    const entries = sessionEntriesReducer([], {
      type: "userMessage",
      text: "",
      items: [screenshot],
    });
    expect(lastUserRetryPayload(entries)).toMatchObject({ text: "", items: [screenshot] });
  });

  it("never leaks a previous message's page or images into a later plain-text retry", () => {
    let entries = sessionEntriesReducer([], {
      type: "userMessage",
      text: "old page",
      items: [element()],
      images: [{ src: "data:image/png;base64,AA==", mimeType: "image/png" }],
    });
    entries = sessionEntriesReducer(entries, { type: "userMessage", text: "new question" });
    expect(lastUserRetryPayload(entries)).toEqual({ text: "new question" });
  });

  it("retains the exact serialized file mentions and ignores notices and empty inputs", () => {
    const text = "@src/index.ts\n\n引用路径：\n- C:/project/src/index.ts";
    const entries: SessionEntry[] = [
      { kind: "user", id: "user-1", text },
      { kind: "notice", id: "notice-1", text: "finished", at: 1 },
      { kind: "user", id: "empty", text: "  " },
    ];
    expect(lastUserRetryPayload(entries)).toEqual({ text });
    expect(lastUserRetryPayload([])).toBeNull();
  });
});
