import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { SkillOperation } from "../../../shared/nativeServices";
import { SkillService } from "./service";

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function setup() {
  const agentDir = mkdtempSync(join(tmpdir(), "pidesk-skills-"));
  roots.push(agentDir);
  const changed = vi.fn();
  const service = new SkillService(
    {
      agentDir,
      packageRoot: join(__dirname, "../../../../assets/native-tools"),
      extensionVersion: "0.1.0",
    },
    () => [],
    changed,
  );
  const name = "skill-creator";
  async function review(operation: SkillOperation) {
    const { plan } = await service.run({ action: "preview", operation, name });
    if (!plan?.canApply) throw new Error("Invalid plan");
    return () => service.run({ action: "apply", operation, name, revision: plan.revision });
  }
  return { service, review, changed, dir: join(agentDir, "skills", "codex-managed", name) };
}
it("manages bundled files without a session and serializes repeated commits", async () => {
  const { service, review, changed, dir } = setup();
  expect((await service.run({ action: "list" })).skills).toHaveLength(2);
  const commit = await review("install");
  const results = await Promise.allSettled([commit(), commit()]);
  expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  expect(changed).toHaveBeenCalledTimes(1);
  await (await review("update"))();
  rmSync(dir, { recursive: true });
  await (await review("repair"))();
  const result = await (await review("uninstall"))();
  expect(result.skills.every((s) => !s.installed)).toBe(true);
});
it("rechecks local changes after confirmation and rejects unknown operations", async () => {
  const { service, review, dir } = setup();
  await (await review("install"))();
  const commit = await review("update");
  const file = join(dir, "SKILL.md");
  writeFileSync(file, "local edit");
  await expect(commit()).rejects.toThrow();
  expect(readFileSync(file, "utf8")).toBe("local edit");
  await expect(
    service.run({ action: "preview", operation: "install", name: "../other" }),
  ).rejects.toThrow();
});
