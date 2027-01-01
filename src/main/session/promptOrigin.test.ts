import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSdkProcessFixture } from "../../test/sdkProcessFixture";
import {
  abortSession,
  disposeSession,
  getSessionProcessToken,
  listLiveSessions,
  promptSession,
  startSession,
  waitForSessionDisposal,
} from "./piSession";
import { type SessionActivity, subscribeSessionActivity } from "./sessionActivity";

const f = vi.hoisted(() => ({ fork: vi.fn() }));
vi.mock("electron", () => ({ utilityProcess: { fork: f.fork } }));
vi.mock("../window/createMainWindow", () => ({
  getMainWindow: () => ({ webContents: { send: vi.fn() } }),
}));
vi.mock("../settings/settings", () => ({ getSettings: () => ({}) }));
vi.mock("../view/viewHost", () => ({
  ensureViewHost: async () => null,
  closeSessionViews: vi.fn(),
  retainSessionViews: vi.fn(),
}));
vi.mock("../extension/contributionCatalog", () => ({
  getCatalogSnapshot: () => ({ entries: [] }),
}));
let fixture: ReturnType<typeof createSdkProcessFixture>;
let events: SessionActivity[];
let unsubscribe = () => {};
beforeEach(() => {
  fixture = createSdkProcessFixture();
  f.fork.mockReset().mockReturnValue(fixture.child);
  events = [];
  unsubscribe = subscribeSessionActivity((event) => events.push(event));
});
afterEach(async () => {
  const ids = listLiveSessions();
  ids.forEach(disposeSession);
  await Promise.all(ids.map(waitForSessionDisposal));
  unsubscribe();
});

it("publishes host origin synchronously before sending each accepted or queued prompt to its Runtime", async () => {
  const sessionId = await startSession({ cwd: process.cwd() });
  let prompt = 0;
  const inputs: string[] = [];
  fixture.onRequest.mockImplementation(({ id, command }) => {
    if (command.op !== "prompt") return;
    const event = events.at(-1);
    expect(event).toMatchObject({
      sessionId,
      token: getSessionProcessToken(sessionId),
      kind: "input",
      origin: command.origin,
    });
    expect(command.origin?.id).toBeTruthy();
    inputs.push(command.origin?.id ?? "");
    fixture.emit({
      kind: "result",
      id,
      ok: true,
      data: { disposition: ++prompt === 1 ? "started" : "queued" },
    });
  });
  await expect(
    promptSession(sessionId, "private local content", { source: "local" }),
  ).resolves.toBe("started");
  await expect(
    promptSession(sessionId, "private remote content", {
      source: "remote",
      streamingBehavior: "steer",
    }),
  ).resolves.toBe("queued");
  await expect(
    promptSession(sessionId, "private scheduler content", {
      source: "scheduler",
      streamingBehavior: "followUp",
    }),
  ).resolves.toBe("queued");
  expect(new Set(inputs).size).toBe(3);
  expect(
    events.filter((e) => e.kind === "input").map((e) => e.kind === "input" && e.origin.source),
  ).toEqual(["local", "remote", "scheduler"]);
  expect(
    events.filter((e) => e.kind === "accepted").map((e) => e.kind === "accepted" && e.disposition),
  ).toEqual(["started", "queued", "queued"]);
  expect(JSON.stringify(events)).not.toContain("private");
});

it("missing provenance defaults to unknown and abort/disposal revoke before process commands", async () => {
  const sessionId = await startSession({ cwd: process.cwd() });
  fixture.onRequest.mockImplementation(({ id, command }) => {
    if (command.op === "prompt") expect(command.origin?.source).toBe("unknown");
    if (command.op === "abort") expect(events.at(-1)?.kind).toBe("abort");
    fixture.emit({ kind: "result", id, ok: true, data: { disposition: "started" } });
  });
  await promptSession(sessionId, "content");
  await abortSession(sessionId);
  fixture.emit({ kind: "event", event: { type: "agent_settled" } });
  expect(events.at(-1)?.kind).toBe("settled");
  disposeSession(sessionId);
  expect(events.at(-1)?.kind).toBe("exit");
});
