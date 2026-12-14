import { describe, expect, it, vi } from "vitest";
import {
  ALL_SCOPES,
  ControlError,
  type Grant,
  type HistoryQuery,
  type HistoryRecord,
  LIMITS,
  type ProjectAccess,
  parseHistoryNotice,
  parseHistoryReply,
  READ_SCOPES,
  type RemoteProjectFolder,
  type RoutingContext,
  type Scope,
} from "../../shared/remote";
import { MemoryRemoteOperationStore, RemoteOperationLedger } from "./operationLedger";
import {
  ReadOnlyBridge,
  type ReadOnlySource,
  type RemoteMessage,
  type RemoteProject,
  type RemoteSession,
} from "./readOnlyBridge";

const now = Date.parse("2026-11-18T10:00:00Z");
const baseGrant = (): Grant => ({
  relayInstanceId: "relay-1",
  desktopId: "desktop-1",
  deviceId: "phone-1",
  grantId: "grant-1",
  grantVersion: 1,
  state: "active",
  scopes: [...READ_SCOPES],
  projectIds: ["allowed"],
  createdAt: new Date(now - 1000).toISOString(),
  expiresAt: new Date(now + LIMITS.grantMs).toISOString(),
  revokedAt: null,
  revocationReason: null,
  approvalId: "approval-1",
  activationId: "activation-1",
  activationExpiresAt: new Date(now + 10_000).toISOString(),
});
const context = (connectionGeneration = 1): RoutingContext => ({
  relayInstanceId: "relay-1",
  desktopId: "desktop-1",
  deviceId: "phone-1",
  grantId: "grant-1",
  grantVersion: 1,
  connectionGeneration,
  accessExpiresAt: new Date(now + LIMITS.accessMs).toISOString(),
});
const projects: RemoteProject[] = ["allowed", "private"].map((id) => ({
  id,
  name: id,
  description: { "zh-CN": "", "en-US": "" },
}));
const sessions: RemoteSession[] = [
  {
    id: "allowed-session",
    projectId: "allowed",
    title: "Allowed",
    status: "idle",
    updatedAt: 2,
    preview: "safe",
  },
  {
    id: "private-session",
    projectId: "private",
    title: "Private",
    status: "idle",
    updatedAt: 1,
    preview: "secret",
  },
];
const transcript: RemoteMessage[] = [
  { id: "message-1", role: "user", text: "hello", state: "done" },
  { id: "message-2", role: "assistant", text: "world", state: "done" },
];
function frame(command: string, payload: Record<string, unknown> = {}, id = "request-1") {
  return { version: 1, type: "request", id, command, payload };
}
function fixture(
  scopes: readonly Scope[] = READ_SCOPES,
  overrides: Partial<ReadOnlySource> = {},
  deviceId = "phone-1",
  projectAccess: ProjectAccess = ["allowed"],
) {
  let current: Grant | null = {
    ...baseGrant(),
    deviceId,
    scopes: [...scopes],
    projectIds: projectAccess,
  };
  let time = now;
  let sessionReads = 0;
  let historyReads = 0;
  const operations = new RemoteOperationLedger(new MemoryRemoteOperationStore(), () => time);
  const bridge = new ReadOnlyBridge(
    () => current,
    {
      projects: () => projects,
      sessions: async (allowed) => {
        sessionReads++;
        return sessions.filter((s) => allowed.includes(s.projectId));
      },
      messages: async (session) => {
        historyReads++;
        return session.projectId === "allowed" ? transcript : [];
      },
      interactions: async () => [],
      send: async (_session, _message) => ({ disposition: "started" }),
      stop: async () => ({ requested: true }),
      create: async () => sessions[0],
      answer: () => ({ settled: true }),
      ...overrides,
    },
    "process-epoch",
    () => time,
    operations,
  );
  return {
    bridge,
    operations,
    context: (generation = 1) => ({ ...context(generation), deviceId }),
    revoke: () => {
      current = { ...baseGrant(), deviceId, state: "revoked", grantVersion: 2 };
    },
    expire: (ms: number) => {
      time += ms;
    },
    sessionReads: () => sessionReads,
    historyReads: () => historyReads,
  };
}

describe("session outcome compatibility", () => {
  it("only returns the flag in an opted-in authorized catalog", async () => {
    const f = fixture(READ_SCOPES, {
      sessions: async () =>
        sessions.map((session) => ({ ...session, lastRunFailed: true as const })),
    });
    const query = { projectId: null, cursor: null, limit: 50 };
    const read = async (extra: Record<string, unknown>) =>
      f.bridge.request(f.context(), frame("sessions.list", { ...query, ...extra }));
    const old = await read({});
    expect(old).toMatchObject({ data: { sessions: [sessions[0]] } });
    expect(JSON.stringify(old)).not.toContain("lastRunFailed");
    await expect(read({ runOutcomeVersion: 1 })).resolves.toMatchObject({
      data: { sessions: [{ ...sessions[0], lastRunFailed: true }] },
    });
    await expect(read({ runOutcomeVersion: 2 })).rejects.toThrow("VERSION_MISMATCH");
    expect(f.historyReads()).toBe(0);
  });
});

