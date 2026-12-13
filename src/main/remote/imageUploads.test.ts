import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { IMAGE_CHUNK_CHARS, type RoutingContext } from "../../shared/remote";
import { RemoteImageUploads } from "./imageUploads";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMioAAAAASUVORK5CYII=";
const context: RoutingContext = {
  relayInstanceId: "r",
  desktopId: "d",
  deviceId: "m",
  grantId: "g",
  grantVersion: 1,
  connectionGeneration: 1,
  accessExpiresAt: new Date(1e12).toISOString(),
};
function payload(data = png, overrides: Record<string, unknown> = {}) {
  return {
    sessionId: "s",
    uploadId: "u",
    mimeType: "image/png",
    length: data.length,
    offset: 0,
    data,
    ...overrides,
  };
}
function largePng(size = 40_000): string {
  const original = Buffer.from(png, "base64");
  const chunk = Buffer.alloc(size + 12);
  chunk.writeUInt32BE(size);
  chunk.write("tEXt", 4, "ascii");
  return Buffer.concat([original.subarray(0, 33), chunk, original.subarray(33)]).toString("base64");
}

describe("remote image upload store", () => {
  it("confirms exact repeated chunks and publishes an immutable content hash after completion", () => {
    const store = new RemoteImageUploads();
    const encoded = largePng();
    const first = payload(encoded.slice(0, IMAGE_CHUNK_CHARS), { length: encoded.length });
    expect(store.put(context, "p", first)).toEqual({ offset: IMAGE_CHUNK_CHARS, image: null });
    expect(store.put(context, "p", first)).toEqual({ offset: IMAGE_CHUNK_CHARS, image: null });
    expect(() => store.put(context, "p", { ...first, data: `AAAA${first.data.slice(4)}` })).toThrow(
      "IMAGE_UPLOAD_CONFLICT",
    );
    expect(() => store.put(context, "p", { ...first, offset: IMAGE_CHUNK_CHARS + 4 })).toThrow();
    const final = payload(encoded.slice(IMAGE_CHUNK_CHARS), {
      length: encoded.length,
      offset: IMAGE_CHUNK_CHARS,
    });
    const complete = store.put(context, "p", final);
    expect(complete).toEqual({
      offset: encoded.length,
      image: {
        mimeType: "image/png",
        bytes: Buffer.from(encoded, "base64").length,
        id: createHash("sha256").update(Buffer.from(encoded, "base64")).digest("hex"),
      },
    });
    expect(store.put(context, "p", final)).toEqual(complete);
    expect(store.put(context, "p", first)).toEqual(complete);
    expect(() => store.put(context, "p", { ...first, mimeType: "image/jpeg" })).toThrow(
      "IMAGE_UPLOAD_CONFLICT",
    );
    expect(store.resolve(context, "s", "p", [complete.image?.id])).toEqual([
      { type: "image", mimeType: "image/png", data: encoded },
    ]);
  });
  it("isolates references by session, project, device, grant and grant version", () => {
    const store = new RemoteImageUploads();
    const image = store.put(context, "p", payload()).image;
    expect(image).not.toBeNull();
    expect(() => store.resolve(context, "other", "p", [image?.id])).toThrow("IMAGE_UNAVAILABLE");
    expect(() => store.resolve(context, "s", "other", [image?.id])).toThrow("IMAGE_UNAVAILABLE");
    for (const changed of [
      { deviceId: "other" },
      { grantId: "other" },
      { grantVersion: 2 },
      { desktopId: "other" },
      { relayInstanceId: "other" },
    ])
      expect(() => store.resolve({ ...context, ...changed }, "s", "p", [image?.id])).toThrow(
        "IMAGE_UNAVAILABLE",
      );
    expect(
      store.resolve({ ...context, connectionGeneration: 2 }, "s", "p", [image?.id]),
    ).toHaveLength(1);
  });
  it("expires incomplete and completed uploads five minutes after creation, even when retried", () => {
    let now = 0;
    const store = new RemoteImageUploads(() => now);
    const image = store.put(context, "p", payload()).image;
    const encoded = largePng();
    const first = payload(encoded.slice(0, IMAGE_CHUNK_CHARS), {
      uploadId: "partial",
      length: encoded.length,
    });
    store.put(context, "p", first);
    now = 299_999;
    store.put(context, "p", payload());
    expect(store.resolve(context, "s", "p", [image?.id])).toHaveLength(1);
    now++;
    expect(() => store.resolve(context, "s", "p", [image?.id])).toThrow("IMAGE_UNAVAILABLE");
    expect(() =>
      store.put(
        context,
        "p",
        payload(encoded.slice(IMAGE_CHUNK_CHARS), {
          uploadId: "partial",
          length: encoded.length,
          offset: IMAGE_CHUNK_CHARS,
        }),
      ),
    ).toThrow("IMAGE_UPLOAD_CONFLICT");
  });
  it("checks bytes, binary signatures and dimensions rather than trusting MIME", () => {
    const store = new RemoteImageUploads();
    expect(() => store.put(context, "p", payload(png, { mimeType: "image/jpeg" }))).toThrow(
      "INVALID_IMAGE",
    );
    const binary = Buffer.from(png, "base64");
    binary.writeUInt32BE(100_000, 16);
    expect(() => store.put(context, "p", payload(binary.toString("base64")))).toThrow(
      "INVALID_IMAGE",
    );
    expect(() =>
      store.put(context, "p", payload(Buffer.from("not an image").toString("base64"))),
    ).toThrow("INVALID_IMAGE");
    expect(() =>
      store.put(context, "p", payload(png, { length: png.length + 4, data: png })),
    ).toThrow("INVALID_IMAGE");
    expect(store.put(context, "p", payload()).image?.mimeType).toBe("image/png");
  });
  it("allows JPEG frames with valid dimensions and a scan, rejecting mismatched signatures", () => {
    const data = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63,
      0, 1, 0xff, 0xd9,
    ]);
    const store = new RemoteImageUploads();
    expect(
      store.put(context, "p", payload(data.toString("base64"), { mimeType: "image/jpeg" })).image
        ?.bytes,
    ).toBe(data.length);
    data.writeUInt16BE(0, 9);
    expect(() =>
      store.put(
        context,
        "p",
        payload(data.toString("base64"), {
          uploadId: "bad",
          mimeType: "image/jpeg",
        }),
      ),
    ).toThrow("INVALID_IMAGE");
  });
  it("bounds per-grant reservations including base64, and releases them on clear", () => {
    const store = new RemoteImageUploads();
    const length = Math.ceil((512 * 1024) / 3) * 4;
    const p = payload("AAAA", { length });
    for (let index = 0; index < 11; index++)
      store.put(context, "p", { ...p, uploadId: `u${index}` });
    expect(() => store.put(context, "p", { ...p, uploadId: "overflow" })).toThrow("BUSY");
    store.put({ ...context, grantId: "separate" }, "p", p);
    store.clear();
    expect(() => store.put(context, "p", p)).not.toThrow();
  });
});
