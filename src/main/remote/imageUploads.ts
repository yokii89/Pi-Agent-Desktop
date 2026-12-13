import { createHash } from "node:crypto";
import {
  base64ByteLength,
  fail,
  type PromptImage,
  parseImageReferences,
  parsePromptImages,
  parseRemoteImageUploadPayload,
  REMOTE_IMAGE_BYTES,
  type RemoteImage,
  type RemoteImageUploadResult,
  type RoutingContext,
} from "../../shared/remote";

const EXPIRE_MS = 5 * 60_000;
const GRANT_BYTES = 8 * 1024 * 1024;
const TOTAL_BYTES = 32 * 1024 * 1024;
const ENTRY_BYTES = 8 * 1024;
const MAX_ENTRIES = 128;
interface Upload {
  scope: string;
  grant: string;
  uploadId: string;
  mimeType: "image/jpeg" | "image/png";
  data: Buffer;
  offset: number;
  expires: number;
  image: RemoteImage | null;
}

/** Bounded, memory-only uploads. A one-byte ASCII buffer avoids retaining UTF-16 base64 strings. */
export class RemoteImageUploads {
  private readonly uploads = new Map<string, Upload>();
  constructor(private readonly now = Date.now) {}
  clear(): void {
    this.uploads.clear();
  }
  private prune(): void {
    for (const [key, upload] of this.uploads)
      if (this.now() >= upload.expires) this.uploads.delete(key);
  }
  private grantKey(context: RoutingContext): string {
    return JSON.stringify([
      context.relayInstanceId,
      context.desktopId,
      context.deviceId,
      context.grantId,
      context.grantVersion,
    ]);
  }
  private scope(context: RoutingContext, sessionId: string, projectId: string): string {
    return JSON.stringify([this.grantKey(context), sessionId, projectId]);
  }
  /** The caller must verify the current grant and actual session/project immediately before use. */
  put(context: RoutingContext, projectId: string, value: unknown): RemoteImageUploadResult {
    this.prune();
    const p = parseRemoteImageUploadPayload(value);
    const scope = this.scope(context, p.sessionId, projectId);
    const key = JSON.stringify([scope, p.uploadId]);
    let upload = this.uploads.get(key);
    if (!upload) {
      if (p.offset !== 0) return fail("IMAGE_UPLOAD_CONFLICT");
      const grant = this.grantKey(context);
      let total = p.length + ENTRY_BYTES;
      let grantBytes = total;
      for (const entry of this.uploads.values()) {
        const cost = entry.data.length + ENTRY_BYTES;
        total += cost;
        if (entry.grant === grant) grantBytes += cost;
      }
      if (total > TOTAL_BYTES || grantBytes > GRANT_BYTES || this.uploads.size >= MAX_ENTRIES)
        return fail("BUSY");
      upload = {
        scope,
        grant,
        uploadId: p.uploadId,
        mimeType: p.mimeType,
        data: Buffer.alloc(p.length),
        offset: 0,
        expires: this.now() + EXPIRE_MS,
        image: null,
      };
      this.uploads.set(key, upload);
    }
    if (
      upload.mimeType !== p.mimeType ||
      upload.data.length !== p.length ||
      p.offset > upload.offset
    )
      return fail("IMAGE_UPLOAD_CONFLICT");
    const end = p.offset + p.data.length;
    if (p.offset < upload.offset) {
      if (end > upload.offset || upload.data.toString("ascii", p.offset, end) !== p.data)
        return fail("IMAGE_UPLOAD_CONFLICT");
      return { offset: upload.offset, image: upload.image ? { ...upload.image } : null };
    }
    if (upload.image) return fail("IMAGE_UPLOAD_CONFLICT");
    upload.data.write(p.data, p.offset, "ascii");
    upload.offset = end;
    if (end === p.length) {
      try {
        const encoded = upload.data.toString("ascii");
        const bytes = base64ByteLength(encoded, REMOTE_IMAGE_BYTES);
        const decoded = Buffer.from(encoded, "base64");
        if (decoded.length !== bytes) fail("INVALID_IMAGE");
        validateImage(decoded, upload.mimeType);
        upload.image = {
          id: createHash("sha256").update(decoded).digest("hex"),
          mimeType: upload.mimeType,
          bytes,
        };
      } catch (cause) {
        this.uploads.delete(key);
        throw cause;
      }
    }
    return { offset: upload.offset, image: upload.image ? { ...upload.image } : null };
  }
  /** Resolve inside the operation ledger action, so retries work after uploads expire. */
  resolve(
    context: RoutingContext,
    sessionId: string,
    projectId: string,
    value: unknown,
  ): PromptImage[] {
    this.prune();
    const refs = parseImageReferences(value);
    const scope = this.scope(context, sessionId, projectId);
    const images = refs.map((imageId): PromptImage => {
      const upload = [...this.uploads.values()].find(
        (entry) => entry.scope === scope && entry.image?.id === imageId,
      );
      if (!upload) return fail("IMAGE_UNAVAILABLE");
      return { type: "image", mimeType: upload.mimeType, data: upload.data.toString("ascii") };
    });
    return parsePromptImages(images);
  }
}
function dimensions(width: number, height: number): void {
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16_777_216)
    fail("INVALID_IMAGE");
}
/** Only sniff supported binary structures; image bytes are never trusted from a MIME label. */
function validateImage(data: Buffer, mime: string): void {
  if (mime === "image/png") {
    if (
      data.length < 45 ||
      data.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
      data.readUInt32BE(8) !== 13 ||
      data.toString("ascii", 12, 16) !== "IHDR"
    )
      fail("INVALID_IMAGE");
    dimensions(data.readUInt32BE(16), data.readUInt32BE(20));
    if (
      ![1, 2, 4, 8, 16].includes(data[24]) ||
      ![0, 2, 3, 4, 6].includes(data[25]) ||
      data[26] !== 0 ||
      data[27] !== 0 ||
      data[28] > 1
    )
      fail("INVALID_IMAGE");
    let offset = 8;
    let imageData = false;
    while (offset + 12 <= data.length) {
      const size = data.readUInt32BE(offset);
      const type = data.toString("ascii", offset + 4, offset + 8);
      if (size > data.length - offset - 12) fail("INVALID_IMAGE");
      if (type === "IDAT" && size > 0) imageData = true;
      offset += size + 12;
      if (type === "IEND") {
        if (size !== 0 || offset !== data.length || !imageData) fail("INVALID_IMAGE");
        return;
      }
    }
    fail("INVALID_IMAGE");
  }
  if (
    data.length < 12 ||
    data[0] !== 0xff ||
    data[1] !== 0xd8 ||
    data[data.length - 2] !== 0xff ||
    data[data.length - 1] !== 0xd9
  )
    fail("INVALID_IMAGE");
  let offset = 2;
  let frame = false;
  while (offset < data.length - 2) {
    if (data[offset++] !== 0xff) fail("INVALID_IMAGE");
    while (data[offset] === 0xff) offset++;
    const marker = data[offset++];
    if (marker === 0 || marker === 0xd8 || marker === 0xd9) fail("INVALID_IMAGE");
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > data.length) fail("INVALID_IMAGE");
    const size = data.readUInt16BE(offset);
    if (size < 2 || offset + size > data.length - 2) fail("INVALID_IMAGE");
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      if (size < 8 || data[offset + 2] !== 8) fail("INVALID_IMAGE");
      dimensions(data.readUInt16BE(offset + 5), data.readUInt16BE(offset + 3));
      const components = data[offset + 7];
      if (![1, 3, 4].includes(components) || size !== 8 + 3 * components) fail("INVALID_IMAGE");
      frame = true;
    }
    if (marker === 0xda) {
      if (!frame || size < 6 || offset + size >= data.length - 2) fail("INVALID_IMAGE");
      return;
    }
    offset += size;
  }
  fail("INVALID_IMAGE");
}
