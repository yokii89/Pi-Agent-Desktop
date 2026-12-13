import { exact, fail, id } from "./contract";

export const REMOTE_IMAGE_LIMIT = 8;
export const REMOTE_IMAGE_BYTES = 512 * 1024;
export const REMOTE_IMAGES_BYTES = 4 * 1024 * 1024;
export const IMAGE_CHUNK_CHARS = 32 * 1024;
export const HISTORY_IMAGE_BYTES = 6 * 1024 * 1024;

export interface RemoteImage {
  id: string;
  mimeType: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
  bytes: number;
}
export interface PromptImage {
  type: "image";
  mimeType: string;
  data: string;
}
export interface RemoteImageCapabilities {
  version: 1;
  maxImages: typeof REMOTE_IMAGE_LIMIT;
  maxImageBytes: typeof REMOTE_IMAGE_BYTES;
  maxTotalBytes: typeof REMOTE_IMAGES_BYTES;
  chunkChars: typeof IMAGE_CHUNK_CHARS;
}
export interface RemoteImageUploadPayload {
  sessionId: string;
  uploadId: string;
  mimeType: "image/jpeg" | "image/png";
  length: number;
  offset: number;
  data: string;
}
export interface RemoteImageUploadResult {
  offset: number;
  image: RemoteImage | null;
}
export interface RemoteImageReadPayload {
  sessionId: string;
  imageId: string;
  offset: number;
}
export interface RemoteImageReadResult {
  image: RemoteImage;
  offset: number;
  data: string;
  nextOffset: number | null;
}

