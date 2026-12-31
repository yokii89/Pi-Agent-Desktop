import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentInput, AgentOutput } from "../../shared/agent/protocol";
import { RUNTIME_READY_TIMEOUT_MS, WORKER_GRACE_EXIT_MS } from "../../shared/contribution";
import {
  __resetWorkerForTests,
  acquireWorkerLease,
  getWorkerStatus,
  releaseWorkerLease,
  reloadWorkerForExtensionChange,
  WORKER_SESSION_ID,
} from "./extensionWorkerManager";

const fake = vi.hoisted(() => ({ fork: vi.fn(), host: vi.fn(), close: vi.fn() }));
vi.mock("electron", () => ({ utilityProcess: { fork: fake.fork } }));
vi.mock("../view/viewHost", () => ({
  ensureViewHost: fake.host,
  getViewHostRendezvousPath: () => "fixture",
  closeSessionViews: fake.close,
}));
vi.mock("./contributionCatalog", () => ({ getCatalogSnapshot: () => ({ entries: [] }) }));

let agentDir: string;

function configurePackages(): string[] {
  for (const name of ["safe", "unsafe", "disabled"]) {
    const dir = path.join(agentDir, name);
    fs.mkdirSync(dir);
    const extensions = ["a.ts", "b.ts", "excluded.ts"];
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ pi: { extensions }, pidesk: { worker: { safe: name !== "unsafe" } } }),
    );
    for (const file of extensions) fs.writeFileSync(path.join(dir, file), "export {};\n");
  }
  const packages = [
    { source: "./safe", extensions: ["-excluded.ts"] },
    "./unsafe",
    { source: "./disabled", extensions: [], skills: [], prompts: [], themes: [] },
  ];
  fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ packages }));
  return ["a.ts", "b.ts"].map((name) => path.join(agentDir, "safe", name));
}

function utility() {
  const child = Object.assign(new EventEmitter(), {
    postMessage: vi.fn<(message: AgentInput) => void>(),
    kill: vi.fn(),
  });
  child.postMessage.mockImplementation((message) => {
    if (message.kind === "stop") child.emit("exit", 0);
  });
  fake.fork.mockReturnValue(child);
  return {
    child,
    emit: (message: AgentOutput) => child.emit("message", message),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  fake.host.mockResolvedValue({});
  agentDir = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-worker-"));
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
});

afterEach(async () => {
  __resetWorkerForTests();
  await vi.runOnlyPendingTimersAsync();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  fs.rmSync(agentDir, { recursive: true, force: true });
});

describe("Extension Worker SDK lifecycle", () => {
  it("shares one worker, opens only enabled worker-safe paths and awaits the matching state result", async () => {
    const extensionPaths = configurePackages();
    const { child, emit } = utility();
    expect(fake.fork).not.toHaveBeenCalled();
    const acquired = Promise.all([acquireWorkerLease(), acquireWorkerLease()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.fork).toHaveBeenCalledTimes(1);
    const [entry, args, options] = fake.fork.mock.calls[0];
    expect(entry).toBe(path.resolve(__dirname, "../../runtime/index.js"));
    expect(args).toEqual([]);
    expect(options.env.PIDESK_VIEW_ROLE).toBe("worker");
    expect(options.env.PIDESK_VIEW_SESSION).toBe(WORKER_SESSION_ID);
    expect(child.postMessage).toHaveBeenNthCalledWith(1, {
      kind: "open",
      target: { kind: "worker", extensionPaths },
    });
    const request = child.postMessage.mock.calls[1]?.[0];
    if (request?.kind !== "request") throw new Error("Missing worker state request");
    expect(request.command).toEqual({ op: "state" });
    emit({ kind: "result", id: request.id + 1, ok: true, data: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(getWorkerStatus().ready).toBe(false);
    emit({ kind: "result", id: request.id, ok: true, data: {} });
    for (const { status } of await acquired) {
      expect(status).toMatchObject({ ready: true, leases: 2, workerSafeExtensionCount: 2 });
    }

    releaseWorkerLease();
    await vi.advanceTimersByTimeAsync(WORKER_GRACE_EXIT_MS);
    expect(getWorkerStatus().running).toBe(true);
    expect(releaseWorkerLease().graceExitScheduled).toBe(true);
    await vi.advanceTimersByTimeAsync(WORKER_GRACE_EXIT_MS - 1);
    expect(getWorkerStatus().running).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(getWorkerStatus().running).toBe(false);
    expect(child.postMessage).toHaveBeenLastCalledWith({ kind: "stop" });
    expect(child.kill).not.toHaveBeenCalled();
    expect(fake.close).toHaveBeenCalledWith(WORKER_SESSION_ID, "session", true);
  });

  it("does not start a runtime or view host for an empty worker", async () => {
    expect((await acquireWorkerLease()).status).toMatchObject({
      leases: 1,
      ready: false,
      running: false,
      workerSafeExtensionCount: 0,
    });
    expect(fake.fork).not.toHaveBeenCalled();
    expect(fake.host).not.toHaveBeenCalled();
  });

  it("stops an unresponsive worker at the deadline and clears its error on empty reload", async () => {
    configurePackages();
    const { child } = utility();
    const acquired = acquireWorkerLease();
    await vi.advanceTimersByTimeAsync(RUNTIME_READY_TIMEOUT_MS);
    expect((await acquired).status).toMatchObject({ ready: false, running: false });
    expect(getWorkerStatus().errorMessage).toContain("超时");
    expect(child.postMessage).toHaveBeenLastCalledWith({ kind: "stop" });
    fs.rmSync(path.join(agentDir, "settings.json"));
    expect(await reloadWorkerForExtensionChange()).toMatchObject({
      leases: 1,
      running: false,
      errorMessage: undefined,
      extensionPaths: [],
    });
    expect(fake.fork).toHaveBeenCalledTimes(1);
  });
});
