import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionContext, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, it, vi } from "vitest";
import { createRingBuffer } from "../../runtime/native/jobs/infra/ring";
import type { PiSdk } from "../../runtime/runtimeSettings";
import type { AgentRun } from "../../runtime/taskServices/agents/registry";
import { AgentTaskService } from "../../runtime/taskServices/agents/service";
import { createBashTaskService } from "../../runtime/taskServices/bash";

const state = vi.hoisted(() => ({ directory: "", execute: vi.fn() }));
vi.mock("../../runtime/native/jobs/infra/paths", () => ({ jobLogDir: () => state.directory }));
vi.mock("../../runtime/native/jobs/state/persist", () => ({
  loadSnapshot: () => [],
  buildSnapshot: () => ({}),
  saveSnapshot: vi.fn(),
}));
vi.mock("../../runtime/taskServices/agents/child", () => ({
  runChild: (...args: unknown[]) => state.execute(...args),
}));
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  state.execute.mockReset();
  vi.useRealTimers();
});

it("keeps Bash output and pending exit notices across adapter detach and rebind", async () => {
  state.directory = await mkdtemp(join(tmpdir(), "pidesk-task-bash-"));
  const directory = state.directory;
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  vi.useFakeTimers();
  const service = createBashTaskService();
  cleanup.push(() => service.close());
  const context = {
    isIdle: () => true,
    sessionManager: { getSessionId: () => "fixture" },
    ui: { notify: vi.fn() },
  } as unknown as ExtensionContext;
  const old = { sendMessage: vi.fn() };
  const detach = service.attach(old, context);
  const tee = service.tee;
  const ring = createRingBuffer(service.config.output);
  const job = service.registry.create({
    command: "fixture",
    mode: "long",
    reason: "test",
    kill: vi.fn(),
    ring,
  });
  job.markDetached();
  detach();
  ring.append("finished\n");
  service.registry.settle(job.id, { exitCode: 0 });
  await vi.advanceTimersByTimeAsync(6000);
  expect(old.sendMessage).not.toHaveBeenCalled();
  const current = { sendMessage: vi.fn() };
  service.attach(current, context);
  expect(service.tee).toBe(tee);
  expect(service.registry.get(job.id)?.ring.tail(1)).toContain("finished");
  await vi.advanceTimersByTimeAsync(0);
  expect(current.sendMessage).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(10000);
  expect(current.sendMessage).toHaveBeenCalledOnce();
  service.close();
  expect(() => service.attach(current, context)).toThrow(/closed/);
});

it("retains background agent runs and delivers detached completions once to the current adapter", async () => {
  let finish!: (value: string) => void;
  state.execute.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const service = new AgentTaskService({} as PiSdk);
  cleanup.push(() => service.close());
  const old = { changed: vi.fn(), completed: vi.fn() };
  const detach = service.attach(old);
  const signal = new AbortController();
  const run = service.start(
    { prompt: "test", description: "test", run_in_background: true },
    {} as ExtensionToolContext,
    [],
    signal.signal,
  );
  detach();
  signal.abort();
  expect(run.controller.signal.aborted).toBe(false);
  finish("result");
  await run.done;
  expect(old.completed).not.toHaveBeenCalled();
  const current = { changed: vi.fn(), completed: vi.fn() };
  const release = service.attach(current);
  expect(current.completed).toHaveBeenCalledExactlyOnceWith(run);
  expect(service.registry.find(run.id).result).toBe("result");
  release();
  service.attach(current);
  expect(current.completed).toHaveBeenCalledOnce();
});

it("stops and drains agent tasks at session shutdown without notifying the old adapter", async () => {
  state.execute.mockImplementation(
    (_sdk: PiSdk, _ctx: ExtensionToolContext, run: AgentRun) =>
      new Promise<string>((resolve) => {
        run.controller.signal.addEventListener("abort", () => resolve("stopped"), { once: true });
      }),
  );
  const service = new AgentTaskService({} as PiSdk);
  const observer = { changed: vi.fn(), completed: vi.fn() };
  service.attach(observer);
  const run = service.start(
    { prompt: "test", description: "test", run_in_background: true },
    {} as ExtensionToolContext,
    [],
  );
  await service.close();
  expect(run.state).toBe("stopped");
  expect(observer.completed).not.toHaveBeenCalled();
  expect(service.registry.runs.size).toBe(0);
});

it("keeps agent results when the View or message binding fails", async () => {
  state.execute.mockResolvedValue("result");
  const service = new AgentTaskService({} as PiSdk);
  cleanup.push(() => service.close());
  service.attach({
    changed() {
      throw new Error("View closed");
    },
    completed() {
      throw new Error("Binding closed");
    },
  });
  const run = service.start(
    { prompt: "test", description: "test", run_in_background: true },
    {} as ExtensionToolContext,
    [],
  );
  await expect(run.done).resolves.toBeUndefined();
  expect(run.state).toBe("completed");
  const current = { changed: vi.fn(), completed: vi.fn() };
  service.attach(current);
  expect(current.completed).toHaveBeenCalledExactlyOnceWith(run);
});
