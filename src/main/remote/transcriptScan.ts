import { createHash, type Hash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";

export const TRANSCRIPT_SCAN_BYTES = 512 * 1024 * 1024;
// Eight historical 6 MiB images expand to 64 MiB of base64, plus JSON metadata/text.
export const TRANSCRIPT_LINE_BYTES = 72 * 1024 * 1024;
export const TRANSCRIPT_BLOCK_BYTES = 64 * 1024;

export interface TranscriptLine {
  offset: number;
  bytes: number;
}

/** Hash a previous complete prefix without retaining transcript or image bodies. */
export async function transcriptPrefix(handle: FileHandle, end: number): Promise<Hash> {
  const hash = createHash("sha256");
  const block = Buffer.alloc(TRANSCRIPT_BLOCK_BYTES);
  for (let offset = 0; offset < end; ) {
    const { bytesRead } = await handle.read(block, 0, Math.min(block.length, end - offset), offset);
    if (!bytesRead) throw new Error("STATE_UNAVAILABLE");
    hash.update(block.subarray(0, bytesRead));
    offset += bytesRead;
  }
  return hash;
}

/** Scan bounded JSONL lines; an incomplete final line stays outside the committed prefix. */
export async function scanTranscript(
  handle: FileHandle,
  size: number,
  consume: (line: string, locator: TranscriptLine) => void,
  start = 0,
  hash = createHash("sha256"),
  includeFinal = false,
): Promise<{ completeBytes: number; completeHash: string }> {
  if (size > TRANSCRIPT_SCAN_BYTES) throw new Error("RESOURCE_UNAVAILABLE");
  let completeBytes = start;
  let completeHash = hash.copy().digest("hex");
  let lineStart = start;
  let lineBytes = 0;
  let parts: Buffer[] = [];
  for (let offset = start; offset < size; ) {
    const block = Buffer.alloc(Math.min(TRANSCRIPT_BLOCK_BYTES, size - offset));
    const { bytesRead } = await handle.read(block, 0, block.length, offset);
    if (!bytesRead) throw new Error("STATE_UNAVAILABLE");
    const bytes = block.subarray(0, bytesRead);
    let from = 0;
    while (from < bytes.length) {
      const newline = bytes.indexOf(0x0a, from);
      const end = newline < 0 ? bytes.length : newline;
      const part = bytes.subarray(from, end);
      lineBytes += part.length;
      if (lineBytes > TRANSCRIPT_LINE_BYTES) throw new Error("RESOURCE_UNAVAILABLE");
      if (part.length) parts.push(part);
      hash.update(bytes.subarray(from, newline < 0 ? end : end + 1));
      if (newline < 0) break;
      consume(Buffer.concat(parts, lineBytes).toString("utf8"), {
        offset: lineStart,
        bytes: lineBytes,
      });
      completeBytes = offset + newline + 1;
      completeHash = hash.copy().digest("hex");
      lineStart = completeBytes;
      parts = [];
      lineBytes = 0;
      from = newline + 1;
    }
    offset += bytesRead;
  }
  if (includeFinal && lineBytes) {
    consume(Buffer.concat(parts, lineBytes).toString("utf8"), {
      offset: lineStart,
      bytes: lineBytes,
    });
  }
  return { completeBytes, completeHash };
}

/** Read an indexed line in fixed blocks, never allocating from an unchecked file size. */
export async function readTranscriptLine(
  handle: FileHandle,
  locator: TranscriptLine,
): Promise<string> {
  if (locator.bytes > TRANSCRIPT_LINE_BYTES || locator.bytes < 0)
    throw new Error("RESOURCE_UNAVAILABLE");
  const parts: Buffer[] = [];
  for (let total = 0; total < locator.bytes; ) {
    const block = Buffer.alloc(Math.min(TRANSCRIPT_BLOCK_BYTES, locator.bytes - total));
    const { bytesRead } = await handle.read(block, 0, block.length, locator.offset + total);
    if (!bytesRead) throw new Error("STATE_UNAVAILABLE");
    parts.push(block.subarray(0, bytesRead));
    total += bytesRead;
  }
  return Buffer.concat(parts, locator.bytes).toString("utf8");
}
