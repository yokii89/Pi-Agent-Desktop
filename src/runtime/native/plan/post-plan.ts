/**
 * Post-plan TUI: after agent_settled in plan mode with ready+steps, ask what next.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { PlanFileService } from "../../taskServices/plans";
import { presentPostPlanOnDesktop } from "./desktop-view.js";
import type { PlanStep } from "./extract.js";
import { extractPlanSteps, parseReadyPlan, planFingerprint } from "./extract.js";
import type { PlanModeController } from "./mode.js";
import { POST_PLAN_OPTIONS, POST_PLAN_SELECT_TITLE } from "./post-plan-options.js";

interface AssistantLike {
  role: string;
  content: Array<{ type?: string; text?: string }>;
}

/** Re-export for existing importers (tests, desktop-view). */
export {
  POST_PLAN_OPTIONS,
  POST_PLAN_SELECT_TITLE,
  type PostPlanChoice,
} from "./post-plan-options.js";

const EXECUTE_CUSTOM_TYPE = "yoki-plan-execute";
const PLAN_LIST_CUSTOM_TYPE = "yoki-plan-steps";

function isAssistantLike(m: unknown): m is AssistantLike {
  if (!m || typeof m !== "object") return false;
  const msg = m as { role?: string; content?: unknown };
  return msg.role === "assistant" && Array.isArray(msg.content);
}

function getTextContent(message: AssistantLike): string {
  const parts: string[] = [];
  for (const block of message.content) {
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    }
  }
  return parts.join("\n");
}

/** Last assistant text on the current branch, if any. */
export function getLastAssistantText(ctx: ExtensionContext): string | undefined {
  const branch = ctx.sessionManager.getBranch();
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type !== "message") continue;
    const msg = (entry as { message?: unknown }).message;
    if (!isAssistantLike(msg)) continue;
    return getTextContent(msg);
  }
  return undefined;
}

function stepsListText(steps: readonly PlanStep[]): string {
  return steps.map((s) => `${s.step}. ${s.text}`).join("\n");
}

function buildExecutePrompt(steps: readonly PlanStep[], planPath?: string): string {
  const pathLine = planPath ? `Plan file: ${planPath}\n\n` : "";
  return (
    `${pathLine}Execute the plan.\n\n` +
    `Steps:\n${stepsListText(steps)}\n\n` +
    `Start with step 1. Work through each step in order. Do not skip steps.`
  );
}

/**
 * Core settled handler. Register via:
 *   pi.on("agent_settled", (_e, ctx) => handlePostPlanSettled(pi, controller, ctx))
 */
export async function handlePostPlanSettled(
  pi: ExtensionAPI,
  controller: PlanModeController,
  ctx: ExtensionContext,
  plans: PlanFileService,
): Promise<void> {
  if (controller.getMode() !== "plan") return;
  if (!ctx.hasUI) return;
  if (!ctx.isIdle()) return;

  const text = getLastAssistantText(ctx);
  if (!text) return;

  const parsed = parseReadyPlan(text);
  if (!parsed) return;

  const { steps, fingerprint } = parsed;
  if (fingerprint === controller.getLastPlanFingerprint()) return;

  // Desktop (PiDesk) first: richer step preview. null → no host → dialog select.
  let choice: string | undefined;
  const desktopChoice = await presentPostPlanOnDesktop(steps);
  if (desktopChoice !== null) {
    // undefined = dismissed → same as Esc (option 3)
    choice = desktopChoice;
  } else {
    choice = await ctx.ui.select(POST_PLAN_SELECT_TITLE, [...POST_PLAN_OPTIONS]);
  }

  // Esc / dismiss → option 3 (explore): no write, stay plan, fingerprint prompted
  if (!choice || choice === POST_PLAN_OPTIONS[2]) {
    controller.setLastPlanFingerprint(fingerprint);
    return;
  }

  if (choice === POST_PLAN_OPTIONS[0]) {
    await executeSameSession(pi, controller, ctx, steps, fingerprint, plans);
    return;
  }
  if (choice === POST_PLAN_OPTIONS[1]) {
    await executeNewSession(pi, controller, ctx, steps, fingerprint, plans);
    return;
  }
  if (choice === POST_PLAN_OPTIONS[3]) {
    await saveOnly(controller, ctx, steps, fingerprint, plans);
  }
}

