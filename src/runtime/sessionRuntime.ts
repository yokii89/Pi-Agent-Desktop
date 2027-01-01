import fs from "node:fs";
import type {
  AgentSessionServices,
  CreateAgentSessionRuntimeFactory,
} from "@earendil-works/pi-coding-agent";
import {
  type AgentCommand,
  type AgentOutput,
  type AgentTarget,
  SESSION_EVENT_TYPES,
} from "../shared/agent/protocol";
import { computerPermission, subscribeComputerAccess } from "./computerAccess";
import type { ExtensionUiBridge } from "./extensionUiBridge";
import { type PiSdk, runtimeSettings } from "./runtimeSettings";
import { modelList, runCommand } from "./sessionCommands";
import type { ComputerTaskService } from "./taskServices/computer";
import { SessionTaskScope } from "./taskServices/scope";

type Send = (output: AgentOutput) => void;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function cleanupRuntime(operations: (() => unknown)[]): Promise<void> {
  const errors: unknown[] = [];
  for (const operation of operations) {
    try {
      await operation();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length)
    throw new AggregateError(
      errors,
      `Runtime cleanup failed: ${errors.map(errorMessage).join("; ")}`,
    );
}

async function rethrowAfterCleanup(error: unknown, cleanup: () => Promise<void>): Promise<never> {
  try {
    await cleanup();
  } catch (cleanupError) {
    // Keep the startup failure visible when releasing partially opened services also fails.
    throw new AggregateError(
      [error, cleanupError],
      `${errorMessage(error)}; cleanup failed: ${errorMessage(cleanupError)}`,
      { cause: error },
    );
  }
  throw error;
}

export interface AgentRuntime {
  run(command: AgentCommand, accepted: (result: unknown) => void): Promise<unknown>;
  dispose(): Promise<void>;
}

async function loadServices(
  sdk: PiSdk,
  cwd: string,
  agentDir: string,
  send: Send,
  target: AgentTarget,
  tasks?: SessionTaskScope,
): Promise<AgentSessionServices> {
  const isWorker = target.kind === "worker";
  // noExtensions 只过滤最终加载集合，SDK 仍会解析设置里的包。Worker 用空设置避免自动安装。
  const settingsManager = isWorker
    ? sdk.SettingsManager.inMemory({}, { projectTrusted: false })
    : runtimeSettings(sdk, cwd, agentDir);
  const services = await sdk.createAgentSessionServices({
    cwd,
    agentDir,
    settingsManager,
    modelRuntimeSignal: AbortSignal.timeout(15_000),
    resourceLoaderOptions: isWorker
      ? {
          noExtensions: true,
          additionalExtensionPaths: target.extensionPaths,
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true,
        }
      : {
          packageCommandOutput: "capture",
          // 与 CLI 一致地允许用户禁用 builtin:…，或由同名第三方工具取代。
          extensionFactories: [
            ...(await (
              await import("./native/index.js")
            ).nativeExtensions(
              sdk,
              target.kind === "models" ? "models" : "session",
              settingsManager.getShellPath(),
              tasks,
            )),
            {
              name: "codemode",
              factory: sdk.createCodemodeExtension(),
              builtin: true,
              replaceable: true,
            },
            {
              name: "tool-search",
              factory: sdk.createToolSearchExtension(),
              builtin: true,
              replaceable: true,
            },
            { name: "mcp", factory: sdk.createMcpExtension(), builtin: true, replaceable: true },
          ],
        },
  });
  for (const { message } of services.diagnostics) send({ kind: "warning", message });
  for (const { path, error } of services.resourceLoader.getExtensions().errors) {
    send({ kind: "extensionError", detail: { extensionPath: path, event: "load", error } });
  }
  return services;
}

function openHistory(sdk: PiSdk, cwd: string, target: Exclude<AgentTarget, { kind: "models" }>) {
  const dir = process.env.PI_CODING_AGENT_SESSION_DIR || undefined;
  switch (target.kind) {
    case "worker":
      return sdk.SessionManager.inMemory(cwd);
    case "create":
      return sdk.SessionManager.create(cwd, dir);
    case "resume": {
      // SessionManager.open 会在文件不存在时新建；恢复失败不能静默变成空会话。
      const file = fs.statSync(target.file);
      if (!file.isFile() || !file.size) throw new Error("Invalid session file");
      return sdk.SessionManager.open(target.file, dir, cwd);
    }
    case "fork":
      return sdk.SessionManager.forkFrom(target.sourceFile, cwd, dir, { id: target.newId });
  }
}

/** 每个 utilityProcess 只调用一次。NodeNext 在 CommonJS 入口中保留原生 ESM import。 */
export async function openRuntime(
  target: AgentTarget,
  ui: ExtensionUiBridge,
  send: Send,
  shutdown: () => void,
): Promise<AgentRuntime> {
  const sdk = await import("@earendil-works/pi-coding-agent");
  const cwd = process.cwd();
  const agentDir = sdk.getAgentDir();
  sdk.initTheme(undefined, false);
  if (target.kind === "models") {
    const { modelRuntime, settingsManager } = await loadServices(sdk, cwd, agentDir, send, target);
    let disposing: Promise<void> | undefined;
    return {
      async run(command) {
        if (command.op !== "models") throw new Error("Not a session");
        return modelList(modelRuntime);
      },
      dispose() {
        disposing ??= cleanupRuntime([
          () => modelRuntime.settleCredentialWrites(),
          () => settingsManager.flush(),
        ]);
        return disposing;
      },
    };
  }

  const isWorker = target.kind === "worker";
  // 设置 Worker 没有会话消息流或用户应答入口，View 走原有的 worker 角色旁路。
  if (isWorker) ui.close();
  const tasks = isWorker ? undefined : new SessionTaskScope();
  let openingServices: AgentSessionServices | undefined;
  const create: CreateAgentSessionRuntimeFactory = async ({
    cwd,
    agentDir,
    sessionManager,
    sessionStartEvent,
  }) => {
    const services = await loadServices(sdk, cwd, agentDir, send, target, tasks);
    openingServices = services;
    const result = await sdk.createAgentSessionFromServices({
      services,
      noTools: isWorker ? "all" : undefined,
      sessionManager,
      sessionStartEvent,
    });
    return { ...result, services, diagnostics: services.diagnostics };
  };
  const runtime = await sdk
    .createAgentSessionRuntime(create, {
      cwd,
      agentDir,
      sessionManager: openHistory(sdk, cwd, target),
    })
    .catch((error: unknown) =>
      rethrowAfterCleanup(error, () =>
        cleanupRuntime([
          () => tasks?.close(),
          () => openingServices?.modelRuntime.settleCredentialWrites(),
          () => openingServices?.settingsManager.flush(),
        ]),
      ),
    );
  const { session } = runtime;
  tasks
    ?.find<ComputerTaskService>("computer")
    ?.bindPermission(() => computerPermission(session, tasks));
  const unaccess = subscribeComputerAccess(() => {
    tasks?.find<ComputerTaskService>("computer")?.settle();
    send({ kind: "computerAccessChanged" });
  });
  if (runtime.modelFallbackMessage)
    send({ kind: "warning", message: runtime.modelFallbackMessage });
  const unsubscribe = session.subscribe((event) => {
    if (event.type === "agent_settled") tasks?.find<ComputerTaskService>("computer")?.settle();
    if (!isWorker && SESSION_EVENT_TYPES.has(event.type)) send({ kind: "event", event });
  });
  let disposing: Promise<void> | undefined;
  const dispose = () => {
    // Keep SDK services alive until child work and accepted file writes have drained.
    disposing ??= cleanupRuntime([
      unsubscribe,
      unaccess,
      () => session.abort(),
      () => tasks?.close(),
      () => runtime.dispose(),
      () => runtime.services.settingsManager.flush(),
    ]);
    return disposing;
  };
  try {
    await session.bindExtensions({
      mode: "rpc",
      // Session identity is owned by the desktop. Only in-place reload can keep the current process binding.
      commandContextActions: {
        waitForIdle: () => session.waitForIdle(),
        reload: () => session.reload(),
        newSession: async () => ({ cancelled: true }),
        fork: async () => ({ cancelled: true }),
        switchSession: async () => ({ cancelled: true }),
        navigateTree: async () => ({ cancelled: true }),
      },
      uiContext: ui.context(session.extensionRunner.getUIContext()),
      shutdownHandler: () => setImmediate(shutdown),
      onError: ({ extensionPath, event, error }) =>
        send({ kind: "extensionError", detail: { extensionPath, event, error } }),
    });
  } catch (error) {
    return rethrowAfterCleanup(error, dispose);
  }
  return {
    async run(command, accepted) {
      if (isWorker && command.op !== "state") throw new Error("Not a user session");
      if (command.op === "telegram")
        return (await import("./native/telegram/sessionPort.js")).receiveTelegram(command);
      return runCommand(session, command, accepted, tasks);
    },
    dispose,
  };
}
