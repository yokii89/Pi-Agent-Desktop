import { createHash } from "node:crypto";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  readTranscriptLine,
  scanTranscript,
  TRANSCRIPT_BLOCK_BYTES,
  TRANSCRIPT_LINE_BYTES,
  TRANSCRIPT_SCAN_BYTES,
  transcriptPrefix,
} from "./transcriptScan";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function fixture(content: string) {
  const root = await mkdtemp(path.join(os.tmpdir(), "pidesk-scan-"));
  roots.push(root);
  const file = path.join(root, "history.jsonl");
  await writeFile(file, content);
  return open(file, "r");
}

describe("bounded transcript scanner", () => {
  it("preserves UTF-8 across block boundaries, exact locators and incomplete-prefix hashes", async () => {
    const first = `${"x".repeat(TRANSCRIPT_BLOCK_BYTES - 1)}文𐐀`;
    const content = `${first}\nsecond\r\nincomplete`;
    const handle = await fixture(content);
    try {
      const lines: string[] = [];
      const locators: { offset: number; bytes: number }[] = [];
      const scanned = await scanTranscript(handle, Buffer.byteLength(content), (line, locator) => {
        lines.push(line);
        locators.push(locator);
      });
      expect(lines).toEqual([first, "second\r"]);
      const prefix = `${first}\nsecond\r\n`;
      expect(scanned).toEqual({
        completeBytes: Buffer.byteLength(prefix),
        completeHash: createHash("sha256").update(prefix).digest("hex"),
      });
      expect(await readTranscriptLine(handle, locators[0])).toBe(first);
      const hash = await transcriptPrefix(handle, scanned.completeBytes);
      expect(hash.digest("hex")).toBe(scanned.completeHash);
    } finally {
      await handle.close();
    }
  });

  it("rejects whole-file and single-line budgets explicitly", async () => {
    const handle = await fixture("");
    try {
      await expect(scanTranscript(handle, TRANSCRIPT_SCAN_BYTES + 1, () => {})).rejects.toThrow(
        "RESOURCE_UNAVAILABLE",
      );
    } finally {
      await handle.close();
    }
    const root = await mkdtemp(path.join(os.tmpdir(), "pidesk-scan-large-"));
    roots.push(root);
    const writable = await open(path.join(root, "large.jsonl"), "w+");
    try {
      await writable.truncate(TRANSCRIPT_LINE_BYTES + 1);
      await expect(scanTranscript(writable, TRANSCRIPT_LINE_BYTES + 1, () => {})).rejects.toThrow(
        "RESOURCE_UNAVAILABLE",
      );
      await expect(
        readTranscriptLine(writable, { offset: 0, bytes: TRANSCRIPT_LINE_BYTES + 1 }),
      ).rejects.toThrow("RESOURCE_UNAVAILABLE");
    } finally {
      await writable.close();
    }
  });

  it("allows eight historical 6 MiB base64 payloads with room for JSON metadata", () => {
    expect(TRANSCRIPT_LINE_BYTES).toBeGreaterThan(
      8 * Math.ceil((6 * 1024 * 1024) / 3) * 4 + 1024 * 1024,
    );
  });
});
