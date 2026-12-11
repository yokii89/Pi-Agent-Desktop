import { EventEmitter } from "node:events";
import { runInNewContext } from "node:vm";
import type { WebContents } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StylePatchDeclaration } from "../../shared/ipc";

const cdp = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("./cdp", () => ({ sendCommand: cdp.send }));
vi.mock("./inspectorCdp", () => ({ ensureDocumentRequested: vi.fn(async () => 1) }));

import {
  applyStylePatch,
  clearRetiredStylePatches,
  clearStylePatch,
  exportOverrideCss,
  formatStylePatchCss,
  resetStylePatches,
  retireStylePatches,
} from "./inspectorEdit";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function fakeWebContents(): WebContents {
  return Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    debugger: new EventEmitter(),
  }) as unknown as WebContents;
}

const red: StylePatchDeclaration[] = [
  { name: "color", value: "red", important: false, enabled: true },
];
const blue: StylePatchDeclaration[] = [
  { name: "color", value: "blue", important: false, enabled: true },
];

beforeEach(() => {
  resetStylePatches();
  cdp.send.mockReset();
  cdp.send.mockImplementation(
    async (_wc: WebContents, method: string, params?: Record<string, unknown>) => {
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame" } } };
      if (method === "CSS.createStyleSheet") return { styleSheetId: "sheet" };
      if (method === "DOM.resolveNode") return { object: { objectId: "node" } };
      if (method === "Runtime.callFunctionOn") {
        const args = params?.arguments as Array<{ value?: string }> | undefined;
        return { result: { type: "string", value: args?.[0]?.value || "#target" } };
      }
      return {};
    },
  );
});

describe("formatStylePatchCss", () => {
  it("只导出已启用声明，并带上站点与 selector 注释", () => {
    const css = formatStylePatchCss(
      [
        {
          selector: "button.btn",
          declarations: [
            { ...red[0], name: "border-radius", value: "8px" },
            { ...red[0], enabled: false },
            { ...red[0], name: "padding", value: "8px 16px", important: true },
          ],
        },
      ],
      "localhost:5173",
    );
    expect(css).toContain("PiDesk 临时调整 · localhost:5173 · button.btn");
    expect(css).toContain("border-radius: 8px;");
    expect(css).toContain("padding: 8px 16px !important;");
    expect(css).not.toContain("color: red");
  });

  it("全部未启用时不出块", () => {
    expect(
      formatStylePatchCss([{ selector: "div", declarations: [{ ...red[0], enabled: false }] }], ""),
    ).toBe("");
  });

  it("自定义属性大小写原样保留", () => {
    const css = formatStylePatchCss(
      [{ selector: "div", declarations: [{ ...red[0], name: "--BrandColor", value: "#4a8cff" }] }],
      "x",
    );
    expect(css).toContain("--BrandColor: #4a8cff;");
  });
});

