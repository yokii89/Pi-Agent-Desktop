import { afterEach, describe, expect, it, vi } from "vitest";
import type { PiAgentEvent, SessionPushMessage } from "../../shared/ipc";
import type { SavedTurnFileChanges } from "../../shared/turnFileChanges";

const mocks = vi.hoisted(() => ({
  snapshot: vi.fn(),
  status: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
}));
vi.mock("./gitService", () => ({ gitService: { snapshot: mocks.snapshot, status: mocks.status } }));
vi.mock("./settingsService", () => ({ settingsService: { get: mocks.get, set: mocks.set } }));

afterEach(() => vi.restoreAllMocks());

async function harness(initial: SavedTurnFileChanges[] = []) {
  vi.resetModules();
  mocks.snapshot
    .mockReset()
    .mockResolvedValue({ treeOid: "tree", headOid: "head", repoRoot: "D:/repo" });
  mocks.status.mockReset().mockResolvedValue({
    repoRoot: "D:/repo",
    headOid: "head",
    changes: [],
    snapshotChanges: [
      {
        path: "deleted.ts",
        oldPath: null,
        layer: "unstaged",
        status: "deleted",
        additions: 0,
        deletions: 5,
      },
    ],
  });
  let saved = initial;
  mocks.get.mockReset().mockImplementation(async () => ({ turnFileChangesHistory: saved }));
  mocks.set
    .mockReset()
    .mockImplementation(async (patch: { turnFileChangesHistory: SavedTurnFileChanges[] }) => {
      saved = patch.turnFileChangesHistory;
      return { turnFileChangesHistory: saved };
    });
  const { turnFileChangesService: service } = await import("./turnFileChangesService");
  const event = (payload: PiAgentEvent) =>
    service.handle({ sessionId: "A", type: "event", payload });
  const start = () => {
    event({ type: "agent_start" });
    event({
      type: "tool_execution_start",
      toolCallId: "first",
      toolName: "bash",
      args: { command: "rm deleted.ts" },
    });
  };
  return { service, event, start, saved: () => saved };
}

describe("turnFileChangesService", () => {
  it("persists a completed shell-only round when its session file is claimed late", async () => {
    const { service, start, saved } = await harness();
    service.register("A", "D:/repo");
    await service.prepare("A");
    start();
    await service.coordinator.settle("A");
    expect(mocks.set).not.toHaveBeenCalled();
    service.bindFile("A", "C:/sessions/a.jsonl");
    const history = await service.history("c:\\SESSIONS\\a.jsonl");
    expect(history[0]).toMatchObject({
      status: "ready",
      anchor: "first",
      files: [{ path: "deleted.ts", deletions: 5 }],
    });
    expect(saved()).toHaveLength(1);
    const restored = await harness(JSON.parse(JSON.stringify(saved())) as SavedTurnFileChanges[]);
    expect(await restored.service.history("C:/sessions/a.jsonl")).toEqual(history);
  });

  it("stderr diagnostics do not prematurely settle a still-running round; exit does", async () => {
    const { service, start } = await harness();
    service.register("A", "D:/repo", "C:/sessions/a.jsonl");
    await service.prepare("A");
    start();
    service.handle({
      sessionId: "A",
      type: "error",
      payload: "diagnostic",
    } satisfies SessionPushMessage);
    expect(service.coordinator.get("A")?.settled).toBe(false);
    service.handle({ sessionId: "A", type: "exit", payload: 1 });
    await service.coordinator.settle("A");
    expect((await service.history("C:/sessions/a.jsonl"))[0].status).toBe("ready");
  });

  it("keeps the live result usable if saving derived statistics fails", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { service, start } = await harness();
    mocks.set.mockResolvedValueOnce(null);
    service.register("A", "D:/repo", "C:/sessions/a.jsonl");
    await service.prepare("A");
    start();
    await service.coordinator.settle("A");
    const history = await service.history("C:/sessions/a.jsonl");
    expect(history[0].files).toHaveLength(1);
    expect(warning).toHaveBeenCalled();
  });
});
