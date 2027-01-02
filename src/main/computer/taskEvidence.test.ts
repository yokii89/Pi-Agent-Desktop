import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { cleanupComputerTaskEvidence } from "./taskEvidence";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
it("cleans only owned crash directories before accepting a new task", () => {
  const root = mkdtempSync(join(tmpdir(), "pidesk-evidence-test-"));
  roots.push(root);
  const stale = mkdtempSync(join(root, "task-"));
  writeFileSync(join(stale, "private-capture"), "sensitive fixture");
  mkdirSync(join(root, "task-user-notes"));
  writeFileSync(join(root, "task-ABC123"), "unrelated file");
  cleanupComputerTaskEvidence(root);
  expect(readdirSync(root).sort()).toEqual(["task-ABC123", "task-user-notes"]);
  expect(() => cleanupComputerTaskEvidence(join(root, "missing"))).not.toThrow();
});