describe("inspector style patch transactions", () => {
  it("keeps the committed ledger when apply or clear writes fail", async () => {
    const wc = fakeWebContents();
    await applyStylePatch(wc, 1, "#target", red);

    cdp.send.mockImplementation(async (_wc: WebContents, method: string) => {
      if (method === "CSS.setStyleSheetText") throw new Error("write failed");
      if (method === "DOM.resolveNode") return { object: { objectId: "node" } };
      if (method === "Runtime.callFunctionOn") {
        return { result: { type: "string", value: "#target" } };
      }
      return {};
    });

    await expect(applyStylePatch(wc, 1, "#target", blue)).rejects.toThrow("write failed");
    expect(exportOverrideCss("").css).toContain("color: red;");
    expect(exportOverrideCss("").css).not.toContain("color: blue;");

    await expect(clearStylePatch(wc, "#target")).rejects.toThrow("write failed");
    expect(exportOverrideCss("").css).toContain("color: red;");
  });

  it("abandons an apply invalidated while waiting for the frame tree", async () => {
    const wc = fakeWebContents();
    const frame = deferred<{ frameTree: { frame: { id: string } } }>();
    cdp.send.mockImplementation(async (_wc: WebContents, method: string) => {
      if (method === "Page.getFrameTree") return frame.promise;
      if (method === "DOM.resolveNode") return { object: { objectId: "node" } };
      if (method === "Runtime.callFunctionOn") {
        return { result: { type: "string", value: "#target" } };
      }
      return {};
    });

    const applying = applyStylePatch(wc, 7, "#target", red);
    await vi.waitFor(() => expect(cdp.send).toHaveBeenCalledWith(wc, "Page.getFrameTree"));
    resetStylePatches();
    frame.resolve({ frameTree: { frame: { id: "frame" } } });

    await expect(applying).rejects.toThrow("页面已变更");
    expect(cdp.send).not.toHaveBeenCalledWith(wc, "CSS.createStyleSheet", expect.anything());
    expect(cdp.send).not.toHaveBeenCalledWith(wc, "CSS.setStyleSheetText", expect.anything());
    expect(exportOverrideCss("").css).toBe("");
  });

  it("rejects a selector that no longer identifies the resolved node", async () => {
    const wc = fakeWebContents();
    cdp.send.mockImplementation(async (_wc: WebContents, method: string) => {
      if (method === "DOM.resolveNode") return { object: { objectId: "node" } };
      if (method === "Runtime.callFunctionOn") return { result: { type: "string", value: "" } };
      return {};
    });

    await expect(applyStylePatch(wc, 1, "#reused", red)).rejects.toThrow(
      "selector 已不再指向该节点",
    );
    expect(cdp.send).not.toHaveBeenCalledWith(wc, "CSS.createStyleSheet", expect.anything());
    expect(exportOverrideCss("").css).toBe("");
  });

  it("commits clear only after the empty sheet write succeeds", async () => {
    const wc = fakeWebContents();
    await applyStylePatch(wc, 1, "#target", red);
    await clearStylePatch(wc, "#target");
    expect(exportOverrideCss("").css).toBe("");
    expect(cdp.send).toHaveBeenLastCalledWith(wc, "CSS.setStyleSheetText", {
      styleSheetId: "sheet",
      text: "",
    });
  });

  it("retries an actual retired-sheet write failure", async () => {
    const wc = fakeWebContents();
    await applyStylePatch(wc, 1, "#target", red);
    cdp.send.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("transport failed"));
    await expect(retireStylePatches(wc)).rejects.toThrow("transport failed");
    // A navigation attempt may fail before commit; its old sheet still needs clearing.
    wc.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    await clearRetiredStylePatches(wc);
    expect(cdp.send).toHaveBeenLastCalledWith(wc, "CSS.setStyleSheetText", {
      styleSheetId: "sheet",
      text: "",
    });
  });

  it("discards a retired sheet explicitly confirmed missing by CDP", async () => {
    const wc = fakeWebContents();
    await applyStylePatch(wc, 1, "#target", red);
    cdp.send.mockImplementation(async (_wc: WebContents, method: string) => {
      if (method === "CSS.setStyleSheetText") throw new Error("No style sheet with given id found");
      return {};
    });
    await retireStylePatches(wc);
    cdp.send.mockClear();
    await clearRetiredStylePatches(wc);
    expect(cdp.send).not.toHaveBeenCalled();
  });

  it("drops only the navigated owner's retired records before retrying", async () => {
    const a = fakeWebContents();
    await applyStylePatch(a, 1, "#target", red);
    cdp.send.mockRejectedValueOnce(new Error("transport failed"));
    await expect(retireStylePatches(a)).rejects.toThrow("transport failed");
    const b = fakeWebContents();
    await applyStylePatch(b, 2, "#other", blue);
    a.emit("did-navigate", {}, "https://new.test/");
    cdp.send.mockClear();
    await clearRetiredStylePatches(a);
    expect(cdp.send).not.toHaveBeenCalled();
    expect(exportOverrideCss("").css).toContain("color: blue;");
    await retireStylePatches(b);
    expect(cdp.send).toHaveBeenLastCalledWith(b, "CSS.setStyleSheetText", {
      styleSheetId: "sheet",
      text: "",
    });
  });

  it("rechecks the retired document after CSS.enable completes", async () => {
    const wc = fakeWebContents();
    await applyStylePatch(wc, 1, "#target", red);
    const enabling = deferred<Record<string, never>>();
    cdp.send.mockImplementation(async (_wc: WebContents, method: string) => {
      if (method === "CSS.enable") return enabling.promise;
      throw new Error("must not write the old sheet");
    });
    const clearing = retireStylePatches(wc);
    await vi.waitFor(() => expect(cdp.send).toHaveBeenLastCalledWith(wc, "CSS.enable"));
    wc.emit("did-navigate", {}, "https://new.test/");
    enabling.resolve({});
    await clearing;
    expect(cdp.send).toHaveBeenLastCalledWith(wc, "CSS.enable");
  });

  it("rejects broad selectors and refines duplicate IDs when generating a selector", async () => {
    const wc = fakeWebContents();
    const html = {
      nodeType: 1,
      nodeName: "HTML",
      id: "",
      className: "",
      parentElement: null,
      children: [] as unknown[],
    };
    const body = {
      nodeType: 1,
      nodeName: "BODY",
      id: "",
      className: "",
      parentElement: html,
      children: [] as unknown[],
    };
    const target = {
      nodeType: 1,
      nodeName: "DIV",
      id: "duplicate",
      className: "",
      parentElement: body,
      isConnected: true,
      ownerDocument: null as unknown,
    };
    const other = { ...target };
    body.children = [target, other];
    html.children = [body];
    const path = "html > body > div:nth-of-type(1)";
    const document = {
      querySelectorAll: (selector: string) => (selector === path ? [target] : [target, other]),
    };
    target.ownerDocument = document;
    cdp.send.mockImplementation(
      async (_wc: WebContents, method: string, params?: Record<string, unknown>) => {
        if (method === "DOM.resolveNode") return { object: { objectId: "node" } };
        if (method === "Runtime.callFunctionOn") {
          const fn = runInNewContext(`(${params?.functionDeclaration})`, {
            document,
            CSS: { escape: (value: string) => value },
          });
          const args = params?.arguments as Array<{ value: string }>;
          return { result: { value: fn.call(target, args[0].value) } };
        }
        if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame" } } };
        if (method === "CSS.createStyleSheet") return { styleSheetId: "sheet" };
        return {};
      },
    );
    await expect(applyStylePatch(wc, 1, "#duplicate", red)).rejects.toThrow("selector");
    await expect(applyStylePatch(wc, 1, "*", red)).rejects.toThrow("selector");
    expect(cdp.send).not.toHaveBeenCalledWith(wc, "CSS.setStyleSheetText", expect.anything());
    expect((await applyStylePatch(wc, 1, "", red)).selector).toBe(path);
  });
});
