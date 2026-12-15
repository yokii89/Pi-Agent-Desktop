import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PiAgentEvent, SessionPushMessage, SessionUiPush } from "../../shared/ipc";
import { ControlError, type Grant, LIMITS, RELAY_FEATURES } from "../../shared/remote";
import {
  createSessionRunSignalTracker,
  type SessionRunSignalHandler,
} from "../../shared/sessionRunSignals";
import { publishProjectCatalogChange } from "../settings/projectCatalogEvents";
import { loadRemoteCredential } from "../settings/remoteStore";

const fixture = vi.hoisted(() => ({
  owner: `account-v1-${"a".repeat(64)}`,
  desktop: "00000000-0000-4000-8000-000000000001",
  grant: null as Grant | null,
  folderName: "Work",
  sessions: [] as {
    id: string;
    projectId: string;
    title: string;
    status: "running" | "waiting" | "idle";
    updatedAt: number;
    preview: string;
  }[],
  interactions: [] as { id: string; sessionId: string }[],
  eventListeners: new Set<(event: SessionPushMessage) => void>(),
  uiListeners: new Set<(event: SessionUiPush) => void>(),
}));

vi.mock("./desktopAuth", () => ({
  desktopAccessToken: async () => "header.payload.signature",
  desktopAuthGeneration: () => 0,
  hasDesktopAuth: () => true,
  loginDesktop: async () => ({
    accessToken: "header.payload.signature",
    refreshToken: "refresh-token",
    expiresAt: Date.now() + 300_000,
  }),
  clearDesktopAuth: vi.fn(),
  cancelDesktopLogin: vi.fn(),
  revokeDesktopAuth: vi.fn(async () => {}),
  desktopAuthSnapshot: () => ({ phase: "signed_in", identity: null, deadline: null, error: null }),
  desktopAuthError: (cause: unknown, fallback: string) =>
    cause instanceof Error && /^(AUTH_|ACCOUNT_)/.test(cause.message) ? cause.message : fallback,
}));
vi.mock("../settings/remoteEnrollmentStore", () => ({
  loadRemoteEnrollment: () => null,
  saveRemoteEnrollment: vi.fn(),
  clearRemoteEnrollmentDraft: vi.fn(),
}));
vi.mock("../settings/remoteStore", () => ({
  loadRemoteCredential: vi.fn(() => ({
    version: 1,
    controlVersion: 2,
    accountId: fixture.owner,
    relayOrigin: "https://relay.example",
    relayInstanceId: "relay",
    desktopId: fixture.desktop,
    desktopCredential: "d".repeat(43),
    expiresAt: "2099-01-01T00:00:00Z",
  })),
  loadRemoteGrant: () => fixture.grant,
  saveRemoteGrant: (grant: Grant) => {
    fixture.grant = grant;
  },
  loadRemoteOperations: () => [],
  saveRemoteOperations: vi.fn(),
  saveRemoteCredential: vi.fn(),
  clearRemoteCredential: vi.fn(),
  remoteStorageAvailable: () => true,
}));
vi.mock("../settings/settings", () => ({
  getSettings: () => ({ projects: [{ id: "project", name: "Project" }] }),
}));
vi.mock("../session/idleReclaim", () => ({ setRemoteViewing: () => () => {} }));
vi.mock("../session/sessionEvents", () => ({
  subscribeSessionEvents: (listener: (event: SessionPushMessage) => void) => {
    fixture.eventListeners.add(listener);
    return () => fixture.eventListeners.delete(listener);
  },
  subscribeSessionUiEvents: (listener: (event: SessionUiPush) => void) => {
    fixture.uiListeners.add(listener);
    return () => fixture.uiListeners.delete(listener);
  },
}));
vi.mock("./desktopSource", () => ({
  DesktopReadOnlySource: class {
    projects = () => [
      { id: "project", name: "Project", description: { "zh-CN": "", "en-US": "" } },
    ];
    projectFolders = () => [
      {
        id: "folder",
        name: fixture.folderName,
        color: "blue",
        icon: "code",
        collapsed: false,
        projectIds: ["project"],
      },
    ];
    private readonly track: (event: SessionPushMessage) => void;
    constructor(onRunSignal: SessionRunSignalHandler) {
      this.track = createSessionRunSignalTracker(onRunSignal, "agent_settled");
    }
    observe(event: SessionPushMessage) {
      this.track(event);
      return true;
    }
    sessions = async () => fixture.sessions;
    interactions = async () => fixture.interactions;
    notificationSession = async () => ({ id: "session-id", title: "Task", projectId: "project" });
  },
}));
vi.mock("./relaySocket", () => ({
  relaySocket: (url: string, headers: Record<string, string>) => new FakeSocket(url, headers),
}));
class FakeSocket {
  static instances: FakeSocket[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  send = vi.fn();
  close = vi.fn(() => {
    this.readyState = 3;
    this.onclose?.();
  });
  constructor(
    readonly url: string,
    readonly headers: Record<string, string>,
  ) {
    FakeSocket.instances.push(this);
  }
  receive(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
}

import { RemoteService, remoteService } from "./remoteService";

remoteService.dispose();
let service: RemoteService;
const accountToken = "header.payload.signature";
beforeEach(() => {
  vi.stubGlobal("WebSocket", { OPEN: 1 });
  FakeSocket.instances = [];
  fixture.sessions = [];
  fixture.folderName = "Work";
  fixture.interactions = [];
  fixture.eventListeners.clear();
  fixture.uiListeners.clear();
  const now = Date.now();
  fixture.grant = {
    relayInstanceId: "relay",
    desktopId: fixture.desktop,
    deviceId: "phone",
    grantId: "grant",
    grantVersion: 1,
    state: "active",
    scopes: ["projects.read", "sessions.read", "interactions.read"],
    projectIds: ["project"],
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 300_000).toISOString(),
    revokedAt: null,
    revocationReason: null,
    approvalId: "approval",
    activationId: "activation",
    activationExpiresAt: new Date(now + 300_000).toISOString(),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
      const path = new URL(url).pathname;
      const data =
        path === "/v2/account/me"
          ? { accountId: fixture.owner, accountStatus: "active" }
          : path.endsWith("/auth/desktop-access")
            ? {
                accessToken: "a".repeat(43),
                accessExpiresAt: new Date(now + LIMITS.accessMs).toISOString(),
              }
            : { grant: fixture.grant };
      return {
        status: 200,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            controlVersion: 2,
            requestId: init.headers["X-Request-Id"],
            serverTime: new Date().toISOString(),
            data,
          }),
      };
    }),
  );
  service = new RemoteService();
});
afterEach(() => {
  service.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function authenticateSocket(socket: FakeSocket) {
  socket.onopen?.();
  socket.receive({
    controlVersion: 2,
    type: "authenticated",
    securityProfile: "trusted-relay-tls-v1",
    features: RELAY_FEATURES,
    accountExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    desktopOnline: true,
    principal: {
      accountId: fixture.owner,
      role: "desktop",
      relayInstanceId: "relay",
      desktopId: fixture.desktop,
      deviceId: fixture.desktop,
      grantId: "desktop-grant",
      grantVersion: 1,
      connectionGeneration: 1,
      accessExpiresAt: new Date(Date.now() + LIMITS.accessMs).toISOString(),
    },
  });
}
async function connected() {
  await service.setAccount({ relayOrigin: "https://relay.example" });
  const socket = FakeSocket.instances[FakeSocket.instances.length - 1];
  authenticateSocket(socket);
  await vi.waitFor(() => expect(service.snapshot().connected).toBe(true));
  return socket;
}
function route(accountId = fixture.owner) {
  return {
    controlVersion: 2,
    type: "route",
    deliverySequence: 1,
    context: {
      accountId,
      relayInstanceId: "relay",
      desktopId: fixture.desktop,
      deviceId: "phone",
      grantId: "grant",
      grantVersion: 1,
      connectionGeneration: 1,
      accessExpiresAt: new Date(Date.now() + LIMITS.accessMs).toISOString(),
    },
    frame: { version: 1, type: "request", id: randomUUID(), command: "projects.list", payload: {} },
  };
}
function pendingAccountLookup() {
  let resolve!: (response: Response) => void;
  let reject!: (cause: Error) => void;
  let requestId: string | null = null;
  const response = new Promise<Response>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
    requestId = new Headers(init?.headers).get("X-Request-Id");
    return response;
  });
  return {
    wait: () => vi.waitFor(() => expect(requestId).not.toBeNull()),
    complete: () =>
      resolve(
        Response.json({
          controlVersion: 2,
          requestId,
          serverTime: new Date().toISOString(),
          data: { accountId: fixture.owner, accountStatus: "active" },
        }),
      ),
    fail: () => reject(new Error("Delayed network failure")),
  };
}