describe("remote image bridge", () => {
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMioAAAAASUVORK5CYII=";
  const upload = (sessionId = "allowed-session", uploadId = "upload-1") =>
    frame("sessions.images.upload", {
      sessionId,
      uploadId,
      mimeType: "image/png",
      length: png.length,
      offset: 0,
      data: png,
    });
  async function uploadId(f: ReturnType<typeof fixture>): Promise<string> {
    const result = await f.bridge.request(f.context(), upload());
    return (result as { data: { image: { id: string } } }).data.image.id;
  }
  it("uses existing send/read scopes and verifies actual session/project access", async () => {
    const readOnly = fixture();
    await expect(readOnly.bridge.request(readOnly.context(), upload())).rejects.toThrow(
      "FORBIDDEN",
    );
    await expect(
      readOnly.bridge.request(
        readOnly.context(),
        frame("sessions.images.capabilities", {
          sessionId: "allowed-session",
        }),
      ),
    ).rejects.toThrow("FORBIDDEN");
    const f = fixture(ALL_SCOPES);
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.images.capabilities", {
          sessionId: "allowed-session",
        }),
      ),
    ).resolves.toMatchObject({
      data: {
        version: 1,
        maxImages: 8,
        maxImageBytes: 524288,
        maxTotalBytes: 4194304,
        chunkChars: 32768,
      },
    });
    await expect(f.bridge.request(f.context(), upload("private-session"))).rejects.toThrow(
      "RESOURCE_UNAVAILABLE",
    );
    await expect(f.bridge.request({ ...f.context(), grantVersion: 2 }, upload())).rejects.toThrow(
      "DEVICE_REVOKED",
    );
    f.revoke();
    await expect(f.bridge.request(f.context(), upload())).rejects.toThrow("DEVICE_REVOKED");
  });
  it("passes images and empty text to pi, while retries survive upload expiration without resending", async () => {
    const send = vi.fn(async () => ({ disposition: "started" }));
    const f = fixture(ALL_SCOPES, { send });
    const imageId = await uploadId(f);
    const request = frame("sessions.send", {
      operationId: "image-send",
      sessionId: "allowed-session",
      text: "",
      images: [imageId],
    });
    await expect(f.bridge.request(f.context(), request)).resolves.toMatchObject({
      status: "completed",
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(sessions[0], "", [
      { type: "image", mimeType: "image/png", data: png },
    ]);
    f.expire(300_001);
    const refreshed = { ...f.context(), accessExpiresAt: new Date(now + 600_000).toISOString() };
    await expect(f.bridge.request(refreshed, request)).resolves.toMatchObject({
      status: "completed",
    });
    expect(send).toHaveBeenCalledTimes(1);
    await expect(
      f.bridge.request(
        refreshed,
        frame("sessions.send", {
          operationId: "image-send-next",
          sessionId: "allowed-session",
          text: "",
          images: [imageId],
        }),
      ),
    ).resolves.toMatchObject({ status: "failed", error: { code: "IMAGE_UNAVAILABLE" } });
    expect(send).toHaveBeenCalledTimes(1);
    await expect(
      f.bridge.request(
        refreshed,
        frame("sessions.send", {
          ...request.payload,
          images: ["a".repeat(64)],
        }),
      ),
    ).rejects.toThrow("IDEMPOTENCY_CONFLICT");
  });
  it("shares the existing in-flight operation ledger for simultaneous image send retries", async () => {
    let complete!: () => void;
    const send = vi.fn(
      () =>
        new Promise<{ disposition: string }>((resolve) => {
          complete = () => resolve({ disposition: "started" });
        }),
    );
    const f = fixture(ALL_SCOPES, { send });
    const imageId = await uploadId(f);
    const request = frame("sessions.send", {
      operationId: "image-flight",
      sessionId: "allowed-session",
      text: "describe",
      images: [imageId],
    });
    const first = f.bridge.request(f.context(), request);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const retry = f.bridge.request(f.context(), request);
    complete();
    await expect(first).resolves.toMatchObject({ status: "completed" });
    await expect(retry).resolves.toMatchObject({ status: "completed" });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("rejects cross-session references and clear discards uploads", async () => {
    const send = vi.fn(async () => ({ disposition: "started" }));
    const f = fixture(ALL_SCOPES, {
      send,
      sessions: async () => [
        sessions[0],
        {
          ...sessions[0],
          id: "other-session",
        },
      ],
    });
    const imageId = await uploadId(f);
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.send", {
          operationId: "cross-session",
          sessionId: "other-session",
          text: "",
          images: [imageId],
        }),
      ),
    ).resolves.toMatchObject({ status: "failed", error: { code: "IMAGE_UNAVAILABLE" } });
    f.bridge.clear();
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.send", {
          operationId: "cleared-image",
          sessionId: "allowed-session",
          text: "",
          images: [imageId],
        }),
      ),
    ).resolves.toMatchObject({ status: "failed", error: { code: "IMAGE_UNAVAILABLE" } });
    expect(send).not.toHaveBeenCalled();
  });
  it("keeps the original two-argument text send and rejects empty text without images", async () => {
    const send = vi.fn(async () => ({ disposition: "started" }));
    const f = fixture(ALL_SCOPES, { send });
    await f.bridge.request(
      f.context(),
      frame("sessions.send", {
        operationId: "text-only",
        sessionId: "allowed-session",
        text: "hello",
      }),
    );
    expect(send).toHaveBeenCalledExactlyOnceWith(sessions[0], "hello");
    for (const extra of [{}, { images: [] }])
      await expect(
        f.bridge.request(
          f.context(),
          frame("sessions.send", {
            operationId: "empty",
            sessionId: "allowed-session",
            text: "",
            ...extra,
          }),
        ),
      ).rejects.toThrow();
  });
  it("checks read permissions both before and after asynchronous source reads", async () => {
    const imageId = "a".repeat(64);
    const image = vi.fn(async () => ({
      image: { id: imageId, mimeType: "image/png" as const, bytes: 1 },
      offset: 0,
      data: "AA==",
      nextOffset: null,
    }));
    const f = fixture(READ_SCOPES, { image });
    const request = frame("sessions.images.read", {
      sessionId: "allowed-session",
      imageId,
      offset: 0,
    });
    await expect(f.bridge.request(f.context(), request)).resolves.toMatchObject({
      data: { image: { id: imageId }, data: "AA==", nextOffset: null },
    });
    expect(image).toHaveBeenCalledExactlyOnceWith(sessions[0], imageId, 0);
    image.mockImplementationOnce(async () => {
      f.revoke();
      return {
        image: { id: imageId, mimeType: "image/png", bytes: 1 },
        offset: 0,
        data: "AA==",
        nextOffset: null,
      };
    });
    await expect(f.bridge.request(f.context(), request)).rejects.toThrow("DEVICE_REVOKED");
    const denied = fixture(["sessions.send"], { image });
    await expect(denied.bridge.request(denied.context(), request)).rejects.toThrow("FORBIDDEN");
    const allowed = fixture(READ_SCOPES, { image });
    await expect(
      allowed.bridge.request(
        allowed.context(),
        frame("sessions.images.read", {
          ...request.payload,
          sessionId: "private-session",
        }),
      ),
    ).rejects.toThrow("RESOURCE_UNAVAILABLE");
    expect(image).toHaveBeenCalledTimes(2);
  });
  it("does not restore an awaited upload or return an awaited read after clear", async () => {
    let resolveSessions!: (value: RemoteSession[]) => void;
    const f = fixture(ALL_SCOPES, {
      sessions: () =>
        new Promise((resolve) => {
          resolveSessions = resolve;
        }),
    });
    const pending = f.bridge.request(f.context(), upload());
    await vi.waitFor(() => expect(resolveSessions).toBeDefined());
    f.bridge.clear();
    resolveSessions([sessions[0]]);
    await expect(pending).rejects.toThrow("AUTH_EXPIRED");
    let resolveImage!: (value: {
      image: { id: string; mimeType: "image/png"; bytes: number };
      offset: number;
      data: string;
      nextOffset: null;
    }) => void;
    const reader = fixture(READ_SCOPES, {
      image: () =>
        new Promise((resolve) => {
          resolveImage = resolve;
        }),
    });
    const read = reader.bridge.request(
      reader.context(),
      frame("sessions.images.read", {
        sessionId: "allowed-session",
        imageId: "a".repeat(64),
        offset: 0,
      }),
    );
    await vi.waitFor(() => expect(resolveImage).toBeDefined());
    reader.bridge.clear();
    resolveImage({
      image: { id: "a".repeat(64), mimeType: "image/png", bytes: 1 },
      offset: 0,
      data: "AA==",
      nextOffset: null,
    });
    await expect(read).rejects.toThrow("AUTH_EXPIRED");
  });
  it("does not execute a send if authorization changes inside the operation boundary", async () => {
    const send = vi.fn(async () => ({ disposition: "started" }));
    const f = fixture(ALL_SCOPES, { send });
    const imageId = await uploadId(f);
    const execute = f.operations.execute.bind(f.operations);
    vi.spyOn(f.operations, "execute").mockImplementationOnce(async (...args) => {
      f.revoke();
      return execute(...args);
    });
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.send", {
          operationId: "revoked-action",
          sessionId: "allowed-session",
          text: "",
          images: [imageId],
        }),
      ),
    ).rejects.toThrow("DEVICE_REVOKED");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("history content projections", () => {
  const simplified = { contentMode: "simplified", projectionVersion: 1 };
  const full = { contentMode: "full", projectionVersion: 1 };
  const subscribe = (projection: Record<string, unknown> = {}) =>
    frame("sessions.subscribe", { sessionId: "allowed-session", ...projection });

  it.each(["metadata", "history fallback"])(
    "notifies a catalog-only simplified watch for visible replies via %s",
    async (kind) => {
      let updatedAt = 0;
      let status: RemoteSession["status"] = "idle";
      let revision = "initial";
      const records: HistoryRecord[] = [];
      const history = vi.fn(async () => ({
        view: { identity: "file", messages: [...records], prefixes: records.map((r) => r.id) },
        tail: { revision: "empty", messages: [] },
      }));
      const conversationRevision = vi.fn(async () => revision);
      const f = fixture(READ_SCOPES, {
        sessions: async () => [{ ...sessions[0], updatedAt, status }],
        history,
        ...(kind === "metadata" ? { conversationRevision } : {}),
      });
      const list = () =>
        f.bridge.request(
          f.context(),
          frame("sessions.list", {
            projectId: null,
            cursor: null,
            limit: 50,
            ...simplified,
          }),
        );
      await list();
      expect(f.bridge.isViewing("allowed-session")).toBe(false);
      const send = vi.fn();
      await f.bridge.tick(send);
      send.mockClear();
      const appendTool = () => {
        records.push({
          id: `tool-${updatedAt}`,
          position: records.length,
          role: "tool",
          text: "private",
          state: "done",
        });
        updatedAt++;
      };
      appendTool();
      f.expire(5_001);
      await list();
      await f.bridge.tick(send);
      expect(send).not.toHaveBeenCalled();
      records.push({
        id: "answer",
        position: records.length,
        role: "assistant",
        text: "Finished",
        state: "done",
      });
      revision = "visible-reply";
      updatedAt++;
      await f.bridge.tick(send);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][1]).toMatchObject({
        sessionId: "overview",
        payload: { kind: "status_changed", changes: ["sessions"] },
      });
      send.mockClear();
      appendTool();
      await f.bridge.request(f.context(), frame("projects.list"));
      await f.bridge.tick(send);
      expect(send).not.toHaveBeenCalled();
      for (const next of ["running", "waiting", "idle"] as const) {
        status = next;
        await f.bridge.tick(send);
      }
      expect(send).toHaveBeenCalledTimes(3);
      expect(send.mock.calls.every((call) => call[1].sessionId === "overview")).toBe(true);
      if (kind === "metadata") {
        expect(conversationRevision).toHaveBeenCalled();
        expect(history).not.toHaveBeenCalled();
      }
    },
  );

  it.each(
    ["metadata", "history fallback", "lease history"].flatMap((kind) =>
      ["control", "scanner"].map((errorType) => ({ kind, errorType })),
    ),
  )(
    "retains a simplified watch and lease after a transient $kind read failure ($errorType)",
    async ({ kind, errorType }) => {
      const records: HistoryRecord[] = [];
      let revision = "initial";
      const history = vi.fn(async () => ({
        view: { identity: "file", messages: [...records], prefixes: records.map((r) => r.id) },
        tail: { revision: "empty", messages: [] },
      }));
      const conversationRevision = vi.fn(async () => revision);
      const f = fixture(READ_SCOPES, {
        history,
        ...(kind === "history fallback" ? {} : { conversationRevision }),
      });
      await f.bridge.request(f.context(), subscribe(simplified));
      const send = vi.fn();
      await f.bridge.tick(send);
      send.mockClear();
      const error =
        errorType === "control"
          ? new ControlError("STATE_UNAVAILABLE")
          : new Error("STATE_UNAVAILABLE");
      if (kind === "metadata") conversationRevision.mockRejectedValueOnce(error);
      else history.mockRejectedValueOnce(error);
      await f.bridge.tick(send);
      expect(send).not.toHaveBeenCalled();
      expect(f.bridge.isViewing("allowed-session")).toBe(true);

      records.push({
        id: "answer-after-retry",
        position: 0,
        role: "assistant",
        text: "The next completed reply is still delivered",
        state: "done",
      });
      revision = "completed";
      await f.bridge.tick(send);
      expect(send.mock.calls.map((call) => call[1].sessionId)).toEqual([
        "overview",
        "allowed-session",
      ]);
      expect(send.mock.calls[1][1].payload).toMatchObject({
        kind: "history_committed",
        ...simplified,
      });
      send.mockClear();
      f.revoke();
      await f.bridge.tick(send);
      expect(send).not.toHaveBeenCalled();
      expect(f.bridge.isViewing("allowed-session")).toBe(false);
    },
  );

  it.each(["mode", "connection", "clear", "revoked"])(
    "discards awaited catalog metadata after %s changes",
    async (change) => {
      const conversationRevision = vi.fn(async () => "initial");
      const f = fixture(READ_SCOPES, { conversationRevision });
      const list = (projection: Record<string, unknown>, generation = 1) =>
        f.bridge.request(
          f.context(generation),
          frame("sessions.list", {
            projectId: null,
            cursor: null,
            limit: 50,
            ...projection,
          }),
        );
      await list(simplified);
      await f.bridge.tick(() => {});
      let resolve!: (value: string) => void;
      conversationRevision.mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
      const send = vi.fn();
      const pending = f.bridge.tick(send);
      await vi.waitFor(() => expect(resolve).toBeDefined());
      if (change === "mode") await list(full);
      else if (change === "connection") await list(simplified, 2);
      else if (change === "clear") f.bridge.clear();
      else f.revoke();
      resolve("new-visible-reply");
      await pending;
      expect(send).not.toHaveBeenCalled();
    },
  );

  it("emits 100 full tool batches, no simplified tool notices or catalog refreshes, then one AI notice", async () => {
    const records: HistoryRecord[] = [];
    let updatedAt = 0;
    const source: Partial<ReadOnlySource> = {
      sessions: async () => [{ ...sessions[0], updatedAt }],
      history: async () => ({
        view: { identity: "file", messages: [...records], prefixes: records.map((r) => r.id) },
        tail: { revision: "empty", messages: [] },
      }),
    };
    const complete = fixture(READ_SCOPES, source);
    const simple = fixture(READ_SCOPES, source);
    expect(await complete.bridge.request(complete.context(), subscribe(full))).toMatchObject({
      data: { ...full, epoch: "process-epoch", sequence: 0, expiresAt: expect.any(String) },
    });
    expect(await simple.bridge.request(simple.context(), subscribe(simplified))).toMatchObject({
      data: simplified,
    });
    const fullSend = vi.fn();
    const simpleSend = vi.fn();
    await complete.bridge.tick(fullSend);
    await simple.bridge.tick(simpleSend);
    fullSend.mockClear();
    simpleSend.mockClear();
    // Ordinary requests must retain the last explicit overview mode.
    await simple.bridge.request(simple.context(), frame("projects.list"));
    for (let batch = 0; batch < 100; batch++) {
      records.push({
        id: `tool-${batch}`,
        position: batch,
        role: "tool",
        text: "x".repeat(1024),
        state: "done",
      });
      updatedAt++;
      complete.expire(60);
      simple.expire(60);
      await complete.bridge.tick(fullSend);
      await simple.bridge.tick(simpleSend);
    }
    const notices = (send: ReturnType<typeof vi.fn>) =>
      send.mock.calls
        .map((call) => call[1])
        .filter((event) => event.payload.kind === "history_committed");
    expect(notices(fullSend)).toHaveLength(100);
    expect(simpleSend).not.toHaveBeenCalled();
    expect(notices(fullSend).every((event) => event.payload.contentMode === "full")).toBe(true);
    records.push({
      id: "answer",
      position: 100,
      role: "assistant",
      text: "Finished",
      state: "done",
    });
    await complete.bridge.tick(fullSend);
    await simple.bridge.tick(simpleSend);
    expect(notices(fullSend)).toHaveLength(101);
    expect(notices(simpleSend)).toHaveLength(1);
    expect(notices(simpleSend)[0].payload).toMatchObject({
      kind: "history_committed",
      ...simplified,
    });
    const query = {
      sessionId: "allowed-session",
      direction: "latest",
      cursor: null,
      limit: 50,
      tailRevision: "empty",
      ...simplified,
    };
    expect(
      await simple.bridge.request(simple.context(), frame("sessions.history.sync", query)),
    ).toMatchObject({
      data: { messages: [{ id: "answer", position: 0, text: "Finished" }], ...simplified },
    });
  });

  it("filters the old history route and source.messages fallback with a stable visible fingerprint", async () => {
    let messages: RemoteMessage[] = [...transcript];
    const f = fixture(READ_SCOPES, { messages: async () => [...messages] });
    await f.bridge.request(f.context(), subscribe(simplified));
    const send = vi.fn();
    await f.bridge.tick(send);
    const initialNotice = send.mock.calls.at(-1)?.[1].payload;
    expect(parseHistoryNotice(initialNotice)).toMatchObject({
      kind: "history_committed",
      ...simplified,
    });
    expect(initialNotice.revision).toMatch(/^[0-9a-f]{64}$/);
    send.mockClear();
    messages = [
      ...messages,
      { id: "tool", role: "tool", text: "secret", state: "done" },
      { id: "preview", role: "assistant", text: "generating", state: "running" },
    ];
    await f.bridge.tick(send);
    expect(send).not.toHaveBeenCalled();
    const reply = await f.bridge.request(
      f.context(),
      frame("sessions.history", {
        sessionId: "allowed-session",
        cursor: null,
        limit: 50,
        ...simplified,
      }),
    );
    expect(reply).toMatchObject({
      data: { messages: transcript, nextCursor: null, ...simplified },
    });
    expect(JSON.stringify(reply)).not.toContain("secret");
    messages = [...messages, { id: "final", role: "assistant", text: "done", state: "done" }];
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledTimes(1);
    const legacy = await f.bridge.request(
      f.context(),
      frame("sessions.history", {
        sessionId: "allowed-session",
        cursor: null,
        limit: 50,
      }),
    );
    expect(legacy).toMatchObject({ data: { messages, nextCursor: null } });
    expect((legacy as { data: object }).data).not.toHaveProperty("contentMode");
  });

  it.each([false, true])(
    "binds explicit legacy history cursors to the view, session and grant (completed source=%s)",
    async (completed) => {
      const messages: RemoteMessage[] = [
        { id: "user", role: "user", text: "Inspect", state: "done" },
        ...Array.from(
          { length: 53 },
          (_, i): RemoteMessage => ({
            id: `tool-${i}`,
            role: "tool",
            text: "private",
            state: "done",
          }),
        ),
        { id: "answer", role: "assistant", text: "Finished", state: "done" },
      ];
      const source: Partial<ReadOnlySource> = {
        sessions: async () => [sessions[0], { ...sessions[0], id: "second" }],
        messages: async () => [...messages],
        ...(completed
          ? {
              history: async () => ({
                view: {
                  identity: "file",
                  messages: messages.map((message, position) => ({
                    ...message,
                    position,
                    state: "done" as const,
                  })),
                  prefixes: messages.map((message) => JSON.stringify(message)),
                },
                tail: { revision: "empty", messages: [] },
              }),
            }
          : {}),
      };
      const f = fixture(READ_SCOPES, source);
      const read = (
        projection: Record<string, unknown>,
        cursor: string | null,
        sessionId = "allowed-session",
      ) =>
        f.bridge.request(
          f.context(),
          frame("sessions.history", { sessionId, cursor, limit: 1, ...projection }),
        );
      const fullPage = (await read(full, null)) as { data: { nextCursor: string } };
      const simplePage = (await read(simplified, null)) as { data: { nextCursor: string } };
      expect(fullPage.data.nextCursor).toMatch(/^p1\.1\./);
      expect(simplePage.data.nextCursor).not.toBe(fullPage.data.nextCursor);
      await expect(read(simplified, fullPage.data.nextCursor)).rejects.toThrow("INVALID_CURSOR");
      await expect(read(full, simplePage.data.nextCursor)).rejects.toThrow("INVALID_CURSOR");
      await expect(read(simplified, "50")).rejects.toThrow("INVALID_CURSOR");
      await expect(read(simplified, simplePage.data.nextCursor, "second")).rejects.toThrow(
        "INVALID_CURSOR",
      );
      const other = fixture(READ_SCOPES, source, "other-phone");
      await expect(
        other.bridge.request(
          other.context(),
          frame("sessions.history", {
            sessionId: "allowed-session",
            cursor: simplePage.data.nextCursor,
            limit: 1,
            ...simplified,
          }),
        ),
      ).rejects.toThrow("INVALID_CURSOR");
      expect(await read(simplified, simplePage.data.nextCursor)).toMatchObject({
        data: { messages: [{ id: "answer", role: "assistant" }], nextCursor: null },
      });
      // Default full requests retain the existing numeric offset contract.
      expect(await read({}, "54")).toMatchObject({ data: { messages: [{ id: "answer" }] } });
      messages[0] = { ...messages[0], text: "Rewritten" };
      await expect(read(simplified, simplePage.data.nextCursor)).rejects.toThrow("INVALID_CURSOR");
    },
  );

  it("uses the completed history source for the old route as well as incremental synchronization", async () => {
    const f = fixture(READ_SCOPES, {
      history: async () => ({
        view: {
          identity: "file",
          messages: [
            { id: "tool", position: 0, role: "tool", text: "secret", state: "done" },
            { id: "answer", position: 1, role: "assistant", text: "visible", state: "done" },
          ],
          prefixes: ["tool", "answer"],
        },
        tail: { revision: "empty", messages: [] },
      }),
      messages: async () => {
        throw new Error("must use completed source");
      },
    });
    expect(
      await f.bridge.request(
        f.context(),
        frame("sessions.history", {
          sessionId: "allowed-session",
          cursor: null,
          limit: 50,
          ...simplified,
        }),
      ),
    ).toMatchObject({ data: { messages: [{ id: "answer", position: 0 }], ...simplified } });
  });

  it("ignores update-time ordering while retaining real catalog, project and interaction changes", async () => {
    let catalog = [sessions[0], { ...sessions[0], id: "second", updatedAt: 1 }];
    let configuredProjects = [...projects];
    let pending: Awaited<ReturnType<ReadOnlySource["interactions"]>> = [];
    const f = fixture([...READ_SCOPES, "interactions.read"], {
      sessions: async () => catalog,
      projects: () => configuredProjects,
      interactions: async () => pending,
    });
    const list = () =>
      f.bridge.request(
        f.context(),
        frame("sessions.list", {
          projectId: null,
          cursor: null,
          limit: 50,
          ...simplified,
        }),
      );
    expect(await list()).toMatchObject({ data: simplified });
    const send = vi.fn();
    await f.bridge.tick(send);
    send.mockClear();
    catalog = [...catalog].reverse().map((s) => ({ ...s, updatedAt: s.updatedAt + 10 }));
    f.expire(5_001);
    await f.bridge.request(f.context(), frame("interactions.list"));
    await f.bridge.tick(send);
    expect(send).not.toHaveBeenCalled();
    catalog = catalog.map((s) => ({ ...s, status: "waiting" }));
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledTimes(1);
    pending = [
      {
        id: "question",
        sessionId: "allowed-session",
        projectId: "allowed",
        kind: "confirm",
        title: "Continue?",
        description: "",
      },
    ];
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledTimes(2);
    configuredProjects = projects.map((p) => ({ ...p, name: `${p.name}!` }));
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls.at(-1)?.[1].payload.changes).toEqual(["projects", "sessions"]);
  });

  it("discards an old asynchronous projection tick when the subscription mode changes", async () => {
    const history = vi.fn<NonNullable<ReadOnlySource["history"]>>(async () => ({
      view: { identity: "file", messages: [], prefixes: [] },
      tail: { revision: "empty", messages: [] },
    }));
    const f = fixture(READ_SCOPES, { history });
    await f.bridge.request(f.context(), subscribe(full));
    let resolve!: (value: Awaited<ReturnType<NonNullable<ReadOnlySource["history"]>>>) => void;
    history.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const send = vi.fn();
    const stale = f.bridge.tick(send);
    await vi.waitFor(() => expect(history).toHaveBeenCalledOnce());
    await f.bridge.request(f.context(), subscribe(simplified));
    send.mockClear();
    resolve({
      view: { identity: "file", messages: [], prefixes: [] },
      tail: { revision: "empty", messages: [] },
    });
    await stale;
    expect(send).not.toHaveBeenCalled();
    await f.bridge.tick(send);
    expect(
      send.mock.calls.filter((call) => call[1].payload.kind === "history_committed"),
    ).toMatchObject([[expect.anything(), { payload: { ...simplified } }]]);
    send.mockClear();
    await f.bridge.request(f.context(), subscribe(full));
    await f.bridge.tick(send);
    expect(
      send.mock.calls.filter((call) => call[1].payload.kind === "history_committed"),
    ).toMatchObject([[expect.anything(), { payload: { ...full } }]]);
  });

  it("forgets old modes and viewing leases on a new connection generation", async () => {
    let updatedAt = 0;
    const f = fixture(READ_SCOPES, { sessions: async () => [{ ...sessions[0], updatedAt }] });
    await f.bridge.request(f.context(), subscribe(simplified));
    await f.bridge.tick(() => {});
    await f.bridge.request(f.context(2), frame("projects.list"));
    expect(f.bridge.isViewing("allowed-session")).toBe(false);
    const legacyReply = await f.bridge.request(f.context(2), subscribe());
    expect((legacyReply as { data: object }).data).not.toHaveProperty("contentMode");
    const send = vi.fn();
    await f.bridge.tick(send);
    expect(send.mock.calls.at(-1)?.[1].payload).not.toHaveProperty("contentMode");
    send.mockClear();
    f.expire(5_001);
    updatedAt++;
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1].sessionId).toBe("overview");
  });

  it("negotiates a catalog-only switch back to full and drops a stale simplified catalog tick", async () => {
    let updatedAt = 0;
    const readSessions = vi.fn(async () => [{ ...sessions[0], updatedAt }]);
    const f = fixture(READ_SCOPES, { sessions: readSessions });
    const list = (projection: Record<string, unknown>) =>
      f.bridge.request(
        f.context(),
        frame("sessions.list", {
          projectId: null,
          cursor: null,
          limit: 50,
          ...projection,
        }),
      );
    await list(simplified);
    const send = vi.fn();
    await f.bridge.tick(send);
    send.mockClear();
    let resolve!: (items: RemoteSession[]) => void;
    readSessions.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const stale = f.bridge.tick(send);
    expect(await list(full)).toMatchObject({ data: full });
    resolve([{ ...sessions[0], updatedAt: 100 }]);
    await stale;
    expect(send).not.toHaveBeenCalled();
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledTimes(1);
    send.mockClear();
    updatedAt++;
    f.expire(5_001);
    await f.bridge.request(f.context(), frame("projects.list"));
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1].sessionId).toBe("overview");
    expect(f.bridge.isViewing("allowed-session")).toBe(false);
  });

  it("drops a previous connection's asynchronous history read without clear", async () => {
    const history = vi.fn<NonNullable<ReadOnlySource["history"]>>(async () => ({
      view: { identity: "file", messages: [], prefixes: [] },
      tail: { revision: "empty", messages: [] },
    }));
    const f = fixture(READ_SCOPES, { history });
    await f.bridge.request(f.context(), subscribe(simplified));
    let resolve!: (value: Awaited<ReturnType<NonNullable<ReadOnlySource["history"]>>>) => void;
    history.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const send = vi.fn();
    const stale = f.bridge.tick(send);
    await vi.waitFor(() => expect(history).toHaveBeenCalledOnce());
    await f.bridge.request(f.context(2), subscribe(full));
    send.mockClear();
    resolve({
      view: { identity: "file", messages: [], prefixes: [] },
      tail: { revision: "empty", messages: [] },
    });
    await stale;
    expect(send).not.toHaveBeenCalled();
    await f.bridge.tick(send);
    expect(send.mock.calls.at(-1)?.[1].payload).toMatchObject(full);
  });

  it("rejects unpaired mode fields on every projection entry point", async () => {
    const f = fixture();
    for (const [command, payload] of [
      ["sessions.subscribe", { sessionId: "allowed-session" }],
      ["sessions.list", { projectId: null, cursor: null, limit: 50 }],
      ["sessions.history", { sessionId: "allowed-session", cursor: null, limit: 50 }],
    ] as const) {
      await expect(
        f.bridge.request(f.context(), frame(command, { ...payload, contentMode: "simplified" })),
      ).rejects.toThrow();
    }
    expect(f.historyReads()).toBe(0);
  });
});

