import { createHash } from "node:crypto";
import {
  type SkillsRequest,
  type SkillsSnapshot,
  skillOperations,
} from "../../../shared/nativeServices";
import { BUNDLED_SKILLS, doctor } from "./catalog";
import { type InstallerOptions, ManagedSkillInstaller } from "./installer";
import type { SkillCommand } from "./types";

/** One manifest per Pi home. Serialize the read, re-plan and commit across all callers. */
export class SkillService {
  private readonly installer: ManagedSkillInstaller;
  private tail = Promise.resolve();
  constructor(
    options: InstallerOptions,
    private readonly discover: () => SkillCommand[],
    private readonly changed: () => void,
  ) {
    this.installer = new ManagedSkillInstaller(options);
  }
  run(req: SkillsRequest, loaded?: SkillCommand[]): Promise<SkillsSnapshot> {
    const task = this.tail.then(() => this.execute(req, loaded));
    this.tail = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  private async execute(req: SkillsRequest, loaded?: SkillCommand[]): Promise<SkillsSnapshot> {
    const installer = this.installer;
    const commands = loaded ?? this.discover();
    const snapshot = (): SkillsSnapshot => {
      const manifest = installer.readManifest();
      return {
        skills: BUNDLED_SKILLS.map(({ name }) => ({
          name,
          installed: manifest.skills.some((s) => s.name === name),
        })),
        diagnostics: doctor(manifest, commands)
          .filter((d) => loaded || (d.category !== "discovery" && d.category !== "command-state"))
          .map((d) => d.message + " " + d.nextStep),
      };
    };
    if (req.action === "list") return snapshot();
    if (
      (req.action !== "preview" && req.action !== "apply") ||
      !skillOperations.includes(req.operation) ||
      !BUNDLED_SKILLS.some((s) => s.name === req.name)
    )
      throw new Error("Invalid skill request");
    const plan = installer.plan(req.operation, req.name, commands);
    const manifest = installer.readManifest();
    const installed = manifest.skills.some((s) => s.name === req.name);
    if ((req.operation === "install") === installed)
      throw new Error("Skill installation changed. Refresh and try again.");
    const revision = createHash("sha256")
      .update(JSON.stringify([manifest, plan]))
      .digest("hex");
    if (req.action === "preview")
      return {
        ...snapshot(),
        plan: {
          target: plan.target,
          files: plan.files.length,
          warnings: plan.diagnostics.map((d) => d.message),
          revision,
          canApply: plan.canApply,
        },
      };
    if (!plan.canApply || req.revision !== revision)
      throw new Error("Skill plan changed. Review the files again.");
    await installer.apply(plan);
    this.changed();
    return snapshot();
  }
}
