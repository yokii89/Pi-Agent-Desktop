import type { AgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { AgentCommand } from "../shared/agent/protocol";
import { isThinkingLevelId } from "../shared/ipc";
import { nativePlanPath } from "../shared/nativePlan";
import { computerPermission } from "./computerAccess";
import type { ComputerTaskService } from "./taskServices/computer";
import type { SessionTaskScope } from "./taskServices/scope";

type Model = NonNullable<AgentSession["model"]>;

// 模型对象可能带自定义请求头、地址或扩展回调，不能整个发到宿主。
function modelInfo(model: Model) {
  const { provider, id, name, input, reasoning, contextWindow, maxTokens, thinkingLevelMap } =
    model;
  return {
    provider,
    id,
    name,
    input,
    reasoning,
    contextWindow,
    maxTokens,
    thinkingLevelMap,
    label: "label" in model && typeof model.label === "string" ? model.label : undefined,
    rank: "rank" in model && typeof model.rank === "number" ? model.rank : undefined,
  };
}

/** 短连目录与存活会话采用同一份可用模型投影。 */
export function modelList(runtime: ModelRuntime) {
  return { models: runtime.getAvailableSnapshot().map(modelInfo) };
}

function state(session: AgentSession, tasks?: SessionTaskScope) {
  const permission = computerPermission(session, tasks);
  return {
    model: session.model && modelInfo(session.model),
    thinkingLevel: session.thinkingLevel,
    isStreaming: session.isStreaming,
    isCompacting: session.isCompacting,
    isRetrying: session.isRetrying,
    steeringMode: session.steeringMode,
    followUpMode: session.followUpMode,
    sessionFile: session.sessionFile,
    sessionId: session.sessionId,
    sessionName: session.sessionName,
    autoCompactionEnabled: session.autoCompactionEnabled,
    messageCount: session.messages.length,
    pendingMessageCount: session.pendingMessageCount,
    activeTaskCount: tasks?.activeCount ?? 0,
    computerAvailable: permission !== null,
    computerPermission: permission,
    computerGuideAvailable:
      permission !== null &&
      ["computer_request_guide", "computer_demo_step"].every((name) =>
        session.getActiveToolNames().includes(name),
      ),
  };
}

function latestPlanPath(session: AgentSession) {
  const branch = session.sessionManager.getBranch();
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type === "custom" && entry.customType === "yoki-plan") {
      return nativePlanPath((entry.data as { lastPlanPath?: unknown } | undefined)?.lastPlanPath);
    }
  }
  return undefined;
}

function commands(session: AgentSession) {
  const planPath = latestPlanPath(session);
  return {
    commands: [
      ...session.extensionRunner
        .getRegisteredCommands()
        .map(({ invocationName, description, sourceInfo }) => ({
          name: invocationName,
          ...(invocationName === "plan" && sourceInfo.path === "builtin:pidesk-plan" && planPath
            ? { planPath }
            : {}),
          description,
          sourceInfo,
          source: "extension",
        })),
      ...session.promptTemplates.map(({ name, description, sourceInfo }) => ({
        name,
        description,
        sourceInfo,
        source: "prompt",
      })),
      ...session.resourceLoader.getSkills().skills.map(({ name, description, sourceInfo }) => ({
        name: `skill:${name}`,
        description,
        sourceInfo,
        source: "skill",
      })),
    ],
  };
}

/** preflightResult 是受理边界；prompt 的 Promise 要到重试、工具与续跑都完成后才结束。 */
export async function runCommand(
  session: AgentSession,
  command: AgentCommand,
  accepted: (result: unknown) => void,
  tasks?: SessionTaskScope,
): Promise<unknown> {
  switch (command.op) {
    case "state":
      return state(session, tasks);
    case "models":
      return modelList(session.modelRuntime);
    case "messages":
      return { messages: session.messages };
    case "commands":
      return commands(session);
    case "stats":
      return session.getSessionStats();
    case "thinkingLevels":
      return { levels: session.getAvailableThinkingLevels() };
    case "prompt":
      if (
        command.requireIdle &&
        (session.isStreaming ||
          session.isCompacting ||
          session.isRetrying ||
          session.pendingMessageCount > 0 ||
          (tasks?.activeCount ?? 0) > 0)
      )
        throw new Error("VOICE_SESSION_BUSY");
      tasks?.find<ComputerTaskService>("computer")?.acceptInput(command.origin);
      return session.prompt(command.message, {
        images: command.images,
        streamingBehavior: command.streamingBehavior,
        // SDK 1.10 没有 desktop 来源；旧扩展依赖 rpc 分支识别非 TUI 的交互宿主。
        source: "rpc",
        preflightResult: (disposition) => accepted({ disposition }),
      });
    case "abort":
      tasks?.find<ComputerTaskService>("computer")?.settle();
      return session.abort();
    case "guideFeedback": {
      const computer = tasks?.find<ComputerTaskService>("computer");
      if (
        !computer ||
        !session.isStreaming ||
        session.isCompacting ||
        session.pendingMessageCount > 0
      )
        throw new Error("VOICE_GUIDE_CHANGED");
      const disposition = await computer.feedback(
        command.inputId,
        command.callId,
        command.origin,
        () => session.steer(command.message, undefined, { source: "rpc" }),
      );
      return { disposition };
    }
    case "clearQueue":
      return session.clearQueue();
    case "compact":
      return session.compact();
    case "setModel": {
      const model = session.modelRuntime
        .getAvailableSnapshot()
        .find((item) => item.provider === command.provider && item.id === command.modelId);
      if (!model) throw new Error(`Model not found: ${command.provider}/${command.modelId}`);
      await session.setModel(model);
      return modelInfo(model);
    }
    case "setThinking":
      if (!isThinkingLevelId(command.level)) throw new Error("Invalid thinking level");
      return session.setThinkingLevel(command.level);
    case "rename":
      return session.setSessionName(command.name);
    case "exportHtml":
      return { path: await session.exportToHtml(command.outputPath) };
    case "reload":
      tasks?.find<ComputerTaskService>("computer")?.settle();
      // SDK 支持原位重载。绝不按请求里的路径切换到另一份历史，未落盘会话也保留身份。
      return session.reload();
    default:
      throw new Error("Unsupported agent operation");
  }
}
