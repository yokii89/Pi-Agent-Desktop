import type {
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { afterEach, expect, it, vi } from "vitest";
import { agents } from "../../runtime/native/agents";
import type { PiSdk } from "../../runtime/runtimeSettings";
import type { AgentRun, Task } from "../../runtime/taskServices/agents/registry";
import { AgentTaskService } from "../../runtime/taskServices/agents/service";

const child = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("../../runtime/taskServices/agents/child", () => ({
  runChild: (...args: unknown[]) => child.execute(...args),
}));
vi.mock("../../runtime/native/agents/panel", () => ({ createAgentPanel: () => undefined }));
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
  child.execute.mockReset();
});

function fixture() {
  const tools = new Map<string, ToolDefinition>();
  const handlers = new Map<string, () => void>();
  const service = new AgentTaskService({} as PiSdk);
  const pi = {
    registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool),
    registerCommand: vi.fn(),
    on: (name: string, handler: () => void) => handlers.set(name, handler),
    getActiveTools: () => [],
    events: { emit: vi.fn() },
    sendMessage: vi.fn(),
  };
  agents(pi as unknown as ExtensionAPI, true, service);
  handlers.get("session_start")?.();
  cleanup.push(async () => {
    handlers.get("session_shutdown")?.();
    await service.close();
  });
  return {
    pi,
    service,
    invoke(name: string, args: object, signal?: AbortSignal) {
      const tool = tools.get(name);
      if (!tool) throw new Error(`Missing tool ${name}`);
      return tool.execute("parent:1", args, signal, undefined, {} as ExtensionToolContext);
    },
  };
}

it.each(["error", "stopped"] as const)(
  "marks %s agent execution and result lookup as tool errors",
  async (state) => {
    const f = fixture();
    child.execute.mockImplementation(
      async (_sdk: PiSdk, _ctx: ExtensionToolContext, run: AgentRun) => {
        if (state === "stopped") run.stop();
        throw new Error("child failed");
      },
    );
    const result = await f.invoke("Agent", { prompt: "task", description: "test" });
    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ status: state, maxTurns: 100 });
    const run = [...f.service.registry.runs.values()][0];
    const lookup = await f.invoke("get_subagent_result", { agent_id: run.id });
    expect(lookup.isError).toBe(true);
    expect(lookup.details).toMatchObject({ id: run.id, status: state });
  },
);

it("returns a running background ID and delivers a failed completion to the parent", async () => {
  const f = fixture();
  let fail!: (reason: Error) => void;
  child.execute.mockImplementation(
    () =>
      new Promise<string>((_resolve, reject) => {
        fail = reject;
      }),
  );
  const result = await f.invoke("Agent", {
    prompt: "task",
    description: "background",
    run_in_background: true,
  });
  expect(result.isError).toBe(false);
  expect(result.details).toMatchObject({ status: "running" });
  fail(new Error("background failed"));
  const run = [...f.service.registry.runs.values()][0];
  await run.done;
  expect(f.pi.sendMessage).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      customType: "subagent-result",
      details: expect.objectContaining({ id: run.id, status: "error" }),
    }),
    { triggerTurn: true, deliverAs: "followUp" },
  );
});

it("returns parallel results in input order with per-task identity and partial failure", async () => {
  const f = fixture();
  let finishFirst!: (text: string) => void;
  child.execute.mockImplementation((_sdk: PiSdk, _ctx: ExtensionToolContext, run: AgentRun) => {
    if (run.task.name === "first")
      return new Promise<string>((resolve) => {
        finishFirst = resolve;
      });
    if (run.task.name === "failed") throw new Error("second task failed");
    return Promise.resolve("third result");
  });
  const result = f.invoke("SubagentWorkflow", {
    tasks: [
      { prompt: "one", description: "first task", name: "first", run_in_background: true },
      { prompt: "two", description: "second task", name: "failed" },
      { prompt: "three", description: "third task", name: "third" },
      { prompt: "four", description: "duplicate task", name: "third" },
    ] satisfies Task[],
  });
  expect(f.service.registry.runs.size).toBe(3);
  finishFirst("first result");
  const settled = await result;
  expect(settled.isError).toBe(true);
  expect(settled.content).toEqual([
    { type: "text", text: expect.stringContaining("first result") },
    { type: "text", text: expect.stringContaining("second task failed") },
    { type: "text", text: expect.stringContaining("third result") },
    { type: "text", text: expect.stringContaining("duplicate task") },
  ]);
  expect(settled.details).toMatchObject({
    count: 4,
    results: [
      { name: "first", status: "completed" },
      { name: "failed", status: "error" },
      { name: "third", status: "completed" },
      { description: "duplicate task", status: "error" },
    ],
  });
  expect(f.pi.sendMessage).not.toHaveBeenCalled();
  expect(
    [...f.service.registry.runs.values()].every((run) => run.task.run_in_background === false),
  ).toBe(true);
});

it("marks an entirely successful workflow as successful", async () => {
  const f = fixture();
  child.execute.mockResolvedValue("done");
  const result = await f.invoke("SubagentWorkflow", {
    tasks: [{ prompt: "one", description: "one" }],
  });
  expect(result.isError).toBe(false);
  expect(result.details).toMatchObject({ count: 1, results: [{ status: "completed" }] });
});