function controlErrorOnce(code: string) {
  vi.mocked(fetch).mockImplementationOnce(async (_url, init) =>
    Response.json(
      {
        controlVersion: 2,
        requestId: new Headers(init?.headers).get("X-Request-Id"),
        serverTime: new Date().toISOString(),
        error: { code, message: code, retryable: true },
      },
      { status: code === "RATE_LIMITED" ? 429 : 503 },
    ),
  );
}

function pendingControlResponse(suffix: string, data: unknown) {
  let complete!: () => void;
  const response = new Promise<void>((resolve) => {
    complete = resolve;
  });
  let requested = false;
  const original = vi.mocked(fetch).getMockImplementation();
  if (!original) throw new Error("Missing fetch fixture");
  vi.mocked(fetch).mockImplementation(async (...args) => {
    if (!String(args[0]).endsWith(suffix)) return original(...args);
    requested = true;
    await response;
    return Response.json({
      controlVersion: 2,
      requestId: new Headers(args[1]?.headers).get("X-Request-Id"),
      serverTime: new Date().toISOString(),
      data,
    });
  });
  return { wait: () => vi.waitFor(() => expect(requested).toBe(true)), complete };
}

describe("desktop v2 service", () => {
  it.each(["NETWORK_UNCERTAIN", "AUTH_NETWORK_ERROR", "STATE_UNAVAILABLE", "RATE_LIMITED"])(
    "automatically restores a cold start after temporary %s",
    async (code) => {
      vi.useFakeTimers();
      controlErrorOnce(code);
      await service.start();
      expect(service.snapshot()).toMatchObject({ connectionState: "disconnected", error: code });
      expect(FakeSocket.instances).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(LIMITS.pollMs);
      expect(FakeSocket.instances).toHaveLength(1);
      authenticateSocket(FakeSocket.instances[0]);
      await vi.advanceTimersByTimeAsync(0);
      expect(service.snapshot()).toMatchObject({ connected: true, error: null });
    },
  );
  it.each(["missing", "corrupted"] as const)(
    "does not retry a %s persisted desktop credential",
    async (state) => {
      vi.useFakeTimers();
      if (state === "missing") vi.mocked(loadRemoteCredential).mockReturnValueOnce(null);
      else
        vi.mocked(loadRemoteCredential).mockImplementationOnce(() => {
          throw new ControlError("STATE_UNAVAILABLE");
        });
      await service.start();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(fetch).not.toHaveBeenCalled();
      expect(FakeSocket.instances).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it("cancels a pending cold-start retry when paused", async () => {
    vi.useFakeTimers();
    vi.mocked(fetch).mockRejectedValueOnce(new Error("Network unavailable"));
    await service.start();
    expect(vi.getTimerCount()).toBe(1);
    service.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSocket.instances).toHaveLength(0);
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(service.snapshot().connectionState).toBe("paused");
  });
  it("uses bounded exponential delays for repeated account restoration failures", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    vi.mocked(fetch).mockRejectedValue(new Error("Network unavailable"));
    await service.start();
    let elapsed = 0;
    for (let attempt = 0; attempt < 9; attempt++) {
      const delay =
        attempt === 0 ? LIMITS.pollMs : Math.min(60_000, LIMITS.pollMs * 2 ** Math.min(attempt, 5));
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(fetch).toHaveBeenCalledTimes(attempt + 1);
      await vi.advanceTimersByTimeAsync(1);
      elapsed += delay;
      expect(fetch).toHaveBeenCalledTimes(attempt + 2);
    }
    expect(elapsed).toBeGreaterThan(60_000);
    expect(vi.getTimerCount()).toBe(1);
    vi.mocked(Math.random).mockRestore();
  });
  it.each(["ACCOUNT_AUTH_REQUIRED", "AUTH_STORE_INVALID", "AUTH_EXPIRED"])(
    "does not automatically sign in after %s",
    async (code) => {
      vi.useFakeTimers();
      controlErrorOnce(code);
      await service.start();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(fetch).toHaveBeenCalledOnce();
      expect(FakeSocket.instances).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);
      expect(service.snapshot().connectionState).toBe("paused");
    },
  );
  it.each(["pause", "reset", "replacement", "socket"] as const)(
    "ignores a delayed reconciliation after %s",
    async (change) => {
      const pending = pendingControlResponse("/reconcile", { grant: null });
      await service.start();
      const oldSocket = FakeSocket.instances[0];
      authenticateSocket(oldSocket);
      await pending.wait();
      const original = fixture.grant;
      if (!original) throw new Error("Missing grant");
      if (change === "pause") service.stop();
      else if (change === "reset") await service.resetEnrollment(true);
      else if (change === "socket") oldSocket.close();
      else fixture.grant = { ...original, grantId: "replacement" };
      const expected = fixture.grant;
      pending.complete();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fixture.grant).toEqual(expected);
      expect(service.snapshot().connected).toBe(change === "replacement");
      expect(service.snapshot().error).toBeNull();
    },
  );
  it.each(["pause", "socket", "replacement"] as const)(
    "ignores a delayed activation mismatch after %s",
    async (change) => {
      const socket = await connected();
      const active = fixture.grant;
      if (!active) throw new Error("Missing grant");
      fixture.grant = { ...active, state: "prepared", activationId: null };
      const pending = pendingControlResponse("/activation-ack", {
        state: "active",
        grant: { ...active, activationId: "wrong-activation" },
      });
      socket.receive({
        controlVersion: 2,
        type: "pairing_state",
        deliverySequence: 1,
        state: {
          revision: 1,
          grant: active,
          claim: {
            invitationId: "invitation",
            claimId: "claim",
            deviceId: "phone",
            state: "activating",
            deviceName: "Phone",
            confirmationCode: "12345678",
            expiresAt: active.activationExpiresAt,
            grant: active,
          },
        },
      });
      await pending.wait();
      if (change === "pause") service.stop();
      else if (change === "socket") socket.close();
      else fixture.grant = { ...active, grantId: "replacement" };
      const expected = fixture.grant;
      pending.complete();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fixture.grant).toEqual(expected);
      expect(service.snapshot().error).toBeNull();
      if (change === "replacement") expect(socket.close).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    "ignores account restoration completing after pause (reconnect: %s)",
    async (reconnect) => {
      const pending = pendingAccountLookup();
      const stale = service.start();
      await pending.wait();
      service.stop();
      if (reconnect) await service.start();
      pending.complete();
      await stale;
      expect(FakeSocket.instances).toHaveLength(reconnect ? 1 : 0);
      expect(service.snapshot().error).toBeNull();
    },
  );
  it.each([false, true])(
    "ignores account restoration failing after pause (reconnect: %s)",
    async (reconnect) => {
      const pending = pendingAccountLookup();
      const stale = service.start();
      await pending.wait();
      service.stop();
      if (reconnect) await service.start();
      pending.fail();
      await stale;
      expect(FakeSocket.instances).toHaveLength(reconnect ? 1 : 0);
      expect(service.snapshot().error).toBeNull();
    },
  );
  it("ignores duplicate starts while account restoration is in progress", async () => {
    const pending = pendingAccountLookup();
    const first = service.start();
    await pending.wait();
    await service.start();
    expect(fetch).toHaveBeenCalledOnce();
    pending.complete();
    await first;
    expect(FakeSocket.instances).toHaveLength(1);
  });
  it("does not reconnect after an explicit account login is paused", async () => {
    const pending = pendingAccountLookup();
    const login = service.setAccount({ relayOrigin: "https://relay.example" });
    await pending.wait();
    service.stop();
    pending.complete();
    await expect(login).rejects.toMatchObject({ code: "ACCOUNT_CHANGED" });
    expect(FakeSocket.instances).toHaveLength(0);
    expect(service.snapshot().error).toBeNull();
  });
  it("authenticates the upgrade with the account and ACKs routed business frames", async () => {
    const socket = await connected();
    expect(socket.url).toBe(`wss://relay.example/v2/connect/${fixture.desktop}`);
    expect(socket.headers).toMatchObject({
      Authorization: `Bearer ${accountToken}`,
      "X-PiDesk-Control-Version": "2",
    });
    socket.receive(route());
    await vi.waitFor(() => expect(socket.send).toHaveBeenCalledTimes(3));
    expect(JSON.parse(socket.send.mock.calls[1][0])).toEqual({
      controlVersion: 2,
      type: "ack",
      deliverySequence: 1,
    });
    expect(JSON.parse(socket.send.mock.calls[2][0])).toMatchObject({
      controlVersion: 2,
      type: "deliver",
      context: { accountId: fixture.owner },
      frame: { status: "completed", data: { projects: [{ id: "project" }] } },
    });
  });
  it("coalesces committed group edits into an overview event before periodic reconciliation", async () => {
    vi.useFakeTimers();
    const socket = await connected();
    const request = route();
    request.frame.payload = { projectFoldersVersion: 1 };
    socket.receive(request);
    await vi.advanceTimersByTimeAsync(500);
    const events = () =>
      socket.send.mock.calls
        .map(([raw]) => JSON.parse(raw).frame)
        .filter((frame) => frame?.type === "event");
    expect(events()).toHaveLength(1);
    fixture.folderName = "Renamed";
    publishProjectCatalogChange();
    publishProjectCatalogChange();
    await vi.advanceTimersByTimeAsync(500);
    expect(events()).toHaveLength(2);
    expect(events()[1]).toMatchObject({
      sessionId: "overview",
      payload: { kind: "status_changed", changes: ["projects", "sessions"] },
    });
    publishProjectCatalogChange();
    await vi.advanceTimersByTimeAsync(500);
    expect(events()).toHaveLength(2);
  });
  it("syncs a locally revoked grant during the online reconciliation tick", async () => {
    await connected();
    const activeGrant = fixture.grant;
    if (!activeGrant) throw new Error("Missing active grant");
    fixture.grant = {
      ...activeGrant,
      state: "revoked",
      grantVersion: 2,
      revokedAt: new Date().toISOString(),
      revocationReason: "project_configuration_changed",
    };
    await (service as unknown as { tick: () => Promise<void> }).tick();
    expect(
      vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/devices/phone/revoke")),
    ).toBe(true);
    expect(service.snapshot().revocationPending).toBe(false);
  });
  it("sends finished and failed notifications for observed session completions", async () => {
    const socket = await connected();
    await new Promise((resolve) => setTimeout(resolve, 300));
    fixture.sessions = [
      {
        id: "session-id",
        projectId: "project",
        title: "Task",
        status: "idle",
        updatedAt: Date.now(),
        preview: "",
      },
    ];
    const dispatchNotifications = () =>
      (
        service as unknown as { dispatchTaskNotifications: () => Promise<void> }
      ).dispatchTaskNotifications();
    await dispatchNotifications();
    fixture.sessions[0].title = `Task\n${"😀".repeat(100)}`;
    fixture.interactions = [{ id: "interaction-id", sessionId: "session-id" }];
    await dispatchNotifications();
    const interactionFrame = socket.send.mock.calls
      .map(([raw]) => JSON.parse(raw))
      .find(
        (frame) => frame.type === "task_notification" && frame.notification.kind === "interaction",
      );
    const sentTitle = String(interactionFrame?.notification.title ?? "");
    expect(sentTitle).toHaveLength(127);
    expect(
      Array.from(sentTitle).some((character) => {
        const code = character.charCodeAt(0);
        return code <= 0x1f || code === 0x7f;
      }),
    ).toBe(false);
    fixture.interactions = [];
    await dispatchNotifications();
    const publish = (...payload: PiAgentEvent[]) => {
      for (const listener of fixture.eventListeners)
        listener({ sessionId: "runtime-session-id", type: "eventBatch", payload });
    };
    const notifications = () =>
      socket.send.mock.calls
        .map(([raw]) => JSON.parse(raw))
        .filter((frame) => frame.type === "task_notification")
        .map((frame) => frame.notification.kind);
    const start = { type: "agent_start" } as const;
    const settled = { type: "agent_settled" } as const;
    const failure: PiAgentEvent = {
      type: "message_end",
      message: {
        role: "assistant",
        content: [],
        stopReason: "error",
        errorMessage: "private provider detail",
      },
    };
    fixture.sessions[0].status = "running";
    publish(start);
    await dispatchNotifications();
    const sentBeforeNotice = socket.send.mock.calls.length;
    expect(fixture.uiListeners.size).toBe(1);
    for (const listener of fixture.uiListeners) {
      listener({
        sessionId: "runtime-session-id",
        id: "configuration",
        type: "notice",
        payload: { level: "warning", message: "Warning: No models available." },
      });
    }
    await dispatchNotifications();
    expect(
      socket.send.mock.calls.slice(sentBeforeNotice).map(([raw]) => JSON.parse(raw).type),
    ).not.toContain("task_notification");
    fixture.sessions[0].status = "idle";
    publish(settled);
    await dispatchNotifications();
    await vi.waitFor(() =>
      expect(
        socket.send.mock.calls.some(
          ([raw]) =>
            JSON.parse(raw).type === "task_notification" &&
            JSON.parse(raw).notification.kind === "finished",
        ),
      ).toBe(true),
    );
    fixture.sessions[0].status = "running";
    publish(start, failure);
    await dispatchNotifications();
    expect(notifications()).toEqual(["interaction", "finished"]);
    fixture.sessions[0].status = "idle";
    publish(settled);
    await dispatchNotifications();
    await vi.waitFor(() =>
      expect(
        socket.send.mock.calls.some(
          ([raw]) =>
            JSON.parse(raw).type === "task_notification" &&
            JSON.parse(raw).notification.kind === "failed",
        ),
      ).toBe(true),
    );
    publish(settled);
    await dispatchNotifications();
    expect(notifications()).toEqual(["interaction", "finished", "failed"]);
    expect(JSON.stringify(socket.send.mock.calls)).not.toContain("private provider detail");

    publish(
      start,
      failure,
      { type: "agent_end", willRetry: true },
      { type: "auto_retry_end", success: false, finalError: "Retry cancelled" },
    );
    await dispatchNotifications();
    expect(notifications()).toHaveLength(3);
    publish({ ...settled, aborted: true });
    await dispatchNotifications();
    expect(notifications().slice(3)).toEqual(["finished"]);

    publish(start, failure, settled, start, { type: "auto_retry_end", success: true }, settled);
    await dispatchNotifications();
    expect(notifications().slice(4)).toEqual(["finished"]);
    publish(start, { type: "auto_retry_end", success: false }, settled);
    await dispatchNotifications();
    expect(notifications().slice(5)).toEqual(["failed"]);
  });
  it("closes on another account's context before exposing project data", async () => {
    const socket = await connected();
    socket.receive(route(`account-v1-${"b".repeat(64)}`));
    await vi.waitFor(() => expect(socket.close).toHaveBeenCalled());
    expect(socket.send).toHaveBeenCalledTimes(1);
  });
  it("bounds queued UTF-8 bytes independently of the pending frame count", async () => {
    const socket = await connected();
    const request = route();
    request.frame.payload = { text: "文".repeat(20_000) };
    for (let i = 0; i < 4; i++) socket.receive({ ...request, deliverySequence: i + 1 });
    expect(socket.close).not.toHaveBeenCalled();
    socket.receive({ ...request, deliverySequence: 5 });
    expect(socket.close).toHaveBeenCalledOnce();
  });
  it("bounds pending input even if a peer sends without receiving credit", async () => {
    const socket = await connected();
    for (let i = 0; i < 9; i++) socket.receive({ ...route(), deliverySequence: i + 1 });
    expect(socket.close).toHaveBeenCalled();
  });
});
