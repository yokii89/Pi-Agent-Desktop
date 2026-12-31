import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { sdk } from "../sdk";
import { choose } from "../ui";
import { BUNDLED_SKILLS, doctor } from "./catalog.js";
import { ManagedSkillInstaller } from "./installer.js";
import type { SkillCommand } from "./types.js";

const packageRoot = join(__dirname, "../../../../assets/native-tools");
const extensionVersion = "0.1.0";
function loadedSkills(pi: ExtensionAPI): SkillCommand[] {
  return pi
    .getCommands()
    .filter((command) => command.source === "skill")
    .map((command) => ({
      name: command.name,
      description: command.description,
      path: command.sourceInfo.path,
      sourceInfo: {
        source: command.sourceInfo.source,
        scope: command.sourceInfo.scope,
        origin: command.sourceInfo.origin,
      },
    }));
}

export function register(pi: ExtensionAPI): void {
  const installer = new ManagedSkillInstaller({
    packageRoot,
    agentDir: sdk.getAgentDir(),
    extensionVersion,
  });
  pi.registerCommand("skills", {
    description: "Browse and manage Pi-adapted Codex skills",
    getArgumentCompletions(prefix) {
      const values = ["install", "update", "repair", "uninstall", "doctor"];
      const items = values
        .filter((value) => value.startsWith(prefix))
        .map((value) => ({ value, label: value }));
      return items.length > 0 ? items : null;
    },
    handler: async (args, ctx) => {
      let [action, name] = args.trim().split(/\s+/, 2);
      const commands = loadedSkills(pi);
      if (!action) {
        const options = [
          "doctor",
          "install",
          "update",
          "repair",
          "uninstall",
          ...commands.map((c) => "/" + c.name),
        ];
        const choice = await choose(ctx, "Pi Skills", options, (x) => x);
        if (!choice) return;
        if (choice.startsWith("/")) {
          ctx.ui.notify(choice, "info");
          return;
        }
        action = choice;
      }
      if (action === "doctor") {
        ctx.ui.notify(formatDoctor(doctor(installer.readManifest(), commands)), "info");
        return;
      }
      if (
        action !== "install" &&
        action !== "update" &&
        action !== "repair" &&
        action !== "uninstall"
      )
        throw new Error("/skills install|update|repair|uninstall|doctor");
      const skill =
        name ||
        (await choose(
          ctx,
          "Pi Skills",
          BUNDLED_SKILLS.map((s) => s.name),
          (s) => s,
        ));
      if (!skill) return;
      const plan = installer.plan(action, skill, commands);
      if (!plan.canApply) {
        ctx.ui.notify(formatPlan(plan), "warning");
        return;
      }
      if (!(await ctx.ui.confirm("Pi Skills", formatPlan(plan), { signal: ctx.signal }))) return;
      await installer.apply(plan);
      await reloadAfterWrite(ctx, installer, skill, action);
    },
  });
}
async function reloadAfterWrite(
  ctx: Parameters<Parameters<ExtensionAPI["registerCommand"]>[1]["handler"]>[1],
  installer: ManagedSkillInstaller,
  skill: string,
  operation: "install" | "update" | "repair" | "uninstall",
): Promise<void> {
  try {
    await ctx.reload();
    // Pi invalidates this extension context after a successful reload. Do not use the
    // stale context to inspect commands or write a loader result; /skills doctor in the
    // new session remains the authoritative post-reload check.
  } catch (error) {
    await installer.recordLoaderResult(skill, "reload-failed");
    const message = error instanceof Error ? error.message : "Unknown reload failure";
    ctx.ui.notify(
      `Pi Skills ${operation} completed, but reload failed: ${message}. Restart Pi, then run /skills doctor.`,
      "warning",
    );
  }
}

function formatDoctor(items: ReturnType<typeof doctor>): string {
  return items.length === 0
    ? "No Pi Skills diagnostics."
    : items.map((item) => `[${item.severity}] ${item.message} Next: ${item.nextStep}`).join("\n");
}

function formatPlan(plan: {
  operation: string;
  skill: string;
  target: string;
  files: { relativePath: string }[];
  diagnostics: { severity: string; message: string }[];
  canApply: boolean;
}): string {
  const diagnostics =
    plan.diagnostics.map((item) => `[${item.severity}] ${item.message}`).join("\n") ||
    "No blocking diagnostics.";
  return `${plan.operation} ${plan.skill}\nTarget: ${plan.target}\nFiles: ${plan.files.map((file) => file.relativePath).join(", ")}\n${diagnostics}\n\nApply this plan?`;
}
