import { afterEach, describe, expect, it, vi } from "vitest";
import { getI18nLocale, setI18nLocale } from "../../shared/i18n";
import {
  type ComposerImageAttachment,
  detectImageMime,
  imagesFromMessageContent,
  isSupportedPromptMime,
  loadComposerImage,
  MAX_IMAGE_BYTES,
  piImageFromDisplay,
  toDataUrl,
  toPiImageContent,
} from "./imageAttach";

function bytes(...values: number[]): Uint8Array {
  return new Uint8Array(values);
}

const PNG_MAGIC = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG_MAGIC = bytes(0xff, 0xd8, 0xff, 0xe0);
const GIF_MAGIC = bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);
const WEBP_MAGIC = bytes(0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50);
const BMP_MAGIC = bytes(0x42, 0x4d, 0x00, 0x00);

function mockImageDecode(width: number, height: number) {
  const close = vi.fn();
  const decode = vi.fn().mockResolvedValue({ width, height, close });
  vi.stubGlobal("createImageBitmap", decode);
  return { close, decode };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each([
  { format: "GIF", mimeType: "image/gif", magic: GIF_MAGIC },
  { format: "WebP", mimeType: "image/webp", magic: WEBP_MAGIC },
])("loadComposerImage $format", ({ mimeType, magic }) => {
  it.each([
    { width: 2001, height: 1000 },
    { width: 3840, height: 2160 },
    { width: 8000, height: 4000 },
    { width: 4000, height: 8000 },
  ])("preserves original bytes at $width × $height", async ({ width, height }) => {
    const { close } = mockImageDecode(width, height);
    const result = await loadComposerImage(new Blob([Uint8Array.from(magic)]), "original");
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    const data = Buffer.from(magic).toString("base64");
    expect(result.attachment).toMatchObject({
      mimeType,
      width,
      height,
      byteLength: magic.length,
      data,
      previewUrl: `data:${mimeType};base64,${data}`,
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    { locale: "zh-CN", width: 8001, height: 4000 },
    { locale: "en-US", width: 4000, height: 8001 },
  ] as const)("reports the actual limit in $locale", async ({ locale, width, height }) => {
    const previousLocale = getI18nLocale();
    try {
      setI18nLocale(locale);
      const { close } = mockImageDecode(width, height);
      const result = await loadComposerImage(new Blob([Uint8Array.from(magic)]));
      expect(result).toEqual({ ok: false, message: expect.stringContaining("8000") });
      expect(close).toHaveBeenCalledOnce();
    } finally {
      setI18nLocale(previousLocale);
    }
  });

  it("rejects oversized files before decoding", async () => {
    const { decode } = mockImageDecode(3840, 2160);
    const raw = new Uint8Array(MAX_IMAGE_BYTES + 1);
    raw.set(magic);
    const result = await loadComposerImage(new Blob([raw]));
    expect(result.ok).toBe(false);
    expect(decode).not.toHaveBeenCalled();
  });
});

describe("loadComposerImage static images", () => {
  it("continues to scale large PNG images to the existing target", async () => {
    const { close } = mockImageDecode(3840, 2160);
    const drawImage = vi.fn();
    const output = new Blob([Uint8Array.from(PNG_MAGIC)], { type: "image/png" });
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage }),
      toBlob: (callback: BlobCallback) => callback(output),
    };
    vi.stubGlobal("document", { createElement: () => canvas });
    const result = await loadComposerImage(output);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);
    expect(result.attachment).toMatchObject({
      mimeType: "image/png",
      width: 2000,
      height: 1125,
    });
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2000, 1125);
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("detectImageMime", () => {
  it("sniffs png / jpeg / gif / webp / bmp by magic", () => {
    expect(detectImageMime(PNG_MAGIC)).toBe("image/png");
    expect(detectImageMime(JPEG_MAGIC)).toBe("image/jpeg");
    expect(detectImageMime(GIF_MAGIC)).toBe("image/gif");
    expect(detectImageMime(WEBP_MAGIC)).toBe("image/webp");
    expect(detectImageMime(BMP_MAGIC)).toBe("image/bmp");
  });

  it("returns null for non-images and short buffers", () => {
    expect(detectImageMime(bytes(0x00, 0x01, 0x02, 0x03))).toBeNull();
    expect(detectImageMime(bytes(0x89))).toBeNull();
  });
});

describe("isSupportedPromptMime", () => {
  it("accepts provider-safe mime and rejects others", () => {
    expect(isSupportedPromptMime("image/png")).toBe(true);
    expect(isSupportedPromptMime("image/jpeg")).toBe(true);
    expect(isSupportedPromptMime("image/jpg")).toBe(false);
    expect(isSupportedPromptMime("image/bmp")).toBe(false);
    expect(isSupportedPromptMime("image/svg+xml")).toBe(false);
  });
});

describe("ImageContent mapping", () => {
  const attachment: ComposerImageAttachment = {
    id: "1",
    name: "a.png",
    mimeType: "image/png",
    width: 10,
    height: 10,
    byteLength: 3,
    previewUrl: toDataUrl("image/png", "AAAA"),
    data: "AAAA",
  };

  it("maps attachment to pi ImageContent without data: prefix", () => {
    expect(toPiImageContent(attachment)).toEqual({
      type: "image",
      data: "AAAA",
      mimeType: "image/png",
    });
  });

  it("round-trips display image back to ImageContent", () => {
    expect(
      piImageFromDisplay({ src: toDataUrl("image/png", "AAAA"), mimeType: "image/png" }),
    ).toEqual({
      type: "image",
      data: "AAAA",
      mimeType: "image/png",
    });
  });
});

describe("imagesFromMessageContent", () => {
  it("extracts image blocks from user content array", () => {
    const images = imagesFromMessageContent([
      { type: "text", text: "看图" },
      { type: "image", data: "AAAA", mimeType: "image/png" },
    ]);
    expect(images).toEqual([{ src: "data:image/png;base64,AAAA", mimeType: "image/png" }]);
  });

  it("ignores non-image blocks and malformed nodes", () => {
    expect(
      imagesFromMessageContent([
        { type: "text", text: "hi" },
        { type: "image", data: 1 },
        null,
        "nope",
      ]),
    ).toEqual([]);
  });
});
