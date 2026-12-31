import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { PlanFileService } from "../../runtime/taskServices/plans";
import { SessionTaskScope } from "../../runtime/taskServices/scope";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it("retains services across adapter re-creation and closes every service once", async () => {
  const scope = new SessionTaskScope();
  const first = { close: vi.fn() };
  expect(scope.get("jobs", () => first)).toBe(first);
  const recreate = vi.fn(() => ({ close: vi.fn() }));
  expect(scope.get("jobs", recreate)).toBe(first);
  expect(recreate).not.toHaveBeenCalled();
  const other = scope.get("agents", recreate);
  const closed = scope.close();
  expect(scope.close()).toBe(closed);
  expect(() => scope.get("images", recreate)).toThrow(/closed/);
  await closed;
  expect(first.close).toHaveBeenCalledTimes(1);
  expect(other.close).toHaveBeenCalledTimes(1);
});

it("finishes other task services when one shutdown fails", async () => {
  const scope = new SessionTaskScope();
  scope.get("jobs", () => ({
    close() {
      throw new Error("failure");
    },
  }));
  const close = vi.fn();
  scope.get("agents", () => ({ close }));
  await expect(scope.close()).rejects.toThrow(/shutdown failed/);
  expect(close).toHaveBeenCalledOnce();
});

it("saves simultaneous plans without overwriting and drains accepted writes before shutdown", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pidesk-plans-"));
  roots.push(cwd);
  const service = new PlanFileService();
  const input = { cwd, date: new Date(2026, 11, 31), steps: [{ step: 1, text: "Review files" }] };
  const one = service.save({ ...input, overview: "one" });
  const two = service.save({ ...input, overview: "two" });
  const closed = service.close();
  await expect(service.save(input)).rejects.toThrow(/closed/);
  await closed;
  const [first, second] = await Promise.all([one, two]);
  expect(first.absolutePath).not.toBe(second.absolutePath);
  expect(await readFile(first.absolutePath, "utf8")).toContain("one");
  expect(await readFile(second.absolutePath, "utf8")).toContain("two");
  expect(await readdir(join(cwd, ".pi/yoki/artifacts/plans"))).toHaveLength(2);
});