describe("desktop read-only authority and project isolation", () => {
  it("syncs one page per completed batch regardless of intermediate token updates", async () => {
    const records: HistoryRecord[] = [];
    let tailRevision = "initial";
    let updatedAt = 0;
    const f = fixture(READ_SCOPES, {
      sessions: async () => [{ ...sessions[0], status: "running", updatedAt }],
      history: async () => ({
        view: {
          identity: "file",
          messages: [...records],
          prefixes: records.map((record) => record.id),
        },
        tail: { revision: tailRevision, messages: [] },
      }),
    });
    await f.bridge.request(
      f.context(),
      frame("sessions.subscribe", { sessionId: "allowed-session" }),
    );
    const events: { sessionId: string; payload: { kind: string } }[] = [];
    const tick = () =>
      f.bridge.tick((_context, value) => events.push(value as (typeof events)[number]));
    await tick();
    events.length = 0;
    let checkpoint: string | null = null;
    let pages = 0;
    for (let batch = 0; batch < 100; batch++) {
      for (let token = 0; token < 10; token++) {
        tailRevision = `${batch}-${token}`;
        updatedAt++;
        await tick();
      }
      expect(events).toHaveLength(batch);
      records.push({
        id: `record-${batch}`,
        position: batch,
        role: "assistant",
        text: `completed ${batch}`,
        state: "done",
      });
      await tick();
      expect(events.at(-1)?.payload.kind).toBe("history_committed");
      const query: HistoryQuery = {
        sessionId: "allowed-session",
        direction: checkpoint ? "after" : "latest",
        cursor: checkpoint,
        limit: 50,
        tailRevision,
      };
      const response = (await f.bridge.request(
        f.context(),
        frame("sessions.history.sync", { ...query }, `page-${batch}`),
      )) as { data: unknown };
      const page = parseHistoryReply(response.data, query);
      expect(page.status).toBe("page");
      if (page.status !== "page") throw new Error("expected completed batch");
      expect(page.messages).toHaveLength(1);
      checkpoint = page.checkpoint;
      pages++;
    }
    expect(events).toHaveLength(100);
    expect(pages).toBe(100);
  });
  it("authorizes incremental pages and never uses the legacy full transcript path", async () => {
    const history = vi.fn(async () => ({
      view: { identity: "file", messages: [], prefixes: [] },
      tail: { revision: "empty", messages: [] },
    }));
    const f = fixture(READ_SCOPES, { history });
    const payload = {
      sessionId: "allowed-session",
      direction: "latest",
      cursor: null,
      limit: 50,
      tailRevision: null,
    };
    expect(
      await f.bridge.request(f.context(), frame("sessions.history.sync", payload)),
    ).toMatchObject({
      data: { status: "page", messages: [], checkpoint: expect.any(String), beforeCursor: null },
    });
    expect(f.historyReads()).toBe(0);
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.history.sync", { ...payload, sessionId: "private-session" }),
      ),
    ).rejects.toThrow("RESOURCE_UNAVAILABLE");
    expect(history).toHaveBeenCalledOnce();
    history.mockImplementationOnce(async () => {
      f.revoke();
      return {
        view: { identity: "file", messages: [], prefixes: [] },
        tail: { revision: "empty", messages: [] },
      };
    });
    await expect(
      f.bridge.request(f.context(), frame("sessions.history.sync", payload)),
    ).rejects.toThrow("DEVICE_REVOKED");
  });
  it("filters unauthorized project metadata, sessions, pages and history", async () => {
    const f = fixture();
    const projectResult = await f.bridge.request(f.context(), frame("projects.list"));
    expect(JSON.stringify(projectResult)).not.toContain("private");
    const list = await f.bridge.request(
      f.context(),
      frame("sessions.list", { projectId: null, cursor: null, limit: 50 }),
    );
    expect(JSON.stringify(list)).not.toContain("private");
    const history = await f.bridge.request(
      f.context(),
      frame("sessions.history", { sessionId: "allowed-session", cursor: null, limit: 50 }),
    );
    expect(history).toMatchObject({
      type: "response",
      status: "completed",
      data: { messages: transcript, nextCursor: null },
    });
  });
  it("looks up session ownership on the desktop and never trusts a claimed project id", async () => {
    const f = fixture();
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.list", { projectId: "private", cursor: null, limit: 50 }),
      ),
    ).rejects.toThrow("RESOURCE_UNAVAILABLE");
    const before = f.sessionReads();
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.history", { sessionId: "private-session", cursor: null, limit: 50 }),
      ),
    ).rejects.toThrow("RESOURCE_UNAVAILABLE");
    expect(f.historyReads()).toBe(0);
    expect(f.sessionReads()).toBeGreaterThan(before);
  });

  it("paginates the complete project list and exposes sessions across every configured project", async () => {
    const f = fixture(ALL_SCOPES, {}, "phone-1", "all");
    const first = await f.bridge.request(f.context(), frame("projects.list", { cursor: null }));
    expect(first).toMatchObject({ data: { projects, nextCursor: null } });
    const list = await f.bridge.request(
      f.context(),
      frame("sessions.list", { projectId: null, cursor: null, limit: 50 }),
    );
    expect(list).toMatchObject({ data: { sessions: expect.arrayContaining(sessions) } });
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.history", { sessionId: "private-session", cursor: null, limit: 50 }),
      ),
    ).resolves.toMatchObject({ data: { messages: [] } });
  });
  it("sends the complete group index just once, including later-page members and empty groups", async () => {
    const catalog = Array.from({ length: 21 }, (_, i) => ({ ...projects[0], id: `p${i}` }));
    const folder: RemoteProjectFolder = {
      id: "work",
      name: "Work",
      icon: "book",
      color: "green",
      collapsed: true,
      projectIds: ["p20", "p1"],
    };
    const groups = [folder, { ...folder, id: "empty", projectIds: [] }];
    const projectFolders = vi.fn(() => groups);
    const f = fixture(ALL_SCOPES, { projects: () => catalog, projectFolders }, "phone-1", "all");
    const read = (cursor: string | null, version?: number) =>
      f.bridge.request(
        f.context(),
        frame("projects.list", {
          cursor,
          ...(version === undefined ? {} : { projectFoldersVersion: version }),
        }),
      );
    await expect(read(null, 2)).rejects.toThrow("VERSION_MISMATCH");
    expect(await read(null)).not.toHaveProperty("data.projectFolders");
    await f.bridge.tick(() => {});
    expect(projectFolders).not.toHaveBeenCalled();
    expect(await read(null, 1)).toMatchObject({
      data: {
        projects: catalog.slice(0, 20),
        projectFolders: groups,
        nextCursor: "20",
      },
    });
    const last = await read("20", 1);
    expect(last).toMatchObject({ data: { projects: [catalog[20]], nextCursor: null } });
    expect(last).not.toHaveProperty("data.projectFolders");
    expect(projectFolders).toHaveBeenCalledOnce();
  });
  it("filters folder metadata to authorized projects and suppresses folders with no authorized members", async () => {
    const folder: RemoteProjectFolder = {
      id: "folder-shared",
      name: "Shared work",
      icon: "briefcase",
      color: "blue",
      collapsed: false,
      projectIds: ["allowed", "private"],
    };
    const privateFolder: RemoteProjectFolder = {
      ...folder,
      id: "folder-private",
      name: "Private work",
      projectIds: ["private"],
    };
    const f = fixture(READ_SCOPES, {
      projectFolders: () => [
        folder,
        privateFolder,
        { ...folder, id: "folder-empty", name: "Empty work", projectIds: [] },
      ],
    });
    const result = await f.bridge.request(
      f.context(),
      frame("projects.list", { projectFoldersVersion: 1 }),
    );
    expect(result).toMatchObject({
      data: {
        projects: [projects[0]],
        projectFolders: [{ ...folder, projectIds: ["allowed"] }],
      },
    });
    expect(JSON.stringify(result)).not.toContain("Private work");
    expect(JSON.stringify(result)).not.toContain("Empty work");
    await f.bridge.tick(() => {});
    privateFolder.name = "A private rename";
    privateFolder.collapsed = true;
    folder.projectIds = ["allowed"];
    const send = vi.fn();
    await f.bridge.tick(send);
    expect(send).not.toHaveBeenCalled();
    folder.projectIds = [];
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledOnce();
  });
  it("notifies phones when desktop folder metadata changes without changing projects", async () => {
    const folder: RemoteProjectFolder = {
      id: "folder-work",
      name: "Research",
      icon: "book",
      color: "purple",
      collapsed: false,
      projectIds: ["allowed"],
    };
    let folders = [folder];
    const f = fixture(READ_SCOPES, { projectFolders: () => folders });
    await f.bridge.request(f.context(), frame("projects.list", { projectFoldersVersion: 1 }));
    const emitted: unknown[] = [];
    const send = (_context: RoutingContext, event: unknown) => emitted.push(event);
    await f.bridge.tick(send);
    emitted.length = 0;
    folders = [{ ...folder, name: "Renamed folder", collapsed: true }];
    await f.bridge.tick(send);
    expect(emitted).toMatchObject([
      {
        sessionId: "overview",
        payload: { kind: "status_changed", changes: ["projects", "sessions"] },
      },
    ]);
    await f.bridge.tick(send);
    expect(emitted).toHaveLength(1);
    expect(f.historyReads()).toBe(0);
  });
  it("checks authentication and scope before touching application services", async () => {
    const f = fixture();
    await expect(f.bridge.request(f.context(), frame("sessions.send"))).rejects.toThrow(
      "FORBIDDEN",
    );
    await expect(f.bridge.request(f.context(), frame("interactions.answer"))).rejects.toThrow(
      "FORBIDDEN",
    );
    await expect(f.bridge.request(f.context(), frame("unknown.command"))).rejects.toThrow(
      "INVALID_COMMAND",
    );
    await expect(
      f.bridge.request(f.context(), { ...frame("projects.list"), grantId: "forged" }),
    ).rejects.toThrow("INVALID_FRAME");
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.list", { projectId: null, cursor: null, limit: 500 }),
      ),
    ).rejects.toThrow("INVALID_FRAME");
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.history", { sessionId: "../private", cursor: null, limit: 50 }),
      ),
    ).rejects.toThrow("INVALID_FRAME");
  });
  it("uses desktop-authored bounded cursors and rechecks history authorization before returning", async () => {
    const _f = fixture();
    const items = Array.from({ length: 61 }, (_, i) => ({
      id: `m${i}`,
      role: "user" as const,
      text: "x",
      state: "done" as const,
    }));
    let enabled = true;
    const bridge = new ReadOnlyBridge(
      () => (enabled ? baseGrant() : { ...baseGrant(), state: "revoked", grantVersion: 2 }),
      {
        projects: () => projects.filter((p) => p.id === "allowed"),
        sessions: async (ids) => sessions.filter((s) => ids.includes(s.projectId)),
        messages: async () => items,
        interactions: async () => [],
        send: async () => ({ disposition: "started" }),
        stop: async () => ({ requested: true }),
        create: async () => sessions[0],
        answer: () => ({ settled: true }),
      },
      "epoch",
      () => now,
    );
    const page = await bridge.request(
      context(),
      frame("sessions.history", { sessionId: "allowed-session", cursor: null, limit: 50 }),
    );
    expect(page).toMatchObject({ data: { messages: items.slice(0, 50), nextCursor: "50" } });
    enabled = false;
    await expect(
      bridge.request(
        context(),
        frame(
          "sessions.history",
          { sessionId: "allowed-session", cursor: "50", limit: 50 },
          "request-2",
        ),
      ),
    ).rejects.toThrow("DEVICE_REVOKED");
  });
  it("keeps subscription leases bounded and checks revocation before sending events", async () => {
    const f = fixture();
    await f.bridge.request(
      f.context(),
      frame("sessions.subscribe", { sessionId: "allowed-session" }),
    );
    const emitted: unknown[] = [];
    await f.bridge.tick((_context, event) => emitted.push(event));
    expect(emitted).toMatchObject([
      { type: "event", sessionId: "overview", epoch: "process-epoch", sequence: 1 },
      { type: "event", sessionId: "allowed-session", epoch: "process-epoch", sequence: 2 },
    ]);
    await f.bridge.tick((_context, event) => emitted.push(event));
    expect(emitted).toHaveLength(2);
    f.revoke();
    await f.bridge.tick((_context, event) => emitted.push(event));
    expect(emitted).toHaveLength(2);
    expect(f.bridge.isViewing("allowed-session")).toBe(false);
  });
  it("does not read interaction details when only the session overview is authorized", async () => {
    const interactions = vi.fn(async () => []);
    const f = fixture(READ_SCOPES, { interactions });
    await f.bridge.request(f.context(), frame("projects.list"));
    const send = vi.fn();
    await f.bridge.tick(send);
    expect(interactions).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(
      f.context(),
      expect.objectContaining({ sessionId: "overview" }),
    );
  });
  it("still detects interaction changes when that capability is granted", async () => {
    const interactions = vi.fn(async () => [
      {
        id: "interaction",
        sessionId: "allowed-session",
        projectId: "allowed",
        kind: "confirm" as const,
        title: "Continue?",
        description: "",
      },
    ]);
    const f = fixture([...READ_SCOPES, "interactions.read"], { interactions });
    await f.bridge.request(f.context(), frame("projects.list"));
    const send = vi.fn();
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledTimes(1);
    interactions.mockResolvedValue([]);
    await f.bridge.tick(send);
    expect(interactions).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("shares overlapping event and periodic ticks without duplicate reads or events", async () => {
    const readSessions = vi.fn(async (_projects: string[]) => [sessions[0]]);
    const f = fixture(READ_SCOPES, { sessions: readSessions });
    await f.bridge.request(
      f.context(),
      frame("sessions.subscribe", { sessionId: "allowed-session" }),
    );
    let resolve!: (items: RemoteSession[]) => void;
    readSessions.mockClear();
    readSessions.mockReturnValueOnce(
      new Promise<RemoteSession[]>((done) => {
        resolve = done;
      }),
    );
    const send = vi.fn();
    const ticks = [f.bridge.tick(send), f.bridge.tick(send), f.bridge.tick(send)];
    resolve([sessions[0]]);
    await Promise.all(ticks);
    expect(readSessions).toHaveBeenCalledTimes(1);
    expect(f.historyReads()).toBe(1);
    expect(send).toHaveBeenCalledTimes(2);

    await f.bridge.tick(send);
    expect(readSessions).toHaveBeenCalledTimes(2);
    expect(f.historyReads()).toBe(2);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("lets a fresh connection sync while discarding a tick from before clear", async () => {
    const readSessions = vi.fn(async (_projects: string[]) => [sessions[0]]);
    const f = fixture(READ_SCOPES, { sessions: readSessions });
    await f.bridge.request(
      f.context(),
      frame("sessions.subscribe", { sessionId: "allowed-session" }),
    );
    let resolve!: (items: RemoteSession[]) => void;
    readSessions.mockReturnValueOnce(
      new Promise<RemoteSession[]>((done) => {
        resolve = done;
      }),
    );
    const staleSend = vi.fn();
    const stale = f.bridge.tick(staleSend);
    f.bridge.clear();
    await f.bridge.request(
      f.context(2),
      frame("sessions.subscribe", { sessionId: "allowed-session" }),
    );
    const send = vi.fn();
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledTimes(2);
    resolve([sessions[0]]);
    await stale;
    expect(staleSend).not.toHaveBeenCalled();
    expect(f.historyReads()).toBe(1);
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("does not let a failed stale tick remove the new connection's subscription", async () => {
    const readSessions = vi.fn(async (_projects: string[]) => [sessions[0]]);
    const f = fixture(READ_SCOPES, { sessions: readSessions });
    await f.bridge.request(f.context(), frame("projects.list"));
    let reject!: (cause: Error) => void;
    readSessions.mockReturnValueOnce(
      new Promise<RemoteSession[]>((_resolve, fail) => {
        reject = fail;
      }),
    );
    const staleSend = vi.fn();
    const stale = f.bridge.tick(staleSend);
    f.bridge.clear();
    await f.bridge.request(
      f.context(2),
      frame("sessions.subscribe", { sessionId: "allowed-session" }),
    );
    reject(new Error("old connection read failed"));
    await stale;
    const send = vi.fn();
    await f.bridge.tick(send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(staleSend).not.toHaveBeenCalled();
    expect(f.bridge.isViewing("allowed-session")).toBe(true);
  });
  it("still rechecks revocation after a shared tick finishes its reads", async () => {
    const readSessions = vi.fn(async (_projects: string[]) => [sessions[0]]);
    const f = fixture(READ_SCOPES, { sessions: readSessions });
    await f.bridge.request(f.context(), frame("projects.list"));
    let resolve!: (items: RemoteSession[]) => void;
    readSessions.mockReturnValueOnce(
      new Promise<RemoteSession[]>((done) => {
        resolve = done;
      }),
    );
    const send = vi.fn();
    const ticks = [f.bridge.tick(send), f.bridge.tick(send)];
    f.revoke();
    resolve([sessions[0]]);
    await Promise.all(ticks);
    expect(send).not.toHaveBeenCalled();
  });
  it("expires a viewing lease without continuing to read its session history", async () => {
    const f = fixture();
    await f.bridge.request(
      f.context(),
      frame("sessions.subscribe", { sessionId: "allowed-session" }),
    );
    expect(f.bridge.isViewing("allowed-session")).toBe(true);
    await f.bridge.tick(() => {});
    const reads = f.historyReads();
    f.expire(30_000);
    expect(f.bridge.isViewing("allowed-session")).toBe(false);
    await f.bridge.tick(() => {});
    expect(f.historyReads()).toBe(reads);
  });
  it("rejects a connection older than a previously observed generation and enforces expiry", async () => {
    const f = fixture();
    await f.bridge.request(f.context(2), frame("projects.list"));
    await expect(f.bridge.request(f.context(1), frame("projects.list"))).rejects.toThrow(
      "AUTH_EXPIRED",
    );
    const g = fixture();
    g.expire(LIMITS.accessMs);
    await expect(g.bridge.request(g.context(), frame("projects.list"))).rejects.toThrow(
      "DEVICE_REVOKED",
    );
  });
  it("rejects oversized payloads before invoking a service", async () => {
    const f = fixture();
    const oversized = frame("sessions.list", {
      projectId: null,
      cursor: "0".repeat(LIMITS.businessBytes + 1),
      limit: 50,
    });
    await expect(f.bridge.request(f.context(), oversized)).rejects.toThrow("FRAME_TOO_LARGE");
    expect(f.sessionReads()).toBe(0);
  });
});

describe("remote write authorization and outcome reconciliation", () => {
  it("executes an authorized message once and reconciles the result by operation id", async () => {
    const send = vi.fn(async () => ({ disposition: "started" }));
    const f = fixture([...READ_SCOPES, "sessions.send"], { send });
    const payload = { operationId: "operation-1", sessionId: "allowed-session", text: "hello" };
    await expect(
      f.bridge.request(f.context(), frame("sessions.send", payload)),
    ).resolves.toMatchObject({
      status: "completed",
      data: { disposition: "started" },
    });
    await f.bridge.request(f.context(), frame("sessions.send", payload, "request-2"));
    expect(send).toHaveBeenCalledTimes(1);
    await expect(
      f.bridge.request(f.context(), frame("requests.lookup", { operationId: "operation-1" })),
    ).resolves.toMatchObject({ data: { state: "completed", command: "sessions.send" } });
  });

  it("executes authorized stop and interaction-answer commands through the desktop source", async () => {
    const stop = vi.fn(async () => ({ requested: true }));
    const answer = vi.fn(() => ({ settled: true }));
    const f = fixture(
      [...READ_SCOPES, "sessions.stop", "interactions.read", "interactions.answer"],
      { stop, answer },
    );
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.stop", {
          operationId: "stop-operation",
          sessionId: "allowed-session",
        }),
      ),
    ).resolves.toMatchObject({ status: "completed", data: { requested: true } });
    await expect(
      f.bridge.request(
        f.context(),
        frame("interactions.answer", {
          operationId: "answer-operation",
          sessionId: "allowed-session",
          interactionId: "pending-interaction",
          value: true,
        }),
      ),
    ).resolves.toMatchObject({ status: "completed", data: { settled: true } });
    expect(stop).toHaveBeenCalledOnce();
    expect(answer).toHaveBeenCalledOnce();
  });

  it("rejects writes without the specific capability before invoking a session service", async () => {
    const send = vi.fn(async () => ({ disposition: "started" }));
    const f = fixture(READ_SCOPES, { send });
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.send", {
          operationId: "operation-1",
          sessionId: "allowed-session",
          text: "hello",
        }),
      ),
    ).rejects.toThrow("FORBIDDEN");
    expect(send).not.toHaveBeenCalled();
    expect(f.sessionReads()).toBe(0);
  });

  it("keeps a successful operation completed even if authorization is revoked before replying", async () => {
    const send = vi.fn(async () => {
      f.revoke();
      return { disposition: "started" };
    });
    const f = fixture([...READ_SCOPES, "sessions.send"], { send });
    await expect(
      f.bridge.request(
        f.context(),
        frame("sessions.send", {
          operationId: "operation-1",
          sessionId: "allowed-session",
          text: "hello",
        }),
      ),
    ).rejects.toThrow("DEVICE_REVOKED");
    expect(f.operations.lookup("phone-1", "operation-1")).toMatchObject({
      state: "completed",
      result: { disposition: "started" },
      errorCode: null,
    });
  });

  it("reports an uncertain result after a transport failure and does not resend the message", async () => {
    const send = vi.fn(async () => {
      throw new Error("private RPC transport details");
    });
    const f = fixture([...READ_SCOPES, "sessions.send"], { send });
    const request = frame("sessions.send", {
      operationId: "operation-1",
      sessionId: "allowed-session",
      text: "hello",
    });
    const response = await f.bridge.request(f.context(), request);
    expect(response).toMatchObject({ status: "failed", error: { code: "RESULT_UNCERTAIN" } });
    expect(JSON.stringify(response)).not.toContain("private");
    await f.bridge.request(f.context(), request);
    expect(send).toHaveBeenCalledTimes(1);
    await expect(
      f.bridge.request(f.context(), frame("requests.lookup", { operationId: "operation-1" })),
    ).resolves.toMatchObject({ data: { state: "uncertain", errorCode: "RESULT_UNCERTAIN" } });
  });

  it("isolates newly created session identities across devices using the same operation id", async () => {
    const create = vi.fn(async () => sessions[0]);
    const first = fixture([...READ_SCOPES, "sessions.create"], { create });
    const second = fixture([...READ_SCOPES, "sessions.create"], { create }, "phone-2");
    const request = frame("sessions.create", {
      operationId: "operation-1",
      projectId: "allowed",
      title: "New session",
    });
    await first.bridge.request(first.context(), request);
    await second.bridge.request(second.context(), request);
    expect(create.mock.calls).toEqual([
      ["allowed", "New session", JSON.stringify(["phone-1", "allowed", "operation-1"])],
      ["allowed", "New session", JSON.stringify(["phone-2", "allowed", "operation-1"])],
    ]);
  });

  it("filters interactions by desktop-owned project ids and strips internal project metadata", async () => {
    const interactions = vi.fn(async () => [
      {
        id: "allowed-interaction",
        sessionId: "allowed-session",
        projectId: "allowed",
        kind: "confirm" as const,
        title: "Continue?",
        description: "",
      },
      {
        id: "private-interaction",
        sessionId: "private-session",
        projectId: "private",
        kind: "confirm" as const,
        title: "Private",
        description: "",
      },
    ]);
    const f = fixture([...READ_SCOPES, "interactions.read"], { interactions });
    const response = await f.bridge.request(f.context(), frame("interactions.list"));
    expect(response).toMatchObject({ data: { interactions: [{ id: "allowed-interaction" }] } });
    expect(JSON.stringify(response)).not.toContain("private");
    expect(JSON.stringify(response)).not.toContain("projectId");
    expect(interactions).toHaveBeenCalledWith(["allowed"]);
  });
});
