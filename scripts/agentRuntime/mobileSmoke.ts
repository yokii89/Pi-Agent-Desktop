import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { RemoteMessage, RemoteSession } from "../../src/main/remote/readOnlyBridge";
import type { PiAgentEvent } from "../../src/shared/ipc";
import type { Command, Grant, RoutingContext } from "../../src/shared/remote";

const main = (file: string) =>
  path.join(process.env.PIDESK_SMOKE_ROOT as string, "dist/main", file);

/** 从 v2 已认证路由的业务帧开始，不注册真实电脑、不连中转；使用真实桌面授权、去重和 SDK 实例。 */
export async function checkMobileBridge(cwd: string) {
  const { updateSettings }: typeof import("../../src/main/settings/settings") = require(
    main("settings/settings"),
  );
  const { DesktopReadOnlySource }: typeof import("../../src/main/remote/desktopSource") = require(
    main("remote/desktopSource"),
  );
  const { ReadOnlyBridge }: typeof import("../../src/main/remote/readOnlyBridge") = require(
    main("remote/readOnlyBridge"),
  );
  const events: typeof import("../../src/main/session/sessionEvents") = require(
    main("session/sessionEvents"),
  );
  const api: typeof import("../../src/main/session/piSession") = require(main("session/piSession"));
  updateSettings({ projects: [{ id: "demo", name: "Demo", dir: cwd }] });
  const binding = {
    relayInstanceId: "relay",
    desktopId: "desktop",
    deviceId: "phone",
    grantId: "grant",
    grantVersion: 1,
  };
  const expiresAt = new Date(Date.now() + 120_000).toISOString();
  const grant: Grant = {
    ...binding,
    state: "active",
    projectIds: ["demo"],
    scopes: ["projects.read", "sessions.read", "sessions.create", "sessions.send", "sessions.stop"],
    createdAt: new Date().toISOString(),
    expiresAt,
    revokedAt: null,
    revocationReason: null,
    approvalId: "approved",
    activationId: "active",
    activationExpiresAt: expiresAt,
  };
  const route: RoutingContext = { ...binding, connectionGeneration: 1, accessExpiresAt: expiresAt };
  const source = new DesktopReadOnlySource();
  const bridge = new ReadOnlyBridge(() => grant, source, randomUUID());
  const stream: PiAgentEvent[] = [];
  const unsubscribe = events.subscribeSessionEvents((msg) => {
    source.observe(msg);
    if (msg.type === "event") stream.push(msg.payload);
    if (msg.type === "eventBatch") stream.push(...msg.payload);
  });
  async function request<T>(command: Command, payload: object): Promise<T> {
    const id = randomUUID();
    const reply = (await bridge.request(route, {
      version: 1,
      type: "request",
      id,
      command,
      payload,
    })) as {
      id: string;
      status: string;
      data: T;
    };
    assert.equal(reply.id, id);
    assert.equal(reply.status, "completed");
    assert(!JSON.stringify(reply.data).includes("fixture-only"));
    return reply.data;
  }
  async function wait(type: "agent_settled" | "message_update") {
    const until = Date.now() + 10000;
    while (!stream.some((e) => e.type === type)) {
      assert(Date.now() < until, `Missing ${type}`);
      await delay(20);
    }
  }
  try {
    const { id: sessionId } = await request<{ id: string }>("sessions.create", {
      projectId: "demo",
      title: "From mobile",
      operationId: randomUUID(),
    });
    const [runtime] = api.listLiveSessions();
    assert(runtime && sessionId !== runtime);
    const history = async () =>
      (
        await request<{ messages: RemoteMessage[] }>("sessions.history", {
          sessionId,
          cursor: null,
          limit: 20,
        })
      ).messages;
    const send = { sessionId, text: "remote-round", operationId: randomUUID() };
    const started = await request<{ disposition: string }>("sessions.send", send);
    assert.equal(started.disposition, "started");
    await wait("agent_settled");
    assert.deepEqual(await request("sessions.send", send), started);
    assert.deepEqual(api.listLiveSessions(), [runtime]);
    const { sessions } = await request<{ sessions: RemoteSession[] }>("sessions.list", {
      projectId: "demo",
      cursor: null,
      limit: 20,
    });
    const session = sessions.find((s) => s.id === sessionId);
    assert(session?.status === "idle" && session.modelLabel);
    assert((await history()).some((msg) => msg.role === "assistant" && msg.text === "remote-done"));
    stream.length = 0;
    await request("sessions.send", { sessionId, text: "remote-stop", operationId: randomUUID() });
    await wait("message_update");
    assert(!(await history()).some((msg) => msg.text.includes("please-abort")));
    const stopped = await request<{ requested: boolean }>("sessions.stop", {
      sessionId,
      operationId: randomUUID(),
    });
    assert(stopped.requested);
    await wait("agent_settled");
    assert(stream.some((e) => e.type === "agent_settled" && e.aborted));
    updateSettings({ projects: [] });
    await assert.rejects(
      request("sessions.send", { ...send, operationId: randomUUID() }),
      /RESOURCE_UNAVAILABLE/,
    );
    grant.state = "revoked";
    await assert.rejects(history(), /DEVICE_REVOKED/);
  } finally {
    unsubscribe();
    bridge.clear();
    const ids = api.listLiveSessions();
    for (const id of ids) api.disposeSession(id);
    await Promise.all(ids.map(api.waitForSessionDisposal));
  }
}
