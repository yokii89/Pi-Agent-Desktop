import type { ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { t } from "../../../shared/i18n";
import type { PiSdk } from "../../runtimeSettings";
import { type AgentRun, DEFAULT_TURNS } from "./registry";

// 后台没有存活的父工具调用，不能借用旧权限；前台修改也必须通过父会话当前的 tool_call 审核。
function mutationTools(
  sdk: PiSdk,
  ctx: ExtensionToolContext,
  run: AgentRun,
  active: string[],
): ToolDefinition[] {
  if (run.task.run_in_background || run.task.subagent_type !== "general-purpose") return [];
  return [sdk.createEditToolDefinition(ctx.cwd), sdk.createWriteToolDefinition(ctx.cwd)]
    .filter(({ name }) => active.includes(name) && ctx.tools.some((tool) => tool.name === name))
    .map(
      ({ name, label, description, parameters }): ToolDefinition => ({
        name,
        label,
        description,
        parameters,
        async execute(_id, args, signal) {
          run.controller.signal.throwIfAborted();
          const outcome = await ctx.executeTool(name, args, { signal });
          if (outcome.isError)
            throw new Error(
              outcome.result.content
                .filter((block) => block.type === "text")
                .map((block) => block.text)
                .join("\n"),
            );
          return outcome.result;
        },
      }),
    );
}

/** 在同一 Runtime 内运行一次独立任务；不重新发现包、加载项目资源或启用命令执行。 */
export async function runChild(
  sdk: PiSdk,
  ctx: ExtensionToolContext,
  run: AgentRun,
  active: string[],
): Promise<string> {
  run.controller.signal.throwIfAborted();
  const { cwd, model, modelRegistry, thinkingLevel } = ctx;
  // SDK 1.10 的 ExtensionContext 只暴露兼容 facade。缺少同一认证运行时就拒绝，不能回退到磁盘默认账号。
  const runtime: unknown = Reflect.get(modelRegistry, "runtime");
  if (!model || !(runtime instanceof sdk.ModelRuntime)) throw new Error(t("nativeAgents.model"));
  const settingsManager = sdk.SettingsManager.inMemory(
    { retry: { enabled: false }, compaction: { enabled: false } },
    { projectTrusted: false },
  );
  // 构造时 SDK 已提供空的 extension runtime；reload 即便 noExtensions 也会解析本机包。
  const resourceLoader = new sdk.DefaultResourceLoader({
    cwd,
    agentDir: sdk.getAgentDir(),
    settingsManager,
    noExtensions: true,
    noContextFiles: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
  });
  const customTools = mutationTools(sdk, ctx, run, active);
  const { session } = await sdk.createAgentSession({
    cwd,
    model,
    modelRuntime: runtime,
    thinkingLevel,
    settingsManager,
    resourceLoader,
    sessionManager: sdk.SessionManager.inMemory(cwd),
    tools: ["read", "ls", "find", "grep", ...customTools.map((tool) => tool.name)],
    customTools,
  });
  const { signal } = run.controller;
  const abort = () => {
    void session.abort().catch(() => undefined);
  };
  signal.addEventListener("abort", abort, { once: true });
  const budget = run.task.max_turns ?? DEFAULT_TURNS;
  let exhausted = false;
  let error: string | undefined;
  const finishTurn = session.agent.finishTurn;
  session.agent.finishTurn = async (turn, turnSignal) => {
    const decision = await finishTurn?.(turn, turnSignal);
    if (run.turns + 1 >= budget) {
      run.steer = undefined;
      exhausted =
        turn.toolResults.length > 0 ||
        session.agent.hasQueuedMessages() ||
        decision?.action === "continue";
      return { action: "end" };
    }
    return decision || undefined;
  };
  const unsubscribe = session.subscribe((event) => {
    if (event.type === "agent_start" && signal.aborted) abort();
    if (event.type === "tool_execution_start") run.log("tool", event.toolName, event.toolName);
    if (event.type === "message_end" && event.message.role === "assistant") {
      run.captureResult(
        event.message.content
          .filter((block) => block.type === "text")
          .map((block) => block.text)
          .join("\n"),
      );
    }
    if (event.type === "turn_end") {
      run.turns++;
      if (event.message.role === "assistant") {
        const failed =
          event.message.stopReason === "error" ||
          event.message.stopReason === "aborted" ||
          event.message.stopReason === "length";
        error = failed ? event.message.errorMessage || t("nativeAgents.error") : undefined;
      }
    }
  });
  try {
    signal.throwIfAborted();
    run.steer = async (text) => {
      signal.throwIfAborted();
      if (!session.isStreaming || run.turns >= budget)
        throw new Error(t("nativeAgents.notRunning"));
      await session.steer(text, undefined, { source: "rpc" });
      run.log("user", text);
    };
    const role =
      run.task.subagent_type === "Plan"
        ? "Provide a concrete implementation plan."
        : run.task.subagent_type === "Explore"
          ? "Research and cite relevant file paths."
          : "Complete the assigned task.";
    await session.prompt(`${role}\n\n${run.task.prompt}`, {
      source: "rpc",
      expandPromptTemplates: false,
    });
    await session.waitForIdle();
    signal.throwIfAborted();
    if (error) throw new Error(error);
    if (exhausted) throw new Error(t("nativeAgents.limit", { limit: budget }));
    const answer = session.getLastAssistantText()?.trim();
    if (!answer) throw new Error(t("nativeAgents.error"));
    return answer;
  } finally {
    run.steer = undefined;
    try {
      // dispose() only signals cancellation; drain outstanding tool calls before settling the task.
      await session.abort();
    } finally {
      signal.removeEventListener("abort", abort);
      unsubscribe();
      session.dispose();
    }
  }
}
