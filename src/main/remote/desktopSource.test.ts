import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionPushMessage } from "../../shared/ipc";
import type { RemoteProjectFolder, RemoteSessionConfiguration } from "../../shared/remote/business";

const f = vi.hoisted(() => ({
  projects: [] as { id: string; name: string; dir: string }[],
  projectFolders: [] as RemoteProjectFolder[],
  list: vi.fn(),
  guard: vi.fn(),
  history: vi.fn(),
  fetch: vi.fn(),
  liveId: vi.fn(),
  liveFile: vi.fn(),
  hasSession: vi.fn(),
  meta: vi.fn(),
  state: vi.fn(),
  ensure: vi.fn(),
  prompt: vi.fn(),
}));
vi.mock("../settings/settings", () => ({
  getSettings: () => ({ projects: f.projects, projectFolders: f.projectFolders }),
}));
vi.mock("../session/piInfo", () => ({ getPiAgentDir: () => "C:/pi" }));
vi.mock("../session/sessionHistory", () => ({
  encodeCwdToSessionDir: (cwd: string) =>
    `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`,
  listSessions: f.list,
  getSessionMeta: f.meta,
}));
vi.mock("../session/runtimeCoordinator", () => ({
  listRuntimeSnapshots: () => [],
  getRuntimeState: () => "busy",
  ensureSessionReady: f.ensure,
}));
vi.mock("../session/extensionUi", () => ({ pendingUiRequests: () => [] }));
vi.mock("../session/piSession", () => ({
  liveSessionIdForFile: f.liveId,
  getLiveSessionFile: f.liveFile,
  hasSession: f.hasSession,
  fetchSessionMessages: f.fetch,
  abortSession: vi.fn(),
  fetchSessionState: f.state,
  promptSession: f.prompt,
  respondSessionUi: vi.fn(),
  setSessionName: vi.fn(),
}));
vi.mock("./readAdapter", async (original) => ({
  ...(await original<typeof import("./readAdapter")>()),
  remoteSessionFile: f.guard,
  readRemoteHistory: f.history,
}));

vi.mock("./historySync", async (original) => ({
  ...(await original<typeof import("./historySync")>()),
  RemoteHistoryReader: class {
    async read(file: string, directory: string, root: string) {
      await f.guard(file, directory, root);
      const messages = await f.history(file, directory, root);
      return {
        identity: file,
        messages,
        prefixes: messages.map((message: { id: string }) => message.id),
      };
    }
  },
}));

import { DesktopReadOnlySource } from "./desktopSource";

const summary = () => ({
  file: "C:/pi/sessions/--C--projects-allowed--/history.jsonl",
  cwd: "C:/projects/allowed",
  updatedAt: 1,
  firstUserMessage: "Hello",
  latestUserMessage: "latest prompt",
});
beforeEach(() => {
  vi.resetAllMocks();
  f.projects = [
    { id: "allowed", name: "Allowed", dir: "C:/projects/allowed" },
    { id: "private", name: "Private", dir: "C:/projects/private" },
  ];
  f.projectFolders = [];
  f.list.mockResolvedValue([summary()]);
  f.guard.mockImplementation(async (file: string) => file);
  f.liveId.mockReturnValue(null);
  f.meta.mockResolvedValue({ configuration: {} });
  f.history.mockResolvedValue([{ id: "m_0_0", role: "user", text: "disk", state: "done" }]);
});

afterEach(() => vi.restoreAllMocks());