export const REMOTE_IMAGE_CAPABILITIES: Readonly<RemoteImageCapabilities> = Object.freeze({
  version: 1,
  maxImages: REMOTE_IMAGE_LIMIT,
  maxImageBytes: REMOTE_IMAGE_BYTES,
  maxTotalBytes: REMOTE_IMAGES_BYTES,
  chunkChars: IMAGE_CHUNK_CHARS,
});
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Validate canonical complete base64, including the unused bits before padding, without Node APIs. */
export function base64ByteLength(value: unknown, maxBytes = HISTORY_IMAGE_BYTES): number {
  if (
    typeof value !== "string" ||
    !value.length ||
    value.length > Math.ceil(maxBytes / 3) * 4 ||
    value.length % 4 !== 0 ||
    /[^A-Za-z0-9+/=]/.test(value)
  )
    return fail("INVALID_IMAGE");
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const end = value.length - padding;
  if (value.indexOf("=") !== (padding ? end : -1)) fail("INVALID_IMAGE");
  if (
    (padding === 2 && (ALPHABET.indexOf(value[end - 1]) & 15) !== 0) ||
    (padding === 1 && (ALPHABET.indexOf(value[end - 1]) & 3) !== 0)
  )
    fail("INVALID_IMAGE");
  const bytes = (value.length / 4) * 3 - padding;
  if (bytes < 1 || bytes > maxBytes) fail("INVALID_IMAGE");
  return bytes;
}
/** Validate a lowercase SHA-256 reference. */
export function parseImageId(value: unknown): string {
  if (typeof value !== "string" || value.length !== 64 || !/^[a-f0-9]{64}$/.test(value))
    return fail("INVALID_IMAGE");
  return value;
}
/** Parse a strict descriptor, defaulting to the larger historical image budget. */
export function parseRemoteImage(value: unknown, maxBytes = HISTORY_IMAGE_BYTES): RemoteImage {
  const r = exact(value, ["id", "mimeType", "bytes"]);
  if (
    (r.mimeType !== "image/jpeg" &&
      r.mimeType !== "image/png" &&
      r.mimeType !== "image/gif" &&
      r.mimeType !== "image/webp") ||
    typeof r.bytes !== "number" ||
    !Number.isSafeInteger(r.bytes) ||
    r.bytes < 1 ||
    r.bytes > maxBytes
  )
    return fail("INVALID_IMAGE");
  return { id: parseImageId(r.id), mimeType: r.mimeType, bytes: r.bytes };
}
/** Validate a nonempty descriptor list and its aggregate byte budget. */
export function parseRemoteImages(
  value: unknown,
  maxImageBytes = HISTORY_IMAGE_BYTES,
  maxTotalBytes = HISTORY_IMAGE_BYTES,
): RemoteImage[] {
  if (!Array.isArray(value) || !value.length || value.length > REMOTE_IMAGE_LIMIT)
    return fail("INVALID_IMAGE");
  const images = Array.from(value, (item) => parseRemoteImage(item, maxImageBytes));
  if (images.reduce((sum, image) => sum + image.bytes, 0) > maxTotalBytes) fail("INVALID_IMAGE");
  return images;
}
/** Parse one canonical, prefix-free image block accepted by pi. */
export function parsePromptImage(value: unknown, maxBytes = REMOTE_IMAGE_BYTES): PromptImage {
  const r = exact(value, ["type", "mimeType", "data"]);
  if (
    r.type !== "image" ||
    (r.mimeType !== "image/jpeg" &&
      r.mimeType !== "image/png" &&
      r.mimeType !== "image/gif" &&
      r.mimeType !== "image/webp")
  )
    return fail("INVALID_IMAGE");
  base64ByteLength(r.data, maxBytes);
  return { type: "image", mimeType: r.mimeType, data: r.data as string };
}
/** Validate image count, per-image bytes, and the total prompt image budget. */
export function parsePromptImages(
  value: unknown,
  maxImageBytes = REMOTE_IMAGE_BYTES,
  maxTotalBytes = REMOTE_IMAGES_BYTES,
): PromptImage[] {
  if (!Array.isArray(value) || !value.length || value.length > REMOTE_IMAGE_LIMIT)
    return fail("INVALID_IMAGE");
  const images = Array.from(value, (item) => parsePromptImage(item, maxImageBytes));
  if (
    images.reduce((sum, image) => sum + base64ByteLength(image.data, maxImageBytes), 0) >
    maxTotalBytes
  )
    fail("INVALID_IMAGE");
  return images;
}
/** Validate a nonempty list of session-local image references. */
export function parseImageReferences(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > REMOTE_IMAGE_LIMIT)
    return fail("INVALID_IMAGE");
  return Array.from(value, parseImageId);
}
function imageOffset(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value % 4 !== 0 ||
    value > Math.ceil(HISTORY_IMAGE_BYTES / 3) * 4
  )
    return fail("INVALID_IMAGE");
  return value;
}
/** Confirm the complete versioned upload contract before uploading. */
export function parseRemoteImageCapabilities(value: unknown): RemoteImageCapabilities {
  const r = exact(value, ["version", "maxImages", "maxImageBytes", "maxTotalBytes", "chunkChars"]);
  for (const key of Object.keys(REMOTE_IMAGE_CAPABILITIES) as (keyof RemoteImageCapabilities)[])
    if (r[key] !== REMOTE_IMAGE_CAPABILITIES[key]) fail("VERSION_MISMATCH");
  return { ...REMOTE_IMAGE_CAPABILITIES };
}
/** Validate a quartet-aligned upload chunk with padding only at completion. */
export function parseRemoteImageUploadPayload(value: unknown): RemoteImageUploadPayload {
  const r = exact(value, ["sessionId", "uploadId", "mimeType", "length", "offset", "data"]);
  const offset = imageOffset(r.offset);
  const length = imageOffset(r.length);
  if (
    (r.mimeType !== "image/jpeg" && r.mimeType !== "image/png") ||
    !length ||
    length > Math.ceil(REMOTE_IMAGE_BYTES / 3) * 4 ||
    typeof r.data !== "string" ||
    !r.data.length ||
    r.data.length > IMAGE_CHUNK_CHARS ||
    r.data.length % 4 !== 0 ||
    offset + r.data.length > length
  )
    return fail("INVALID_IMAGE");
  // Padding is only legal in the final chunk; each chunk ends at a base64 quartet boundary.
  base64ByteLength(r.data, REMOTE_IMAGE_BYTES);
  if (offset + r.data.length < length && r.data.includes("=")) fail("INVALID_IMAGE");
  return {
    sessionId: id(r.sessionId),
    uploadId: id(r.uploadId),
    mimeType: r.mimeType,
    length,
    offset,
    data: r.data,
  };
}
/** Validate the acknowledged character offset and optional completed descriptor. */
export function parseRemoteImageUploadResult(value: unknown): RemoteImageUploadResult {
  const r = exact(value, ["offset", "image"]);
  const offset = imageOffset(r.offset);
  const image = r.image === null ? null : parseRemoteImage(r.image, REMOTE_IMAGE_BYTES);
  if (
    !offset ||
    offset > Math.ceil(REMOTE_IMAGE_BYTES / 3) * 4 ||
    (image &&
      (offset !== Math.ceil(image.bytes / 3) * 4 ||
        (image.mimeType !== "image/jpeg" && image.mimeType !== "image/png")))
  )
    fail("INVALID_IMAGE");
  return { offset, image };
}
/** Validate a historical image reference and quartet-aligned character offset. */
export function parseRemoteImageReadPayload(value: unknown): RemoteImageReadPayload {
  const r = exact(value, ["sessionId", "imageId", "offset"]);
  return {
    sessionId: id(r.sessionId),
    imageId: parseImageId(r.imageId),
    offset: imageOffset(r.offset),
  };
}
/** Validate a bounded read chunk against the descriptor and continuation offset. */
export function parseRemoteImageReadResult(value: unknown): RemoteImageReadResult {
  const r = exact(value, ["image", "offset", "data", "nextOffset"]);
  const image = parseRemoteImage(r.image);
  const offset = imageOffset(r.offset);
  if (typeof r.data !== "string" || !r.data.length || r.data.length > IMAGE_CHUNK_CHARS)
    return fail("INVALID_IMAGE");
  const bytes = base64ByteLength(r.data);
  const end = offset + r.data.length;
  const length = Math.ceil(image.bytes / 3) * 4;
  if (
    end > length ||
    (end < length && (r.nextOffset !== end || r.data.includes("="))) ||
    (end === length && (r.nextOffset !== null || (offset / 4) * 3 + bytes !== image.bytes))
  )
    fail("INVALID_IMAGE");
  return { image, offset, data: r.data, nextOffset: end === length ? null : end };
}
