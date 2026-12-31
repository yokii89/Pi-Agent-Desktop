import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { modelKey } from "../config";
import { choose } from "../ui";
export async function openModelSelector(pi: ExtensionAPI, ctx: ExtensionContext) {
  const models = await ctx.modelRegistry.getAvailable();
  const model = await choose(ctx, "Model", models, modelKey);
  if (!model) return;
  const level = await choose(
    ctx,
    "Thinking",
    ["off", "minimal", "low", "medium", "high", "xhigh"] as const,
    (v) => v,
  );
  if (!level) return;
  if (await pi.setModel(model)) {
    pi.setThinkingLevel(level);
    ctx.ui.notify(modelKey(model) + " · " + pi.getThinkingLevel(), "info");
  } else ctx.ui.notify("Model unavailable", "error");
}
