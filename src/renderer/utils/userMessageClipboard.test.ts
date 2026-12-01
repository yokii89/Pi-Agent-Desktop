import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserMessageImage } from "./imageAttach";
import {
  copyUserMessage,
  messageImageFile,
  userMessageClipboardHtml,
} from "./userMessageClipboard";
import { parseUserMessageSegments } from "./userMessageSegments";

const png: UserMessageImage = {
  src: "data:image/png;base64,AQID",
  mimeType: "image/png",
  name: '示例 <图> & "截图".png',
};
const gif: UserMessageImage = {
  src: "data:image/gif;base64,R0lGODlh",
  mimeType: "image/gif",
  name: "animated.gif",
};

class TestClipboardItem {
  constructor(readonly data: Record<string, Blob | Promise<Blob>>) {}
}

describe("user message clipboard", () => {
  const write = vi.fn<(items: TestClipboardItem[]) => Promise<void>>();
  const writeText = vi.fn<(text: string) => Promise<void>>();

  beforeEach(() => {
    vi.clearAllMocks();
    write.mockResolvedValue(undefined);
    writeText.mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { write, writeText } });
    vi.stubGlobal("ClipboardItem", TestClipboardItem);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function formats(): Promise<Record<string, Blob>> {
    const [items] = write.mock.calls[0];
    expect(items).toHaveLength(1);
    const entries = await Promise.all(
      Object.entries(items[0].data).map(async ([type, blob]) => [type, await blob] as const),
    );
    return Object.fromEntries(entries);
  }

  it("keeps text-only copy readable with quotes and file references", async () => {
    await copyUserMessage(
      parseUserMessageSegments("【计划模式】机器指令\n\n> 引用\n\n看看\n\n引用路径：\n- D:/a.ts"),
    );
    expect(writeText).toHaveBeenCalledExactlyOnceWith("> 引用\n\n看看\n\n@a.ts");
    expect(write).not.toHaveBeenCalled();
  });

  it("copies text and every original image in one clipboard item", async () => {
    await copyUserMessage(parseUserMessageSegments("看图\n第二行"), [png, gif, png]);
    const data = await formats();
    expect(Object.keys(data)).toEqual(["text/plain", "text/html", "image/png"]);
    expect(await data["text/plain"].text()).toBe("看图\n第二行");
    const html = await data["text/html"].text();
    expect(html.match(/<img /g)).toHaveLength(3);
    expect(html).toContain(png.src);
    expect(html).toContain(gif.src);
    expect(html.indexOf(png.src)).toBeLessThan(html.indexOf(gif.src));
    expect(html).toContain("看图\n第二行");
    expect(new Uint8Array(await data["image/png"].arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies image-only messages with an image format and empty rich-text body", async () => {
    await copyUserMessage([], [png, png]);
    const data = await formats();
    expect(data["image/png"].type).toBe("image/png");
    expect(await data["text/plain"].text()).toBe("[图片 ×2]");
    expect(await data["text/html"].text()).toContain('style="white-space: pre-wrap"></div>');
  });

  it("escapes message text and image names instead of injecting markup", () => {
    const html = userMessageClipboardHtml("<script>alert(\"x\")</script> & 'quoted'", [png]);
    expect(html).not.toContain("<script>");
    expect(html).toContain(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;quoted&#39;",
    );
    expect(html).toContain("示例 &lt;图&gt; &amp; &quot;截图&quot;.png");
  });

  it("restores original bytes, MIME types and names", async () => {
    const file = messageImageFile(gif.src, gif.name ?? "");
    expect(file.name).toBe("animated.gif");
    expect(file.type).toBe("image/gif");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(
      new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]),
    );
    expect(messageImageFile("data:IMAGE/JPEG;base64,AQID", "a.jpg").type).toBe("image/jpeg");
    expect(messageImageFile("data:image/png;base64,AQ\nID", "a.png").size).toBe(3);
  });

  it.each([
    "https://example.com/image.png",
    "file:///D:/secret.png",
    "data:image/svg+xml;base64,AQID",
    "data:text/html;base64,AQID",
    "data:image/png;base64,",
    "data:image/png;base64,!!!",
  ])("rejects unsupported or external image sources: %s", async (src) => {
    expect(() => messageImageFile(src, "image")).toThrow("INVALID_MESSAGE_IMAGE");
    await expect(copyUserMessage([], [{ ...png, src }])).rejects.toThrow("INVALID_MESSAGE_IMAGE");
    expect(write).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("reports clipboard failures without silently falling back to text", async () => {
    write.mockRejectedValueOnce(new Error("clipboard unavailable"));
    await expect(copyUserMessage(parseUserMessageSegments("看图"), [png])).rejects.toThrow(
      "clipboard unavailable",
    );
    expect(writeText).not.toHaveBeenCalled();
  });

  it("encodes a non-PNG first image as PNG and releases the decoded bitmap", async () => {
    const bitmap = { width: 20, height: 10, close: vi.fn() };
    const drawImage = vi.fn();
    const result = new Blob([new Uint8Array([4, 5, 6])], { type: "image/png" });
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage })),
      toBlob: vi.fn((callback: BlobCallback) => callback(result)),
    };
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
    vi.stubGlobal("document", { createElement: vi.fn(() => canvas) });
    await copyUserMessage([], [gif, png]);
    const data = await formats();
    expect(data["image/png"]).toBe(result);
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
    expect(canvas.width).toBe(20);
    expect(canvas.height).toBe(10);
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(await data["text/html"].text()).toContain(gif.src);
  });

  it("releases the bitmap if PNG encoding fails", async () => {
    const bitmap = { width: 1, height: 1, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
    vi.stubGlobal("document", {
      createElement: () => ({
        getContext: () => ({ drawImage: vi.fn() }),
        toBlob: (callback: BlobCallback) => callback(null),
      }),
    });
    // The native API resolves image promises before committing the clipboard item.
    write.mockImplementationOnce(async (items) => {
      await items[0].data["image/png"];
    });
    await expect(copyUserMessage([], [gif])).rejects.toThrow("IMAGE_PNG_ENCODING_FAILED");
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(writeText).not.toHaveBeenCalled();
  });
});
