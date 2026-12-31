import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { t } from "../../../shared/i18n";
import { sdk } from "../sdk";
import { choose } from "../ui";
import { runChild } from "./child";
import { createAgentPanel } from "./panel";
import { AgentRegistry, type AgentRun, MAX_TURNS, type Task } from "./registry";

const text = Type.String({ minLength: 1 });
const task = Type.Object({
  prompt: text,
  description: Type.String({ minLength: 1, maxLength: 256 }),
  subagent_type: Type.Optional(
    Type.Union([Type.Literal("Explore"), Type.Literal("Plan"), Type.Literal("general-purpose")]),
  ),
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
  run_in_background: Type.Optional(Type.Boolean()),
  max_turns: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_TURNS })),
});
function info(run: AgentRun) {
  return {
    id: run.id,
    agentId: run.id,
    status: run.state,
    name: run.task.name,
    description: run.task.description,
    subagentType: run.task.subagent_type,
    turns: run.turns,
  };
}
function output(run: AgentRun) {
  return {
    content: [{ type: "text" as const, text: run.id + " · " + run.state + "\n" + run.result }],
    details: info(run),
  };
}

export function agents(pi: ExtensionAPI, workflows: boolean) {
  let panel: ReturnType<typeof createAgentPanel>;
  const registry = new AgentRegistry(
    () => panel?.refresh(),
    (run) =>
      pi.sendMessage(
        {
          customType: "subagent-result",
          content: output(run).content,
          details: info(run),
          display: true,
        },
        { triggerTurn: true, deliverAs: "followUp" },
      ),
  );
  pi.on("session_start", () => {
    panel = createAgentPanel(registry);
  });
  pi.on("session_shutdown", async () => {
    panel?.dispose();
    panel = undefined;
    await registry.close();
  });
  async function execute(input: Task, ctx: ExtensionToolContext, signal?: AbortSignal) {
    const run = registry.start(
      { ...input, subagent_type: input.subagent_type ?? "general-purpose" },
      async (child) => {
        pi.events.emit("subagents:created", info(child));
        pi.events.emit("subagents:started", info(child));
        return runChild(sdk, ctx, child, pi.getActiveTools());
      },
      signal,
    );
    void run.done
      .then(() =>
        pi.events.emit(
          run.state === "completed" ? "subagents:completed" : "subagents:failed",
          info(run),
        ),
      )
      .catch(() => undefined);
    if (!input.run_in_background) await run.done;
    return output(run);
  }
  pi.registerTool({
    name: "Agent",
    label: t("native.agents"),
    description:
      "Delegate a task to an isolated subagent. Explore, Plan and background tasks are read-only. Use the returned agent_id to inspect or steer it.",
    parameters: task,
    execute: (_id, input, signal, _update, ctx) => execute(input, ctx, signal),
  });
  if (workflows)
    pi.registerTool({
      name: "SubagentWorkflow",
      label: t("native.workflows"),
      description:
        "Run up to four independent tasks in parallel. Results are returned in input order.",
      parameters: Type.Object({ tasks: Type.Array(task, { minItems: 1, maxItems: 4 }) }),
      async execute(_id, { tasks }, signal, _update, ctx) {
        const results = await Promise.allSettled(
          tasks.map((item) => execute({ ...item, run_in_background: false }, ctx, signal)),
        );
        return {
          content: results.flatMap((r) =>
            r.status === "fulfilled"
              ? r.value.content
              : [{ type: "text" as const, text: String(r.reason) }],
          ),
          details: { count: results.length },
        };
      },
    });
  pi.registerTool({
    name: "get_subagent_result",
    label: "Agent result",
    description: "Check status and read the result by agent_id or name.",
    parameters: Type.Object({ agent_id: text }),
    async execute(_id, { agent_id }) {
      return output(registry.find(agent_id));
    },
  });
  pi.registerTool({
    name: "steer_subagent",
    label: "Steer agent",
    description: "Give a running agent an additional instruction.",
    parameters: Type.Object({ agent_id: text, message: text }),
    async execute(_id, { agent_id, message }) {
      const run = registry.find(agent_id);
      if (!run.steer) throw new Error(t("nativeAgents.notRunning"));
      await run.steer(message);
      pi.events.emit("subagents:steered", { ...info(run), message });
      return output(run);
    },
  });
  pi.registerCommand("agents", {
    description: t("native.agents"),
    async handler(_args, ctx) {
      const runs = [...registry.runs.values()];
      if (!runs.length) return ctx.ui.notify(t("nativeAgents.empty"), "info");
      const run = await choose(
        ctx,
        t("native.agents"),
        runs,
        (r) => r.task.description + " · " + r.state,
      );
      if (!run) return;
      if (run.state === "running") {
        if (await ctx.ui.confirm(t("nativeAgents.stop"), run.task.description)) run.stop();
      } else ctx.ui.notify(run.result, "info");
    },
  });
  pi.on("input", async (event) => {
    const match = /^@(Explore|Plan|general-purpose)\s+([\s\S]+)/i.exec(event.text);
    if (!match || event.images?.length || event.source === "extension") return;
    const type =
      match[1].toLowerCase() === "explore"
        ? "Explore"
        : match[1].toLowerCase() === "plan"
          ? "Plan"
          : "general-purpose";
    return {
      action: "transform",
      text: "Use the Agent tool with subagent_type " + type + " for this request:\n" + match[2],
    };
  });
}
