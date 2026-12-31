import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { t } from "../../../shared/i18n";
import type { AgentTaskService } from "../../taskServices/agents/service";
import { choose } from "../ui";
import { createAgentPanel } from "./panel";
import { agentTaskParameters } from "./parameters";
import type { AgentRun, Task } from "./registry";
import { registerWorkflow } from "./workflow";

const text = Type.String({ minLength: 1 });
function info(run: AgentRun) {
  return {
    id: run.id,
    agentId: run.id,
    status: run.state,
    name: run.task.name,
    description: run.task.description,
    subagentType: run.task.subagent_type,
    turns: run.turns,
    maxTurns: run.task.max_turns,
  };
}
function output(run: AgentRun) {
  return {
    content: [{ type: "text" as const, text: `${run.id} · ${run.state}\n${run.result}` }],
    details: info(run),
    isError: run.state === "error" || run.state === "stopped",
  };
}

export function agents(pi: ExtensionAPI, workflows: boolean, service: AgentTaskService) {
  let panel: ReturnType<typeof createAgentPanel>;
  const registry = service.registry;
  let detach: (() => void) | undefined;
  let attached = false;
  pi.on("session_start", () => {
    attached = true;
    panel = createAgentPanel(registry);
    detach = service.attach({
      changed: () => panel?.refresh(),
      completed: (run) =>
        pi.sendMessage(
          {
            customType: "subagent-result",
            content: output(run).content,
            details: info(run),
            display: true,
          },
          { triggerTurn: true, deliverAs: "followUp" },
        ),
    });
  });
  pi.on("session_shutdown", () => {
    attached = false;
    detach?.();
    panel?.dispose();
    panel = undefined;
  });
  async function execute(input: Task, ctx: ExtensionToolContext, signal?: AbortSignal) {
    const run = service.start(
      { ...input, subagent_type: input.subagent_type ?? "general-purpose" },
      ctx,
      pi.getActiveTools(),
      signal,
    );
    pi.events.emit("subagents:created", info(run));
    pi.events.emit("subagents:started", info(run));
    void run.done
      .then(
        () =>
          attached &&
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
    parameters: agentTaskParameters,
    execute: (_id, input, signal, _update, ctx) => execute(input, ctx, signal),
  });
  if (workflows) registerWorkflow(pi, execute);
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
        (r) => `${r.task.description} · ${r.state}`,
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
      text: `Use the Agent tool with subagent_type ${type} for this request:\n${match[2]}`,
    };
  });
}