describe("desktop remote catalog integration", () => {
  it("exposes normalized, bounded folder metadata without dropping empty folders", () => {
    f.projectFolders = [
      {
        id: "folder-work",
        name: "  Research  ",
        icon: "book",
        color: "purple",
        collapsed: true,
        projectIds: ["allowed", "missing", "private"],
      },
      {
        id: "folder-empty",
        name: "Empty",
        icon: "folder",
        color: "default",
        collapsed: false,
        projectIds: [],
      },
    ];
    const source = new DesktopReadOnlySource();
    expect(source.projectFolders()).toEqual([
      {
        id: "folder-work",
        name: "Research",
        icon: "book",
        color: "purple",
        collapsed: true,
        projectIds: ["allowed", "private"],
      },
      {
        id: "folder-empty",
        name: "Empty",
        icon: "folder",
        color: "default",
        collapsed: false,
        projectIds: [],
      },
    ]);
  });

  it("only marks a settled run failure and clears it on a fresh attempt", async () => {
    const source = new DesktopReadOnlySource();
    const sessionId = "live-1";
    f.liveFile.mockReturnValue(summary().file);
    const outcome = async () => (await source.sessions(["allowed"]))[0].lastRunFailed;
    const start = { type: "agent_start" } as const;
    const error = {
      type: "message_end" as const,
      message: { role: "assistant" as const, content: [], stopReason: "error" },
    };
    const settled = { type: "agent_settled" } as const;
    source.observe({
      sessionId,
      type: "eventBatch",
      payload: [start, error, { type: "agent_end", willRetry: true }],
    });
    expect(await outcome()).toBeUndefined();
    source.observe({ sessionId, type: "eventBatch", payload: [start, settled] });
    expect(await outcome()).toBeUndefined();
    source.observe({
      sessionId,
      type: "eventBatch",
      payload: [start, error, { ...settled, aborted: true }],
    });
    expect(await outcome()).toBeUndefined();
    source.observe({ sessionId, type: "eventBatch", payload: [start, error, settled] });
    expect(await outcome()).toBe(true);
    source.observe({ sessionId, type: "event", payload: start });
    expect(await outcome()).toBeUndefined();
    source.observe({ sessionId, type: "error", payload: "stderr" });
    source.observe({ sessionId, type: "exit", payload: 0 });
    expect(await outcome()).toBeUndefined();
    source.observe({ sessionId, type: "event", payload: start });
    f.liveFile.mockReturnValue(null);
    source.observe({ sessionId, type: "exit", payload: 1 });
    expect(await outcome()).toBe(true);
    expect(f.history).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it("shares the settled outcome with notifications without sending the provider detail", async () => {
    const signal = vi.fn();
    const source = new DesktopReadOnlySource(signal);
    f.liveFile.mockReturnValue(summary().file);
    const sessionId = "live-1";
    const outcome = async () => (await source.sessions(["allowed"]))[0].lastRunFailed;
    const start = { type: "agent_start" } as const;
    const settled = { type: "agent_settled" } as const;
    for (const errorMessage of [" Request aborted. ", "请求已中断", "Retry canceled"]) {
      source.observe({
        sessionId,
        type: "eventBatch",
        payload: [
          start,
          {
            type: "message_end",
            message: { role: "assistant", stopReason: "error", content: [], errorMessage },
          },
          settled,
        ],
      });
      expect(signal).toHaveBeenLastCalledWith(sessionId, { kind: "interrupted" });
      expect(await outcome()).toBeUndefined();
    }
    source.observe({
      sessionId,
      type: "eventBatch",
      payload: [
        start,
        {
          type: "auto_retry_end",
          success: false,
          finalError: "private provider error",
        },
      ],
    });
    expect(await outcome()).toBeUndefined();
    source.observe({ sessionId, type: "eventBatch", payload: [settled, settled] });
    expect(signal).toHaveBeenLastCalledWith(sessionId, { kind: "failed", reason: "agent error" });
    expect(signal.mock.calls.filter(([, event]) => event.kind === "failed")).toHaveLength(1);
    expect(await outcome()).toBe(true);
    source.observe({
      sessionId,
      type: "eventBatch",
      payload: [start, { type: "auto_retry_end", success: true }, settled],
    });
    expect(await outcome()).toBeUndefined();
  });

  it("passes remote image and text together to the existing pi prompt path", async () => {
    const source = new DesktopReadOnlySource();
    const [session] = await source.sessions(["allowed"]);
    f.ensure.mockResolvedValue({ sessionId: "runtime" });
    f.prompt.mockResolvedValue("queued");
    const images = [{ type: "image" as const, mimeType: "image/png", data: "YQ==" }];
    expect(await source.send(session, "Look at this", images)).toEqual({ disposition: "queued" });
    expect(f.prompt).toHaveBeenCalledExactlyOnceWith("runtime", "Look at this", {
      source: "remote",
      streamingBehavior: "followUp",
      images,
    });
  });
  it("restores an opaque conversation revision from metadata without reading history", async () => {
    f.meta.mockResolvedValue({ configuration: {}, conversationActivity: "visible-text-hash" });
    const source = new DesktopReadOnlySource();
    const [session] = await source.sessions(["allowed"]);
    const first = await source.conversationRevision(session);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(session).not.toHaveProperty("conversationActivity");
    expect(session).not.toHaveProperty("conversationRevision");
    expect(f.meta).toHaveBeenLastCalledWith(summary().file);
    expect(f.guard).toHaveBeenLastCalledWith(
      summary().file,
      path.join("C:/pi", "sessions", "--C--projects-allowed--"),
      path.join("C:/pi", "sessions"),
    );
    const restored = new DesktopReadOnlySource();
    const [restoredSession] = await restored.sessions(["allowed"]);
    expect(await restored.conversationRevision(restoredSession)).toBe(first);
    f.list.mockResolvedValue([{ ...summary(), updatedAt: 500 }]);
    await source.sessions(["allowed"]);
    expect(await source.conversationRevision(session)).toBe(first);
    f.meta.mockResolvedValue({ configuration: {}, conversationActivity: "new-visible-text-hash" });
    expect(await source.conversationRevision(session)).not.toBe(first);
    expect(f.history).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it("reconciles metadata-only branch changes from the visible history without rereading tool appends", async () => {
    const source = new DesktopReadOnlySource();
    let meta = {
      configuration: {},
      conversationActivity: "same-last-text",
      branchActivity: null as string | null,
    };
    f.meta.mockImplementation(async () => meta);
    const [session] = await source.sessions(["allowed"]);
    const initial = await source.conversationRevision(session);
    expect(f.history).not.toHaveBeenCalled();
    meta = { ...meta, branchActivity: "first-branch" };
    f.history.mockResolvedValue([
      { id: "user", role: "user", text: "Earlier ancestor", state: "done" },
    ]);
    const branched = await source.conversationRevision(session);
    expect(branched).not.toBe(initial);
    expect(f.history).toHaveBeenCalledOnce();
    f.history.mockResolvedValue([
      { id: "user", role: "user", text: "Earlier ancestor", state: "done" },
      { id: "tool", role: "tool", text: "private", state: "done" },
    ]);
    expect(await source.conversationRevision(session)).toBe(branched);
    expect(f.history).toHaveBeenCalledOnce();
    // A branch that only changes tool output has the same actual visible revision.
    meta = { ...meta, branchActivity: "tool-only-branch" };
    expect(await source.conversationRevision(session)).toBe(branched);
    expect(f.history).toHaveBeenCalledTimes(2);
    meta = { ...meta, branchActivity: "back-to-empty" };
    f.history.mockResolvedValue([]);
    expect(await source.conversationRevision(session)).not.toBe(branched);
    const restored = new DesktopReadOnlySource();
    const [restoredSession] = await restored.sessions(["allowed"]);
    expect(await restored.conversationRevision(restoredSession)).toBe(
      await source.conversationRevision(session),
    );
  });

  it("binds empty conversation revisions to the guarded session file", async () => {
    f.list.mockResolvedValue([
      summary(),
      { ...summary(), file: summary().file.replace("history.jsonl", "second.jsonl") },
    ]);
    const source = new DesktopReadOnlySource();
    const [first, second] = await source.sessions(["allowed"]);
    expect(await source.conversationRevision(first)).not.toBe(
      await source.conversationRevision(second),
    );
    f.guard.mockRejectedValueOnce(new Error("unsafe path"));
    await expect(source.conversationRevision(first)).rejects.toThrow("unsafe path");
  });

  it("keeps metadata revisions available for a live session before its file exists", async () => {
    const source = new DesktopReadOnlySource();
    f.list.mockResolvedValue([]);
    f.ensure.mockResolvedValue({ sessionId: "created" });
    f.state.mockResolvedValue({ sessionFile: summary().file });
    f.liveId.mockReturnValue("created");
    f.hasSession.mockReturnValue(true);
    const created = await source.create("allowed", "New", "creation-key");
    f.guard.mockRejectedValue(Object.assign(new Error("not persisted"), { code: "ENOENT" }));
    const revision = await source.conversationRevision(created);
    expect(revision).toMatch(/^[a-f0-9]{64}$/);
    expect(await source.conversationRevision(created)).toBe(revision);
    f.hasSession.mockReturnValue(false);
    await expect(source.conversationRevision(created)).rejects.toThrow("not persisted");
    expect(f.history).not.toHaveBeenCalled();
  });

  it("rechecks project ownership after awaiting conversation metadata", async () => {
    const source = new DesktopReadOnlySource();
    const [session] = await source.sessions(["allowed"]);
    f.meta.mockImplementationOnce(async () => {
      f.projects = [];
      return { conversationActivity: "visible" };
    });
    await expect(source.conversationRevision(session)).rejects.toThrow("RESOURCE_UNAVAILABLE");
  });

  it("lists only selected configured projects using opaque session ids and guarded paths", async () => {
    const source = new DesktopReadOnlySource();
    const sessions = await source.sessions(["allowed", "unknown"]);
    expect(f.list).toHaveBeenCalledExactlyOnceWith("C:/projects/allowed");
    expect(sessions).toHaveLength(1);
    expect(sessions[0].id).toMatch(/^[a-f0-9]{64}$/);
    expect(sessions[0].title).toBe("Hello");
    expect(sessions[0].preview).toBe("latest prompt");
    expect(JSON.stringify(sessions)).not.toContain("C:/");
    expect(f.guard).toHaveBeenCalledWith(
      summary().file,
      path.join("C:/pi", "sessions", "--C--projects-allowed--"),
      path.join("C:/pi", "sessions"),
    );
  });
  it("uses the latest user prompt in the preview and sanitizes it for mobile", async () => {
    f.list.mockResolvedValue([
      { ...summary(), latestUserMessage: "查看 C:\\Users\\secret\\private.txt" },
    ]);
    const source = new DesktopReadOnlySource();

    const [session] = await source.sessions(["allowed"]);

    expect(session.title).toBe("Hello");
    expect(session.preview).toBe("查看 [local path]");
  });
  it("prefers live configuration and only exposes the visible fields", async () => {
    f.meta.mockResolvedValue({ configuration: { modelLabel: "saved", thinkingLevel: "low" } });
    f.liveId.mockReturnValue("live-1");
    f.state.mockResolvedValue({
      model: { name: "Actual model", id: "model-id", apiKey: "private" },
      thinkingLevel: "max",
      sessionFile: summary().file,
      credentials: "private",
    });

    const [session] = await new DesktopReadOnlySource().sessions(["allowed"]);

    expect(f.meta).toHaveBeenCalledWith(summary().file);
    expect(f.state).toHaveBeenCalledExactlyOnceWith("live-1");
    expect(session).toEqual({
      id: expect.any(String),
      projectId: "allowed",
      title: "Hello",
      status: "idle",
      updatedAt: 1,
      preview: "latest prompt",
      modelLabel: "Actual model",
      thinkingLevel: "max",
    });
  });
  it("reuses live configuration across tool ticks while refreshing disk summaries and metadata", async () => {
    const source = new DesktopReadOnlySource();
    f.liveId.mockReturnValue("live-1");
    f.state.mockResolvedValue({ model: { name: "Actual" }, thinkingLevel: "low" });
    await source.sessions(["allowed"]);
    for (let tick = 0; tick < 3; tick++) {
      source.observe({
        sessionId: "live-1",
        type: "eventBatch",
        payload: [
          { type: "tool_execution_start", toolCallId: `${tick}`, toolName: "read" },
          {
            type: "message_end",
            message: { role: "toolResult", content: [{ type: "text", text: "done" }] },
          },
        ],
      });
      f.list.mockResolvedValue([
        { ...summary(), updatedAt: tick + 2, latestUserMessage: `${tick}` },
      ]);
      const [session] = await source.sessions(["allowed"]);
      expect(session).toMatchObject({
        modelLabel: "Actual",
        updatedAt: tick + 2,
        preview: `${tick}`,
      });
    }
    expect(f.state).toHaveBeenCalledExactlyOnceWith("live-1");
    expect(f.list).toHaveBeenCalledTimes(4);
    expect(f.meta).toHaveBeenCalledTimes(4);
  });
  it.each<SessionPushMessage>([
    { sessionId: "live-1", type: "event", payload: { type: "agent_start" } },
    { sessionId: "live-1", type: "event", payload: { type: "session_info_changed" } },
    {
      sessionId: "live-1",
      type: "eventBatch",
      payload: [{ type: "thinking_level_changed", level: "high" }],
    },
    { sessionId: "live-1", type: "exit", payload: 0 },
    { sessionId: "live-1", type: "error", payload: "process error" },
  ])("invalidates configuration on lifecycle and configuration events: %j", async (event) => {
    const source = new DesktopReadOnlySource();
    f.liveId.mockReturnValue("live-1");
    f.state.mockResolvedValue({ model: { name: "Before" }, thinkingLevel: "low" });
    await source.sessions(["allowed"]);
    source.observe({ sessionId: "unrelated", type: "exit", payload: 0 });
    await source.sessions(["allowed"]);
    expect(f.state).toHaveBeenCalledTimes(1);
    expect(source.observe(event)).toBe(true);
    f.state.mockResolvedValue({ model: { name: "After" }, thinkingLevel: "high" });
    expect((await source.sessions(["allowed"]))[0]).toMatchObject({
      modelLabel: "After",
      thinkingLevel: "high",
    });
    await source.sessions(["allowed"]);
    expect(f.state).toHaveBeenCalledTimes(2);
  });
  it("refreshes immediately when saved model or thinking metadata changes, including reversion", async () => {
    const source = new DesktopReadOnlySource();
    f.liveId.mockReturnValue("live-1");
    f.state.mockResolvedValue({ model: { name: "Live" }, thinkingLevel: "high" });
    const saved = { modelLabel: "Saved", thinkingLevel: "low" };
    for (const configuration of [
      saved,
      { ...saved, modelLabel: "Saved new model" },
      { ...saved, thinkingLevel: "max" },
      saved,
    ]) {
      f.meta.mockResolvedValue({ configuration });
      expect((await source.sessions(["allowed"]))[0].modelLabel).toBe("Live");
    }
    expect(f.state).toHaveBeenCalledTimes(4);
  });
  it("expires live configuration after thirty seconds", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(100_000);
    const source = new DesktopReadOnlySource();
    f.liveId.mockReturnValue("live-1");
    f.state.mockResolvedValue({ model: { name: "Before" } });
    await source.sessions(["allowed"]);
    now.mockReturnValue(129_999);
    await source.sessions(["allowed"]);
    expect(f.state).toHaveBeenCalledTimes(1);
    now.mockReturnValue(130_000);
    f.state.mockResolvedValue({ model: { name: "After" } });
    expect((await source.sessions(["allowed"]))[0].modelLabel).toBe("After");
    expect(f.state).toHaveBeenCalledTimes(2);
  });
  it("backs off failed state reads, uses saved configuration, and recovers within thirty seconds", async () => {
    let clock = 100_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const source = new DesktopReadOnlySource();
    f.liveId.mockReturnValue("live-1");
    f.meta.mockResolvedValue({ configuration: { modelLabel: "Saved", thinkingLevel: "off" } });
    f.state.mockRejectedValue(new Error("unavailable"));
    for (const delay of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
      const before = f.state.mock.calls.length;
      expect((await source.sessions(["allowed"]))[0]).toMatchObject({
        modelLabel: "Saved",
        thinkingLevel: "off",
      });
      expect(f.state).toHaveBeenCalledTimes(before + 1);
      clock += delay - 1;
      await source.sessions(["allowed"]);
      expect(f.state).toHaveBeenCalledTimes(before + 1);
      clock++;
    }
    f.state.mockResolvedValue({ model: { name: "Recovered" } });
    expect((await source.sessions(["allowed"]))[0].modelLabel).toBe("Recovered");
    source.observe({ sessionId: "live-1", type: "event", payload: { type: "agent_start" } });
    f.state.mockRejectedValue(new Error("unavailable again"));
    expect((await source.sessions(["allowed"]))[0].modelLabel).toBe("Saved");
  });
  it("does not reuse configuration for a different runtime instance or file", async () => {
    const source = new DesktopReadOnlySource();
    f.liveId.mockReturnValue("live-1");
    f.state.mockResolvedValue({ model: { name: "First" } });
    await source.sessions(["allowed"]);
    f.liveId.mockReturnValue("live-2");
    f.state.mockResolvedValue({ model: { name: "Replacement" } });
    expect((await source.sessions(["allowed"]))[0].modelLabel).toBe("Replacement");
    f.list.mockResolvedValue([{ ...summary(), file: `${summary().file}.other` }]);
    f.state.mockResolvedValue({ model: { name: "Other file" } });
    expect((await source.sessions(["allowed"]))[0].modelLabel).toBe("Other file");
    expect(f.state.mock.calls).toEqual([["live-1"], ["live-2"], ["live-2"]]);
  });
  it("bounds the configuration cache to 512 entries", async () => {
    const source = new DesktopReadOnlySource();
    const summaries = Array.from({ length: 513 }, (_, i) => ({
      ...summary(),
      file: `${summary().file}.${i}`,
    }));
    f.list.mockResolvedValue(summaries);
    f.liveId.mockImplementation((file: string) => file);
    f.state.mockResolvedValue({ model: { name: "Live" } });
    await source.sessions(["allowed"]);
    expect(f.state).toHaveBeenCalledTimes(513);
    f.list.mockResolvedValue([summaries[512]]);
    await source.sessions(["allowed"]);
    expect(f.state).toHaveBeenCalledTimes(513);
    f.list.mockResolvedValue([summaries[0]]);
    await source.sessions(["allowed"]);
    expect(f.state).toHaveBeenCalledTimes(514);
  });
  it("shares a live state read across overlapping scans of different project scopes", async () => {
    const source = new DesktopReadOnlySource();
    f.list.mockImplementation(async (dir: string) => (dir === summary().cwd ? [summary()] : []));
    f.liveId.mockReturnValue("live-1");
    let resolve!: (state: unknown) => void;
    f.state.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const first = source.sessions(["allowed"]);
    const second = source.sessions(["allowed", "private"]);
    await vi.waitFor(() => expect(f.meta).toHaveBeenCalledTimes(2));
    expect(f.state).toHaveBeenCalledTimes(1);
    resolve({ model: { name: "Shared" } });
    const results = await Promise.all([first, second]);
    expect(results.map((sessions) => sessions[0].modelLabel)).toEqual(["Shared", "Shared"]);
    expect(f.state).toHaveBeenCalledTimes(1);
  });
  it("prevents an invalidated in-flight read from overwriting newer configuration", async () => {
    const source = new DesktopReadOnlySource();
    f.list.mockImplementation(async (dir: string) => (dir === summary().cwd ? [summary()] : []));
    f.meta.mockResolvedValue({ configuration: { modelLabel: "Saved" } });
    f.liveId.mockReturnValue("live-1");
    let resolve!: (state: unknown) => void;
    f.state.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const stale = source.sessions(["allowed"]);
    await vi.waitFor(() => expect(f.state).toHaveBeenCalledTimes(1));
    source.observe({ sessionId: "live-1", type: "event", payload: { type: "agent_start" } });
    f.state.mockResolvedValue({ model: { name: "Current" } });
    expect((await source.sessions(["allowed", "private"]))[0].modelLabel).toBe("Current");
    resolve({ model: { name: "Stale" } });
    expect((await stale)[0].modelLabel).toBe("Saved");
    expect((await source.sessions(["allowed"]))[0].modelLabel).toBe("Current");
    expect(f.state).toHaveBeenCalledTimes(2);
  });
  it("falls back to saved configuration when the live state read fails", async () => {
    f.meta.mockResolvedValue({ configuration: { modelLabel: "saved", thinkingLevel: "off" } });
    f.liveId.mockReturnValue("live-1");
    f.state.mockRejectedValue(new Error("process exited"));

    const [session] = await new DesktopReadOnlySource().sessions(["allowed"]);

    expect(session).toMatchObject({ modelLabel: "saved", thinkingLevel: "off" });
    expect(f.ensure).not.toHaveBeenCalled();
  });
  it.each<[unknown, RemoteSessionConfiguration]>([
    [
      { model: { id: "model-id" }, thinkingLevel: "xhigh" },
      { modelLabel: "model-id", thinkingLevel: "xhigh" },
    ],
    [
      { model: { name: " ", id: "model-id" }, thinkingLevel: "high" },
      { modelLabel: "model-id", thinkingLevel: "high" },
    ],
    [{ model: { name: 42, id: null }, thinkingLevel: "invalid" }, {}],
    [{ model: null, thinkingLevel: 42 }, {}],
    [null, {}],
  ])(
    "uses the model id fallback and rejects malformed live values: %j",
    async (state, expected) => {
      f.liveId.mockReturnValue("live-1");
      f.state.mockResolvedValue(state);
      const [session] = await new DesktopReadOnlySource().sessions(["allowed"]);
      expect(session.modelLabel).toBe(expected.modelLabel);
      expect(session.thinkingLevel).toBe(expected.thinkingLevel);
    },
  );
  it("lists saved cold configuration without starting pi or requesting live state", async () => {
    f.meta.mockResolvedValue({ configuration: { modelLabel: "saved", thinkingLevel: "medium" } });
    const [session] = await new DesktopReadOnlySource().sessions(["allowed"]);
    expect(session).toMatchObject({ modelLabel: "saved", thinkingLevel: "medium" });
    expect(f.state).not.toHaveBeenCalled();
    expect(f.ensure).not.toHaveBeenCalled();
  });
  it("omits unknown configuration for old sessions", async () => {
    const [session] = await new DesktopReadOnlySource().sessions(["allowed"]);
    expect(session).not.toHaveProperty("modelLabel");
    expect(session).not.toHaveProperty("thinkingLevel");
  });
  it.each([false, true])(
    "sanitizes and bounds model labels from disk or live state (%s)",
    async (live) => {
      const modelLabel = `model C:\\Users\\secret\\private.txt ${"x".repeat(300)}`;
      if (live) {
        f.liveId.mockReturnValue("live-1");
        f.state.mockResolvedValue({ model: { name: modelLabel } });
      } else f.meta.mockResolvedValue({ configuration: { modelLabel } });
      const [session] = await new DesktopReadOnlySource().sessions(["allowed"]);
      expect(session.modelLabel).toBe(`model [local path] ${"x".repeat(300)}`.slice(0, 256));
    },
  );
  it("refreshes configuration for thinking and session info events, including batches", async () => {
    const source = new DesktopReadOnlySource();
    f.liveId.mockReturnValue("live-1");
    f.state.mockResolvedValue({ model: { name: "Actual" }, thinkingLevel: "low" });
    expect((await source.sessions(["allowed"]))[0].thinkingLevel).toBe("low");
    expect(
      source.observe({
        sessionId: "live-1",
        type: "event",
        payload: { type: "thinking_level_changed", level: "high" },
      }),
    ).toBe(true);
    f.state.mockResolvedValue({ model: { name: "Actual" }, thinkingLevel: "high" });
    expect((await source.sessions(["allowed"]))[0].thinkingLevel).toBe("high");
    expect(
      source.observe({
        sessionId: "live-1",
        type: "eventBatch",
        payload: [{ type: "thinking_level_changed", level: "high" }],
      }),
    ).toBe(true);
    expect(
      source.observe({
        sessionId: "live-1",
        type: "event",
        payload: { type: "session_info_changed", name: "Renamed" },
      }),
    ).toBe(true);
    expect(source.observe({ sessionId: "live-1", type: "eventBatch", payload: [] })).toBe(false);
  });
  it.each(["removed", "replaced"])(
    "hides projects %s while fetching live configuration",
    async (change) => {
      const source = new DesktopReadOnlySource();
      f.liveId.mockReturnValue("live-1");
      f.state.mockImplementation(async () => {
        f.projects = change === "removed" ? [] : [{ id: "allowed", name: "New", dir: "C:/new" }];
        return { model: { name: "Must not escape" }, thinkingLevel: "high" };
      });
      expect(await source.sessions(["allowed"])).toEqual([]);
      expect(await source.notificationSession("live-1", ["allowed"])).toBeNull();
    },
  );
  it("reuses the create state read for the returned configuration", async () => {
    f.ensure.mockResolvedValue({ sessionId: "created" });
    f.state.mockResolvedValue({
      sessionFile: summary().file,
      model: { name: "Created model" },
      thinkingLevel: "minimal",
    });
    const session = await new DesktopReadOnlySource().create("allowed", "New", "creation-key");
    expect(session).toMatchObject({ modelLabel: "Created model", thinkingLevel: "minimal" });
    expect(f.state).toHaveBeenCalledExactlyOnceWith("created");
  });
  it.each([false, true])(
    "seeds subsequent scans from the create state read (persisted: %s)",
    async (persisted) => {
      const source = new DesktopReadOnlySource();
      f.list.mockResolvedValue(persisted ? [summary()] : []);
      f.ensure.mockResolvedValue({ sessionId: "created" });
      f.liveId.mockReturnValue("created");
      f.hasSession.mockReturnValue(true);
      f.state.mockResolvedValue({
        sessionFile: summary().file,
        model: { name: "Created model" },
        thinkingLevel: "minimal",
      });
      await source.create("allowed", "New", "creation-key");
      for (let tick = 0; tick < 3; tick++)
        expect((await source.sessions(["allowed"]))[0]).toMatchObject({
          modelLabel: "Created model",
          thinkingLevel: "minimal",
        });
      expect(f.state).toHaveBeenCalledExactlyOnceWith("created");
    },
  );
  it("does not seed create state invalidated while the RPC was pending", async () => {
    const source = new DesktopReadOnlySource();
    f.ensure.mockResolvedValue({ sessionId: "created" });
    f.liveId.mockReturnValue("created");
    f.state.mockImplementationOnce(async () => {
      source.observe({ sessionId: "created", type: "event", payload: { type: "agent_start" } });
      return { sessionFile: summary().file, model: { name: "Stale" } };
    });
    await source.create("allowed", "New", "creation-key");
    f.state.mockResolvedValue({ model: { name: "Current" } });
    expect((await source.sessions(["allowed"]))[0].modelLabel).toBe("Current");
    expect(f.state).toHaveBeenCalledTimes(2);
  });
  it("refreshes unpersisted model and thinking configuration via events, metadata, and TTL", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(100_000);
    const source = new DesktopReadOnlySource();
    f.list.mockResolvedValue([]);
    f.ensure.mockResolvedValue({ sessionId: "created" });
    f.liveId.mockReturnValue("created");
    f.hasSession.mockReturnValue(true);
    f.state.mockResolvedValue({
      sessionFile: summary().file,
      model: { name: "Created" },
      thinkingLevel: "low",
    });
    await source.create("allowed", "New", "creation-key");
    source.observe({
      sessionId: "created",
      type: "event",
      payload: { type: "thinking_level_changed", level: "high" },
    });
    f.state.mockResolvedValue({ model: { name: "Changed" }, thinkingLevel: "high" });
    expect((await source.sessions(["allowed"]))[0]).toMatchObject({
      modelLabel: "Changed",
      thinkingLevel: "high",
    });
    f.meta.mockResolvedValue({ configuration: { modelLabel: "Saved", thinkingLevel: "max" } });
    f.state.mockResolvedValue({ model: { name: "Metadata changed" }, thinkingLevel: "max" });
    expect((await source.sessions(["allowed"]))[0]).toMatchObject({
      modelLabel: "Metadata changed",
      thinkingLevel: "max",
    });
    now.mockReturnValue(130_000);
    f.state.mockResolvedValue({ model: { name: "TTL changed" }, thinkingLevel: "off" });
    expect((await source.sessions(["allowed"]))[0]).toMatchObject({
      modelLabel: "TTL changed",
      thinkingLevel: "off",
    });
    expect(f.state).toHaveBeenCalledTimes(4);
  });
  it.each(["exit", "replacement", "removed", "replaced"])(
    "drops unpersisted sessions invalidated during a configuration refresh: %s",
    async (change) => {
      const source = new DesktopReadOnlySource();
      f.list.mockResolvedValue([]);
      f.ensure.mockResolvedValue({ sessionId: "created" });
      f.liveId.mockReturnValue("created");
      f.hasSession.mockReturnValue(true);
      f.state.mockResolvedValue({ sessionFile: summary().file, model: { name: "Created" } });
      const created = await source.create("allowed", "New", "creation-key");
      source.observe({ sessionId: "created", type: "event", payload: { type: "agent_start" } });
      f.state.mockImplementationOnce(async () => {
        if (change === "exit") {
          f.hasSession.mockReturnValue(false);
          source.observe({ sessionId: "created", type: "exit", payload: 0 });
        } else if (change === "replacement") f.liveId.mockReturnValue("replacement");
        else
          f.projects = change === "removed" ? [] : [{ id: "allowed", name: "New", dir: "C:/new" }];
        return { model: { name: "Must not escape" } };
      });
      expect(await source.sessions(["allowed"])).toEqual([]);
      await expect(source.messages(created)).rejects.toThrow("RESOURCE_UNAVAILABLE");
    },
  );
  it.each([null, "replacement"])(
    "discards live configuration if a saved session runtime changes during refresh: %s",
    async (replacement) => {
      const source = new DesktopReadOnlySource();
      f.liveId.mockReturnValue("live-1");
      f.meta.mockResolvedValue({ configuration: { modelLabel: "Saved", thinkingLevel: "off" } });
      f.state.mockImplementationOnce(async () => {
        f.liveId.mockReturnValue(replacement);
        return { model: { name: "Stale" }, thinkingLevel: "high" };
      });
      expect((await source.sessions(["allowed"]))[0]).toMatchObject({
        modelLabel: "Saved",
        thinkingLevel: "off",
      });
      if (replacement) {
        f.state.mockResolvedValue({ model: { name: "Replacement" } });
        expect((await source.sessions(["allowed"]))[0].modelLabel).toBe("Replacement");
        expect(f.state).toHaveBeenLastCalledWith(replacement);
      }
    },
  );
  it("keeps a new live session available until pi writes its first conversation message", async () => {
    const source = new DesktopReadOnlySource();
    f.list.mockResolvedValue([]);
    f.ensure.mockResolvedValue({ sessionId: "created" });
    f.state.mockResolvedValue({ sessionFile: summary().file, model: { name: "Created model" } });
    f.liveId.mockReturnValue("created");
    f.hasSession.mockReturnValue(true);
    const created = await source.create("allowed", "New", "creation-key");

    expect(await source.sessions(["allowed"])).toEqual([created]);
    expect(await source.sessions(["private"])).toEqual([]);
    expect(await source.sessions(["allowed"])).toEqual([created]);
    f.history.mockRejectedValue(Object.assign(new Error("not persisted"), { code: "ENOENT" }));
    await expect(source.history(created)).resolves.toMatchObject({
      view: { messages: [], prefixes: [] },
      tail: { messages: [] },
    });
    f.prompt.mockResolvedValue("sent");
    await expect(source.send(created, "First prompt")).resolves.toEqual({ disposition: "sent" });
    expect(f.ensure).toHaveBeenLastCalledWith({
      sessionId: "created",
      sessionFile: summary().file,
      cwd: "C:/projects/allowed",
      reason: "send",
    });
    expect(f.prompt).toHaveBeenCalledExactlyOnceWith("created", "First prompt", {
      source: "remote",
      streamingBehavior: "followUp",
    });

    f.list.mockResolvedValue([summary()]);
    f.history.mockResolvedValue([
      { id: "saved", role: "user", text: "First prompt", state: "done" },
    ]);
    const [persisted] = await source.sessions(["allowed"]);
    expect(persisted.id).toBe(created.id);
    expect(persisted.title).toBe("Hello");
    expect(await source.messages(persisted)).toMatchObject([{ id: "saved", text: "First prompt" }]);
    f.list.mockResolvedValue([]);
    expect(await source.sessions(["allowed"])).toEqual([]);
  });
  it.each(["exit", "replacement", "removed", "replaced"])(
    "drops unpersisted sessions after runtime or project changes: %s",
    async (change) => {
      const source = new DesktopReadOnlySource();
      f.list.mockResolvedValue([]);
      f.ensure.mockResolvedValue({ sessionId: "created" });
      f.state.mockResolvedValue({ sessionFile: summary().file });
      f.liveId.mockReturnValue("created");
      f.hasSession.mockReturnValue(true);
      const created = await source.create("allowed", "New", "creation-key");
      expect(await source.sessions(["allowed"])).toHaveLength(1);
      if (change === "exit") f.hasSession.mockReturnValue(false);
      else if (change === "replacement") f.liveId.mockReturnValue("other");
      else f.projects = change === "removed" ? [] : [{ id: "allowed", name: "New", dir: "C:/new" }];

      expect(await source.sessions(["allowed"])).toEqual([]);
      await expect(source.messages(created)).rejects.toThrow("RESOURCE_UNAVAILABLE");
    },
  );
  it("does not hide history errors other than a missing new session file", async () => {
    const source = new DesktopReadOnlySource();
    f.list.mockResolvedValue([]);
    f.ensure.mockResolvedValue({ sessionId: "created" });
    f.state.mockResolvedValue({ sessionFile: summary().file });
    f.liveId.mockReturnValue("created");
    f.hasSession.mockReturnValue(true);
    const created = await source.create("allowed", "New", "creation-key");
    await source.sessions(["allowed"]);
    f.history.mockRejectedValue(Object.assign(new Error("access denied"), { code: "EACCES" }));
    await expect(source.history(created)).rejects.toThrow("access denied");
  });
  it("rejects creation if the project is replaced during metadata loading", async () => {
    f.ensure.mockResolvedValue({ sessionId: "created" });
    f.state.mockResolvedValue({ sessionFile: summary().file });
    f.meta.mockImplementation(async () => {
      f.projects = [{ id: "allowed", name: "New", dir: "C:/new" }];
      return { configuration: {} };
    });
    await expect(
      new DesktopReadOnlySource().create("allowed", "New", "creation-key"),
    ).rejects.toThrow("RESOURCE_UNAVAILABLE");
  });
  it("maps runtime sessions to notifications only within their configured project scope", async () => {
    const source = new DesktopReadOnlySource();
    f.liveId.mockReturnValue("live-1");
    await source.sessions(["allowed"]);
    await expect(source.notificationSession("live-1", ["allowed"])).resolves.toEqual({
      id: expect.any(String),
      title: "Hello",
      projectId: "allowed",
    });
    await expect(source.notificationSession("live-1", ["private"])).resolves.toBeNull();
    f.projects = [{ id: "allowed", name: "Allowed", dir: "C:/projects/replaced" }];
    await expect(source.notificationSession("live-1", ["allowed"])).resolves.toBeNull();
  });
  it("shares the catalog scan between concurrent session and interaction reads only", async () => {
    const source = new DesktopReadOnlySource();
    const [sessions, interactions] = await Promise.all([
      source.sessions(["allowed", "unknown"]),
      source.interactions(["unknown", "allowed", "allowed"]),
    ]);
    expect(sessions).toHaveLength(1);
    expect(interactions).toEqual([]);
    expect(f.list).toHaveBeenCalledTimes(1);
    expect(f.guard).toHaveBeenCalledTimes(1);

    f.list.mockResolvedValue([]);
    expect(await source.sessions(["allowed"])).toEqual([]);
    expect(f.list).toHaveBeenCalledTimes(2);
    await expect(source.messages(sessions[0])).rejects.toThrow("RESOURCE_UNAVAILABLE");
  });
  it("retries a failed shared scan instead of retaining the rejected promise", async () => {
    const source = new DesktopReadOnlySource();
    f.list.mockRejectedValueOnce(new Error("disk unavailable"));
    const results = await Promise.allSettled([
      source.sessions(["allowed"]),
      source.interactions(["allowed"]),
    ]);
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(f.list).toHaveBeenCalledTimes(1);
    expect(await source.sessions(["allowed"])).toHaveLength(1);
    expect(f.list).toHaveBeenCalledTimes(2);
  });
  it("keeps concurrent scans of different project scopes isolated", async () => {
    const source = new DesktopReadOnlySource();
    f.list.mockImplementation(async (dir: string) => [
      { ...summary(), cwd: dir, file: `${dir}/history.jsonl` },
    ]);
    const [allowed, privateSessions] = await Promise.all([
      source.sessions(["allowed"]),
      source.sessions(["private"]),
    ]);
    expect(allowed.map((session) => session.projectId)).toEqual(["allowed"]);
    expect(privateSessions.map((session) => session.projectId)).toEqual(["private"]);
    expect(f.list).toHaveBeenCalledTimes(2);
  });
  it("does not share scans across changes to a configured project directory", async () => {
    const source = new DesktopReadOnlySource();
    let resolve!: (items: ReturnType<typeof summary>[]) => void;
    f.list.mockReturnValueOnce(
      new Promise<ReturnType<typeof summary>[]>((done) => {
        resolve = done;
      }),
    );
    const stale = source.sessions(["allowed"]);
    f.projects = [{ id: "allowed", name: "Allowed", dir: "C:/projects/new" }];
    f.list.mockResolvedValue([{ ...summary(), cwd: "C:/projects/new", file: "new.jsonl" }]);
    const current = await source.sessions(["allowed"]);
    resolve([summary()]);
    expect(await stale).toEqual([]);
    expect(current).toHaveLength(1);
    expect(f.list).toHaveBeenCalledTimes(2);
    expect(await source.messages(current[0])).toHaveLength(1);
  });
  it("hides escaped files and files claiming another working directory", async () => {
    const source = new DesktopReadOnlySource();
    f.guard.mockRejectedValue(new Error("RESOURCE_UNAVAILABLE"));
    expect(await source.sessions(["allowed"])).toEqual([]);
    f.list.mockResolvedValue([{ ...summary(), cwd: "C:/projects/private" }]);
    f.guard.mockClear();
    expect(await source.sessions(["allowed"])).toEqual([]);
    expect(f.guard).not.toHaveBeenCalled();
  });
  it("invalidates removed sessions instead of retaining stale file references", async () => {
    const source = new DesktopReadOnlySource();
    const [session] = await source.sessions(["allowed"]);
    f.list.mockResolvedValue([]);
    await source.sessions(["allowed"]);
    await expect(source.messages(session)).rejects.toThrow("RESOURCE_UNAVAILABLE");
    expect(f.history).not.toHaveBeenCalled();
  });
  it("uses bounded disk history without starting a pi process", async () => {
    const source = new DesktopReadOnlySource();
    const [session] = await source.sessions(["allowed"]);
    expect(await source.messages(session)).toEqual([
      { id: "m_0_0", role: "user", text: "disk", state: "done" },
    ]);
    expect(f.history).toHaveBeenCalledOnce();
    expect(f.fetch).not.toHaveBeenCalled();
  });
  it("reads committed disk history during generation without requesting a live preview", async () => {
    const source = new DesktopReadOnlySource();
    const [session] = await source.sessions(["allowed"]);
    f.liveId.mockReturnValue("live-1");
    f.hasSession.mockReturnValue(true);
    f.fetch.mockResolvedValue([{ role: "assistant", content: "unfinished live answer" }]);
    expect(await source.messages(session)).toEqual([
      { id: "m_0_0", role: "user", text: "disk", state: "done" },
    ]);
    expect(f.fetch).not.toHaveBeenCalled();
    expect((await source.history(session)).tail.messages).toEqual([]);
  });
  it("rejects history when the project is removed during an asynchronous read", async () => {
    const source = new DesktopReadOnlySource();
    const [session] = await source.sessions(["allowed"]);
    f.history.mockImplementation(async () => {
      f.projects = f.projects.filter((project) => project.id !== "allowed");
      return [{ id: "message", role: "user", text: "must not escape" }];
    });
    await expect(source.messages(session)).rejects.toThrow("RESOURCE_UNAVAILABLE");
  });
});
