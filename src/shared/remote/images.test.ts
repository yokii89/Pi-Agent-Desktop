import { describe, expect, it } from "vitest";
import { MAX_FRAME_BYTES, parseRequestFrame, parseServerFrame } from "./business";
import {
  base64ByteLength,
  HISTORY_IMAGE_BYTES,
  IMAGE_CHUNK_CHARS,
  parseImageReferences,
  parsePromptImages,
  parseRemoteImage,
  parseRemoteImageCapabilities,
  parseRemoteImageReadPayload,
  parseRemoteImageReadResult,
  parseRemoteImages,
  parseRemoteImageUploadPayload,
  parseRemoteImageUploadResult,
  REMOTE_IMAGE_BYTES,
  REMOTE_IMAGE_CAPABILITIES,
  REMOTE_IMAGE_LIMIT,
  REMOTE_IMAGES_BYTES,
} from "./images";

const image = { id: "a".repeat(64), mimeType: "image/png", bytes: 1 };

describe("remote image contracts", () => {
  it("keeps upload budgets and explicit capabilities version fixed", () => {
    expect([
      REMOTE_IMAGE_LIMIT,
      REMOTE_IMAGE_BYTES,
      REMOTE_IMAGES_BYTES,
      IMAGE_CHUNK_CHARS,
      HISTORY_IMAGE_BYTES,
    ]).toEqual([8, 524288, 4194304, 32768, 6291456]);
    expect(parseRemoteImageCapabilities(REMOTE_IMAGE_CAPABILITIES)).toEqual(
      REMOTE_IMAGE_CAPABILITIES,
    );
    expect(() =>
      parseRemoteImageCapabilities({ ...REMOTE_IMAGE_CAPABILITIES, version: 2 }),
    ).toThrow();
    expect(() =>
      parseRemoteImageCapabilities({ ...REMOTE_IMAGE_CAPABILITIES, chunkChars: 65536 }),
    ).toThrow();
  });
  it.each(["AA==", "AAA=", "AAAA", "/w==", "//8="])("accepts canonical base64 %s", (data) => {
    expect(base64ByteLength(data)).toBe(Buffer.from(data, "base64").length);
  });
  it.each([
    "",
    "A",
    "AA",
    "AAA",
    "AAAA=",
    "AB==",
    "AAB=",
    "====",
    "AA===",
    "AA==\n",
    "data:image/png;base64,AA==",
    "AA-_",
    "AA==AAAA",
    "éAAA",
    "AAAAAAA\n",
    "AAAAAAA\r",
    "AAAAAAA\u2028",
  ])("rejects invalid base64 %s", (data) => {
    expect(() => base64ByteLength(data)).toThrow();
  });
  it("validates exact descriptors, ids, supported historical MIME types and budgets", () => {
    for (const mimeType of ["image/jpeg", "image/png", "image/gif", "image/webp"])
      expect(parseRemoteImage({ ...image, mimeType, bytes: HISTORY_IMAGE_BYTES }).mimeType).toBe(
        mimeType,
      );
    for (const invalid of [
      { ...image, id: `${image.id}\n` },
      { ...image, id: "A".repeat(64) },
      { ...image, id: "a".repeat(63) },
      { ...image, mimeType: "image/svg+xml" },
      { ...image, bytes: 0 },
      { ...image, bytes: 1.2 },
      { ...image, bytes: HISTORY_IMAGE_BYTES + 1 },
      { ...image, data: "AA==" },
    ])
      expect(() => parseRemoteImage(invalid)).toThrow();
    expect(() => parseRemoteImages([])).toThrow();
    expect(() => parseRemoteImages(new Array(1))).toThrow();
    expect(() => parseImageReferences(new Array(1))).toThrow();
    expect(() => parsePromptImages(new Array(1))).toThrow();
    expect(() => parseRemoteImages(Array(9).fill(image))).toThrow();
    expect(() => parseRemoteImages([{ ...image, bytes: HISTORY_IMAGE_BYTES }, image])).toThrow();
    expect(parseRemoteImages([image])).toEqual([image]);
  });
  it("validates prompt count, nonempty data, per-image bytes and total bytes", () => {
    const prompt = { type: "image", mimeType: "image/png", data: "AAAA" };
    expect(parsePromptImages([prompt])).toEqual([prompt]);
    for (const value of [
      [],
      Array(9).fill(prompt),
      [{ ...prompt, data: "" }],
      [{ ...prompt, type: "text" }],
    ])
      expect(() => parsePromptImages(value)).toThrow();
    expect(() => parsePromptImages([prompt], 2)).toThrow();
    expect(() => parsePromptImages([prompt, prompt], 3, 5)).toThrow();
    expect(() => parseImageReferences([])).toThrow();
    expect(parseImageReferences([image.id])).toEqual([image.id]);
  });
  it("checks quartet alignment, final padding, supported upload MIME and strict DTO shapes", () => {
    const p = {
      sessionId: "s",
      uploadId: "u",
      mimeType: "image/png",
      length: 8,
      offset: 0,
      data: "AAAA",
    };
    expect(parseRemoteImageUploadPayload(p)).toEqual(p);
    for (const invalid of [
      { ...p, length: 0 },
      { ...p, offset: 1 },
      { ...p, offset: 8 },
      { ...p, data: "AA==" },
      { ...p, mimeType: "image/gif" },
      { ...p, data: "A".repeat(IMAGE_CHUNK_CHARS + 4) },
      { ...p, length: Math.ceil(REMOTE_IMAGE_BYTES / 3) * 4 + 4 },
    ])
      expect(() => parseRemoteImageUploadPayload(invalid)).toThrow();
    expect(parseRemoteImageUploadResult({ offset: 4, image })).toEqual({ offset: 4, image });
    expect(() => parseRemoteImageUploadResult({ offset: 8, image })).toThrow();
    expect(
      parseRemoteImageReadPayload({ sessionId: "s", imageId: image.id, offset: 0 }).offset,
    ).toBe(0);
  });
  it("bounds chunks within the original 64 KiB business frame and checks read continuation", () => {
    const data = "AAAA".repeat(IMAGE_CHUNK_CHARS / 4);
    const chunk = {
      image: { ...image, bytes: (data.length / 4) * 3 + 1 },
      offset: 0,
      data,
      nextOffset: data.length,
    };
    expect(parseRemoteImageReadResult(chunk)).toEqual(chunk);
    const raw = JSON.stringify({
      version: 1,
      type: "response",
      id: "r",
      status: "completed",
      data: chunk,
    });
    expect(raw.length).toBeLessThan(MAX_FRAME_BYTES);
    expect(parseServerFrame(raw).type).toBe("response");
    expect(
      parseRequestFrame(
        JSON.stringify({
          version: 1,
          type: "request",
          id: "r",
          command: "sessions.images.upload",
          payload: {
            sessionId: "s",
            uploadId: "u",
            mimeType: "image/png",
            length: data.length,
            offset: 0,
            data,
          },
        }),
      ).command,
    ).toBe("sessions.images.upload");
    expect(
      parseRemoteImageReadResult({ image, offset: 0, data: "AA==", nextOffset: null }).nextOffset,
    ).toBeNull();
    for (const invalid of [
      { ...chunk, nextOffset: null },
      { ...chunk, nextOffset: data.length + 4 },
      { image, offset: 0, data: "AAA=", nextOffset: null },
      { ...chunk, data: "AA==" },
      { ...chunk, offset: 1 },
    ])
      expect(() => parseRemoteImageReadResult(invalid)).toThrow();
  });
});
