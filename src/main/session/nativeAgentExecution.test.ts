import type { AgentSessionEvent, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentTaskParameters } from "../../runtime/native/agents/parameters";
import type { PiSdk } from "../../runtime/runtimeSettings";
import { runCommand } from "../../runtime/sessionCommands";
import { DEFAULT_TURNS, MAX_TURNS, type Task } from "../../runtime/taskServices/agents/registry";
import { AgentTaskService } from "../../runtime/taskServices/agents/service";
import { SessionTaskScope } from "../../runtime/taskServices/scope";
import { t } from "../../shared/i18n";

type Assistant = Extract<
  Extract<AgentSessionEvent, { type: "message_end" }>["message"],
  { role: "assistant" }
>;
type ChildSession = Awaited<ReturnType<PiSdk["createAgentSession"]>>["session"];
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

function fixture() {
  let listener: (event: AgentSessionEvent) => void = () => {};
  let answer = "";
  let aborted = false;
  let queued = false;
  let behavior = async () => turn("done");
  const unsubscribe = vi.fn();
  const session = {
    isStreaming: false,
    agent: {
      hasQueuedMessages: () => queued,
      finishTurn: undefined as ChildSession["agent"]["finishTurn"],
    },
    subscribe: vi.fn((next: typeof listener) => {
      listener = next;
      return unsubscribe;
    }),
    prompt: vi.fn(async () => {
      session.isStreaming = true;
      listener({ type: "agent_start" });
      await behavior();
      session.isStreaming = false;
    }),
    waitForIdle: vi.fn(async () => {}),
    abort: vi.fn(async () => {
      aborted = true;
    }),
    steer: vi.fn(async () => {
      queued = true;
    }),
    dispose: vi.fn(),
    getLastAssistantText: () => answer,
  };
  async function turn(
    text: string,
    options: { tools?: boolean; stopReason?: Assistant["stopReason"]; errorMessage?: string } = {},
  ) {
    const message: Assistant = {
      role: "assistant",
      content: text ? [{ type: "text", text }] : [],
      api: "openai-completions",
      provider: "fixture",
      model: "fixture",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: options.stopReason ?? "stop",
      errorMessage: options.errorMessage,
      timestamp: 1,
    };
    answer = text;
    listener({ type: "message_end", message });
    const toolResults: Extract<AgentSessionEvent, { type: "turn_end" }>["toolResults"] =
      options.tools
        ? [
            {
              role: "toolResult",
              toolCallId: "read:1",
              toolName: "read",
              content: [{ type: "text", text: "read result" }],
              isError: false,
              timestamp: 1,
            },
          ]
        : [];
    const decision = await session.agent.finishTurn?.({
      message,
      toolResults,
      context: { messages: [], tools: [] },
      newMessages: [],
    });
    listener({ type: "turn_end", message, toolResults });
    if (decision?.action === "end") aborted = true;
  }
  class ModelRuntime {}
  const modelRuntime = new ModelRuntime();
  const settings = {};
  const createAgentSession = vi.fn(
    async (_options: Parameters<PiSdk["createAgentSession"]>[0]) => ({ session }),
  );
  const makeTool = (name: string) => ({
    name,
    label: name,
    description: name,
    parameters: Type.Object({}),
  });
  const sdk = {
    ModelRuntime,
    SettingsManager: { inMemory: vi.fn(() => settings) },
    DefaultResourceLoader: class {
      constructor(readonly options: object) {}
    },
    SessionManager: { inMemory: vi.fn(() => ({})) },
    getAgentDir: () => "fixture-agent",
    createAgentSession,
    createEditToolDefinition: () => makeTool("edit"),
    createWriteToolDefinition: () => makeTool("write"),
  } as unknown as PiSdk;
  const executeTool = vi.fn(async () => ({
    isError: false,
    result: { content: [{ type: "text", text: "saved" }], details: {} },
  }));
  const ctx = {
    cwd: "fixture-project",
    model: { id: "fixture" },
    modelRegistry: { runtime: modelRuntime },
    thinkingLevel: "high",
    tools: [{ name: "edit" }, { name: "write" }],
    executeTool,
  } as unknown as ExtensionToolContext;
  const service = new AgentTaskService(sdk);
  cleanup.push(() => service.close());
  return {
    sdk,
    ctx,
    session,
    createAgentSession,
    executeTool,
    unsubscribe,
    turn,
    service,
    get aborted() {
      return aborted;
    },
    respond(next: () => Promise<void>) {
      behavior = next;
    },
    start(task: Partial<Task> = {}, active = ["edit", "write"], signal?: AbortSignal) {
      return service.start(
        { prompt: "assigned task", description: "fixture", ...task },
        ctx,
        active,
        signal,
      );
    },
  };
}

