import { describe, expect, it } from "vitest";
import {
  normalizeTurnFileChangesHistory,
  type SavedTurnFileChanges,
  TURN_FILE_CHANGES_LIMITS,
} from "./turnFileChanges";

function entry(anchor = "first"): SavedTurnFileChanges {
  return {
    sessionFile: "C:/sessions/s.jsonl",
    summary: {
      anchor,
      cwd: "D:/repo",
      repoRoot: "D:/repo",
      status: "ready",
      files: [{ path: "a.ts", status: "modified", additions: 1, deletions: 2 }],
    },
  };
}

describe("saved turn file statistics", () => {
  it("round-trips only paths and statistics, preserving ready-empty and nullable binary counts", () => {
    const readyEmpty = entry("empty");
    readyEmpty.summary.files = [];
    const binary = entry("binary");
    binary.summary.files[0].additions = null;
    binary.summary.files[0].deletions = null;
    const raw = {
      ...entry(),
      text: "do not keep",
      diff: "do not keep",
      summary: { ...entry().summary, treeOid: "do not keep" },
    };
    expect(
      normalizeTurnFileChangesHistory(JSON.parse(JSON.stringify([raw, readyEmpty, binary]))),
    ).toEqual([entry(), readyEmpty, binary]);
  });

  it("rejects invalid shapes and invalid statistics without keeping partial file lists", () => {
    const valid = entry();
    expect(normalizeTurnFileChangesHistory(null)).toEqual([]);
    expect(
      normalizeTurnFileChangesHistory([
        {
          ...valid,
          summary: {
            ...valid.summary,
            files: [
              valid.summary.files[0],
              { path: "x", status: "deleted", additions: -1, deletions: 2 },
            ],
          },
        },
        { ...valid, summary: { ...valid.summary, status: "ready", repoRoot: null } },
        { ...valid, summary: { ...valid.summary, status: "wrong" } },
        valid,
      ]),
    ).toEqual([valid]);
  });

  it("keeps newest unique session/anchor and does not merge two different sessions", () => {
    const other = { ...entry(), sessionFile: "C:/sessions/other.jsonl" };
    const older = entry();
    older.summary.files[0].additions = 10;
    expect(normalizeTurnFileChangesHistory([entry(), older, other])).toEqual([entry(), other]);
  });

  it("never truncates an oversized turn into apparently complete statistics", () => {
    const oversized = entry("big");
    oversized.summary.files = Array.from(
      { length: TURN_FILE_CHANGES_LIMITS.files + 1 },
      () => entry().summary.files[0],
    );
    expect(normalizeTurnFileChangesHistory([oversized, entry()])).toEqual([entry()]);
  });

  it("bounds count and serialized bytes by dropping whole older turns", () => {
    const raw = Array.from({ length: TURN_FILE_CHANGES_LIMITS.turns + 1 }, (_, index) =>
      entry(String(index)),
    );
    expect(normalizeTurnFileChangesHistory(raw)).toHaveLength(TURN_FILE_CHANGES_LIMITS.turns);
    for (const item of raw)
      item.summary.files = Array.from({ length: 100 }, (_, index) => ({
        ...entry().summary.files[0],
        path: `${index}-${"x".repeat(1000)}`,
      }));
    const saved = normalizeTurnFileChangesHistory(raw);
    expect(new TextEncoder().encode(JSON.stringify(saved)).length).toBeLessThan(
      TURN_FILE_CHANGES_LIMITS.bytes + 1000,
    );
    expect(saved.length).toBeLessThan(raw.length);
    expect(saved.every((item) => item.summary.files.length === 100)).toBe(true);
  });

  it("an ambiguous summary cannot persist other sessions' candidate files", () => {
    const raw = entry();
    raw.summary.status = "ambiguous";
    raw.summary.reason = "overlap";
    expect(normalizeTurnFileChangesHistory([raw])[0].summary.files).toEqual([]);
  });
});
