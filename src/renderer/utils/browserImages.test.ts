import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserContextItem } from "../services/browserService";
import { prepareBrowserImages } from "./browserImages";
import { loadComposerImage } from "./imageAttach";

vi.mock("./imageAttach", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./imageAttach")>()),
  loadComposerImage: vi.fn(),
}));

const item: BrowserContextItem = {
  id: "review",
  kind: "element",
  url: "http://localhost/page",
  at: 1,
  tag: "button",
  selector: ".button",
  label: "button",
  outerHTML: "",
  textSummary: "",
  a11y: null,
  rect: null,
  viewport: { width: 3840, height: 2160 },
  styles: "",
  screenshot: { base64: "QUJD", path: "capture.png" },
  attached: true,
  stale: false,
};

beforeEach(() => {
  vi.mocked(loadComposerImage).mockReset();
});

describe("browser image preparation", () => {
  it("uses normalized bytes and image metadata while retaining the original screenshot path and page viewport", async () => {
    vi.mocked(loadComposerImage).mockResolvedValue({
      ok: true,
      attachment: {
        id: "normalized",
        name: "button.png",
        mimeType: "image/png",
        width: 2000,
        height: 1125,
        byteLength: 3,
        data: "U01BTEw=",
        previewUrl: "data:image/png;base64,U01BTEw=",
      },
    });
    const textOnly = { ...item, id: "text", screenshot: null };
    const result = await prepareBrowserImages([textOnly, item]);
    expect(result).toMatchObject({
      ok: true,
      items: [textOnly, { ...item, screenshot: { base64: "U01BTEw=", path: "capture.png" } }],
      images: [{ type: "image", data: "U01BTEw=", mimeType: "image/png" }],
      displayImages: [
        { src: "data:image/png;base64,U01BTEw=", mimeType: "image/png", name: "button.png" },
      ],
    });
    const [blob, name] = vi.mocked(loadComposerImage).mock.calls[0];
    expect(await blob.text()).toBe("ABC");
    expect(name).toBe("button.png");
    expect(item.screenshot?.base64).toBe("QUJD");
  });

  it("returns the decoder's size-budget failure without mutating draft evidence", async () => {
    vi.mocked(loadComposerImage).mockResolvedValue({ ok: false, message: "over budget" });
    expect(await prepareBrowserImages([item])).toEqual({ ok: false, message: "over budget" });
    expect(item.screenshot?.base64).toBe("QUJD");
  });

  it("turns malformed base64 and decoder exceptions into recoverable failures", async () => {
    expect(
      await prepareBrowserImages([{ ...item, screenshot: { base64: "!invalid", path: "a" } }]),
    ).toMatchObject({ ok: false });
    vi.mocked(loadComposerImage).mockRejectedValue(new Error("canvas"));
    expect(await prepareBrowserImages([item])).toMatchObject({ ok: false });
  });

  it("does not invoke a decoder for text-only browser references", async () => {
    const textOnly = { ...item, screenshot: null };
    expect(await prepareBrowserImages([textOnly])).toEqual({
      ok: true,
      items: [textOnly],
      images: [],
      displayImages: [],
    });
    expect(loadComposerImage).not.toHaveBeenCalled();
  });
});