describe("native agent execution", () => {
  it("runs through the default 100th turn and accepts a final answer on the boundary", async () => {
    const f = fixture();
    f.respond(async () => {
      for (let index = 1; index < DEFAULT_TURNS && !f.aborted; index++)
        await f.turn("working", { tools: true });
      if (!f.aborted) await f.turn("finished at 100");
    });
    const run = f.start();
    await run.done;
    expect(run.state).toBe("completed");
    expect(run.turns).toBe(100);
    expect(run.result).toBe("finished at 100");
    expect(run.task.max_turns).toBe(100);
    expect(agentTaskParameters.properties.max_turns).toMatchObject({ default: 100, maximum: 100 });
    expect(f.createAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: f.ctx.cwd,
        model: f.ctx.model,
        thinkingLevel: "high",
        modelRuntime: Reflect.get(f.ctx.modelRegistry, "runtime"),
        resourceLoader: expect.objectContaining({
          options: expect.objectContaining({
            noExtensions: true,
            noContextFiles: true,
            noSkills: true,
          }),
        }),
      }),
    );
    expect(f.session.dispose).toHaveBeenCalledOnce();
    expect(f.unsubscribe).toHaveBeenCalledOnce();
  });

  it("stops continuation at the turn limit and keeps the latest useful reply", async () => {
    const f = fixture();
    f.respond(async () => {
      for (let index = 0; index < 5 && !f.aborted; index++)
        await f.turn("partial findings", { tools: true });
    });
    const run = f.start({ max_turns: 2 });
    await run.done;
    expect(run.state).toBe("error");
    expect(run.turns).toBe(2);
    expect(run.result).toContain(t("nativeAgents.limit", { limit: 2 }));
    expect(run.result).toContain("partial findings");
    expect(run.steer).toBeUndefined();
  });

  it("counts queued steering as continuation when the last allowed turn has no tools", async () => {
    const f = fixture();
    let run: ReturnType<typeof f.start>;
    f.respond(async () => {
      await run.steer?.("one more thing");
      await f.turn("first answer");
    });
    run = f.start({ max_turns: 1 });
    await run.done;
    expect(f.session.steer).toHaveBeenCalledWith("one more thing", undefined, { source: "rpc" });
    expect(run.state).toBe("error");
    expect(run.result).toContain(t("nativeAgents.limit", { limit: 1 }));
  });

  it.each(["error", "length", "aborted"] as const)(
    "keeps the provider error and partial reply for %s responses",
    async (stopReason) => {
      const f = fixture();
      f.respond(async () =>
        f.turn("useful partial", { stopReason, errorMessage: "provider failure" }),
      );
      const run = f.start();
      await run.done;
      expect(run.state).toBe("error");
      expect(run.result).toContain("provider failure");
      expect(run.result).toContain("useful partial");
    },
  );

  it.each(["Explore", "Plan", "background"] as const)("keeps %s tasks read-only", async (kind) => {
    const f = fixture();
    const run = f.start(
      kind === "background" ? { run_in_background: true } : { subagent_type: kind },
    );
    await run.done;
    const options = f.createAgentSession.mock.calls[0][0] as unknown as Parameters<
      PiSdk["createAgentSession"]
    >[0];
    expect(options).toMatchObject({ tools: ["read", "ls", "find", "grep"], customTools: [] });
    expect(f.executeTool).not.toHaveBeenCalled();
  });

  it("routes enabled foreground writes through the current parent tool pipeline", async () => {
    const f = fixture();
    f.respond(async () => {
      const options = f.createAgentSession.mock.calls[0][0] as unknown as Parameters<
        PiSdk["createAgentSession"]
      >[0];
      const write = options?.customTools?.find((tool) => tool.name === "write");
      const controller = new AbortController();
      await write?.execute(
        "write:1",
        { path: "file.txt", content: "text" },
        controller.signal,
        undefined,
        f.ctx,
      );
      expect(f.executeTool).toHaveBeenCalledWith(
        "write",
        { path: "file.txt", content: "text" },
        { signal: controller.signal },
      );
      expect(options?.tools).not.toContain("edit");
      await f.turn("written");
    });
    const run = f.start({}, ["write"]);
    await run.done;
    expect(run.state).toBe("completed");
    expect(f.executeTool).toHaveBeenCalledOnce();
  });

  it("propagates denied parent writes as failed child tool calls", async () => {
    const f = fixture();
    f.executeTool.mockResolvedValue({
      isError: true,
      result: { content: [{ type: "text", text: "permission denied" }], details: {} },
    });
    f.respond(async () => {
      const options = f.createAgentSession.mock.calls[0][0] as unknown as Parameters<
        PiSdk["createAgentSession"]
      >[0];
      const write = options?.customTools?.find((tool) => tool.name === "write");
      await expect(write?.execute("write:1", {}, undefined, undefined, f.ctx)).rejects.toThrow(
        "permission denied",
      );
      await f.turn("denied");
    });
    await f.start().done;
    expect(f.executeTool).toHaveBeenCalledOnce();
  });

  it("waits for outstanding work before reporting a thrown prompt as settled", async () => {
    const f = fixture();
    let drain!: () => void;
    f.session.abort.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          drain = resolve;
        }),
    );
    f.session.prompt.mockRejectedValue(new Error("prompt failed"));
    const run = f.start();
    await vi.waitFor(() => expect(f.session.abort).toHaveBeenCalledOnce());
    expect(run.state).toBe("running");
    expect(f.session.dispose).not.toHaveBeenCalled();
    drain();
    await run.done;
    expect(run.state).toBe("error");
    expect(run.result).toContain("prompt failed");
    expect(f.session.dispose).toHaveBeenCalledOnce();
  });

  it("cancels during child initialization without sending a prompt and still disposes it", async () => {
    const f = fixture();
    const controller = new AbortController();
    const run = f.start({}, undefined, controller.signal);
    controller.abort();
    await run.done;
    expect(run.state).toBe("stopped");
    expect(f.session.prompt).not.toHaveBeenCalled();
    expect(f.session.dispose).toHaveBeenCalledOnce();
  });

  it("reports background child occupancy even while the parent is idle", async () => {
    const f = fixture();
    let finish!: () => void;
    f.respond(async () => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      await f.turn("done");
    });
    const tasks = new SessionTaskScope();
    tasks.get("agents", () => f.service);
    const parent = { messages: [], isStreaming: false } as unknown as Parameters<
      typeof runCommand
    >[0];
    const run = f.start({ run_in_background: true });
    await vi.waitFor(() => expect(f.session.prompt).toHaveBeenCalledOnce());
    expect(await runCommand(parent, { op: "state" }, vi.fn(), tasks)).toMatchObject({
      isStreaming: false,
      activeTaskCount: 1,
    });
    finish();
    await run.done;
    expect(await runCommand(parent, { op: "state" }, vi.fn(), tasks)).toMatchObject({
      activeTaskCount: 0,
    });
  });

  it("cancels a running foreground task, preserves its reply and rejects further writes", async () => {
    const f = fixture();
    const controller = new AbortController();
    let finish!: () => void;
    f.respond(async () => {
      await f.turn("saved findings", { tools: true });
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      const options = f.createAgentSession.mock.calls[0][0];
      const write = options?.customTools?.find((tool) => tool.name === "write");
      await expect(write?.execute("write:1", {}, undefined, undefined, f.ctx)).rejects.toThrow();
    });
    const run = f.start({}, undefined, controller.signal);
    await vi.waitFor(() => expect(run.turns).toBe(1));
    controller.abort();
    finish();
    await run.done;
    expect(run.state).toBe("stopped");
    expect(run.result).toContain("saved findings");
    expect(f.executeTool).not.toHaveBeenCalled();
    expect(f.session.dispose).toHaveBeenCalledOnce();
  });

  it.each([0, -1, 1.5, MAX_TURNS + 1, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid runtime turn budget %s before starting work",
    (max_turns) => {
      const f = fixture();
      expect(() => f.start({ max_turns })).toThrow(t("nativeAgents.invalidTurns", { limit: 100 }));
      expect(f.createAgentSession).not.toHaveBeenCalled();
      expect(f.service.registry.runs.size).toBe(0);
    },
  );
});