async function executeSameSession(
  pi: ExtensionAPI,
  controller: PlanModeController,
  ctx: ExtensionContext,
  steps: readonly PlanStep[],
  fingerprint: string,
  plans: PlanFileService,
): Promise<void> {
  const written = await plans.save({ cwd: ctx.cwd, steps });
  controller.setLastPlan(fingerprint, written.relativePath);
  controller.enterEdit(ctx);
  pi.sendMessage(
    {
      customType: PLAN_LIST_CUSTOM_TYPE,
      content: `**Plan steps (${steps.length}):**\n\n${stepsListText(steps)}`,
      display: true,
    },
    { deliverAs: "followUp" },
  );
  pi.sendMessage(
    {
      customType: EXECUTE_CUSTOM_TYPE,
      content: buildExecutePrompt(steps, written.relativePath),
      display: true,
    },
    { triggerTurn: true, deliverAs: "followUp" },
  );
  ctx.ui.notify(`Plan saved to ${written.relativePath}. Executing in this session.`, "info");
}

async function executeNewSession(
  _pi: ExtensionAPI,
  controller: PlanModeController,
  ctx: ExtensionContext,
  steps: readonly PlanStep[],
  fingerprint: string,
  plans: PlanFileService,
): Promise<void> {
  const written = await plans.save({ cwd: ctx.cwd, steps });
  controller.setLastPlan(fingerprint, written.relativePath);

  ctx.ui.notify(
    "Plan saved to " +
      written.relativePath +
      ". Run /plan new in the desktop input to execute it in a fresh session.",
    "info",
  );
}

async function saveOnly(
  controller: PlanModeController,
  ctx: ExtensionContext,
  steps: readonly PlanStep[],
  fingerprint: string,
  plans: PlanFileService,
): Promise<void> {
  const written = await plans.save({ cwd: ctx.cwd, steps });
  controller.setLastPlan(fingerprint, written.relativePath);
  // Stay in plan mode.
  ctx.ui.notify(`Plan saved to ${written.relativePath}`, "info");
}

/**
 * Force-archive last assistant message (`/plan save`).
 * When requireReady is false, extracts steps if present or uses an excerpt.
 */
export async function savePlanFromLastAssistant(
  controller: PlanModeController,
  ctx: ExtensionContext,
  options: { requireReady?: boolean },
  plans: PlanFileService,
): Promise<string | undefined> {
  const text = getLastAssistantText(ctx);
  if (!text) {
    ctx.ui.notify("No assistant message to save as a plan.", "warning");
    return undefined;
  }

  if (options.requireReady) {
    const parsed = parseReadyPlan(text);
    if (!parsed) {
      ctx.ui.notify("Last message has no [PLAN READY] + Plan: steps.", "warning");
      return undefined;
    }
    const written = await plans.save({ cwd: ctx.cwd, steps: parsed.steps });
    controller.setLastPlan(parsed.fingerprint, written.relativePath);
    ctx.ui.notify(`Plan saved to ${written.relativePath}`, "info");
    return written.relativePath;
  }

  let steps = extractPlanSteps(text);
  if (steps.length === 0) {
    const excerpt = text.trim().slice(0, 200).replace(/\s+/g, " ");
    steps = [{ step: 1, text: excerpt || "Saved plan" }];
  }
  const fingerprint = planFingerprint(steps) || `force-${Date.now()}`;
  const written = await plans.save({
    cwd: ctx.cwd,
    steps,
    overview: text.slice(0, 500),
  });
  controller.setLastPlan(fingerprint, written.relativePath);
  ctx.ui.notify(`Plan saved to ${written.relativePath}`, "info");
  return written.relativePath;
}
