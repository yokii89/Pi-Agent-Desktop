import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { SkillsRequest } from "../../../shared/nativeServices";
import { callNativeService } from "../serviceClient";
import { choose } from "../ui";
export function register(pi: ExtensionAPI) {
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
      const commands = pi
        .getCommands()
        .filter((c) => c.source === "skill")
        .map((c) => ({ name: c.name, path: c.sourceInfo.path }));
      const request = async (request: SkillsRequest) => {
        const result = await callNativeService({ service: "skills", request, loaded: commands });
        if (!result) throw new Error("Skill service unavailable");
        return result;
      };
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
        ctx.ui.notify(
          (await request({ action: "list" })).diagnostics.join("\n") || "No Pi Skills diagnostics.",
          "info",
        );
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
          (await request({ action: "list" })).skills.map((s) => s.name),
          (s) => s,
        ));
      if (!skill) return;
      const { plan } = await request({ action: "preview", operation: action, name: skill });
      if (!plan) return;
      const message = [
        action + " " + skill,
        plan.target,
        plan.files + " files",
        ...plan.warnings,
      ].join("\n");
      if (!plan.canApply) return ctx.ui.notify(message, "warning");
      if (!(await ctx.ui.confirm("Pi Skills", message, { signal: ctx.signal }))) return;
      await request({ action: "apply", operation: action, name: skill, revision: plan.revision });
      try {
        await ctx.reload();
      } catch {
        ctx.ui.notify("Restart the session to reload skills.", "warning");
      }
    },
  });
}
