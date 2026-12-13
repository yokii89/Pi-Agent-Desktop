import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DesktopCredential, type Grant, LIMITS } from "../../shared/remote";

const fixture = vi.hoisted(() => ({ dir: "", secure: true, openBrowser: vi.fn() }));
vi.mock("electron", () => ({
  app: { getPath: () => fixture.dir, getLocale: () => "zh-CN" },
  shell: { openExternal: fixture.openBrowser },
  safeStorage: {
    isEncryptionAvailable: () => fixture.secure,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));
vi.mock("../session/idleReclaim", () => ({ setRemoteViewing: () => () => {} }));
vi.mock("../session/sessionEvents", () => ({
  subscribeSessionEvents: () => () => {},
  subscribeSessionUiEvents: () => () => {},
}));
vi.mock("./desktopSource", () => ({ DesktopReadOnlySource: class {} }));
vi.mock("./relaySocket", () => ({ relaySocket: vi.fn() }));

const desktop: DesktopCredential = {
  version: 1,
  controlVersion: 2,
  accountId: `account-v1-${"a".repeat(64)}`,
  relayOrigin: "https://relay.example",
  relayInstanceId: "relay",
  desktopId: "00000000-0000-4000-8000-000000000001",
  desktopCredential: "d".repeat(43),
  expiresAt: "2099-01-01T00:00:00Z",
};
const grant: Grant = {
  relayInstanceId: desktop.relayInstanceId,
  desktopId: desktop.desktopId,
  deviceId: "phone",
  grantId: "old-grant",
  grantVersion: 2,
  state: "active",
  scopes: ["projects.read", "sessions.read"],
  projectIds: ["project"],
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: desktop.expiresAt,
  revokedAt: null,
  revocationReason: null,
  approvalId: "approval",
  activationId: "activation",
  activationExpiresAt: "2026-01-01T00:01:00Z",
};
const account = {
  accessToken: "old-access",
  refreshToken: "old-refresh",
  expiresAt: 1,
  identity: { subject: "fixture|account", name: "Existing account" },
};
const project = { id: "project", dir: "D:/project", name: "Project" };
const file = (name: string) => path.join(fixture.dir, name);

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  fixture.secure = true;
  fixture.dir = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-pairing-upgrade-"));
  // 独立构造旧版格式，避免读写同时更名时 round-trip 测试仍通过。
  fs.writeFileSync(file("settings.json"), JSON.stringify({ projects: [project], theme: "light" }));
  fs.writeFileSync(file("auth0-session.bin"), JSON.stringify(account));
  fs.writeFileSync(
    file("remote-authorization.json"),
    JSON.stringify({
      version: 2,
      credential: Buffer.from(JSON.stringify(desktop)).toString("base64"),
      grant,
      operations: [],
    }),
  );
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fs.rmSync(fixture.dir, { recursive: true, force: true });
});

describe("phone pairing across desktop upgrades", () => {
  it("restores the account and the exact project allowlist even after another restart", async () => {
    const settings = await import("../settings/settings");
    const before = fs.readFileSync(file("remote-authorization.json"));
    settings.updateSettings({ projects: [project, { id: "new", dir: "D:/new", name: "New" }] });
    vi.resetModules();
    const { remoteService } = await import("./remoteService");
    try {
      expect(remoteService.snapshot()).toMatchObject({
        accountReady: true,
        auth: { phase: "signed_in", identity: account.identity },
        credentialState: "ready",
        desktopId: desktop.desktopId,
        grant,
      });
      expect(fetch).not.toHaveBeenCalled();
      expect(fs.readFileSync(file("remote-authorization.json"))).toEqual(before);
      const restarted = await import("../settings/settings");
      restarted.updateSettings({ projects: [] });
      expect(remoteService.snapshot().grant?.state).toBe("revoked");
    } finally {
      remoteService.dispose();
    }
  });

  it("does not lose a valid session to a locked file or incomplete display data", async () => {
    fs.writeFileSync(
      file("auth0-session.bin"),
      JSON.stringify({ ...account, identity: { subject: "fixture|account" } }),
    );
    const auth = await import("./desktopAuth");
    const read = vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    });
    expect(auth.desktopAuthSnapshot()).toMatchObject({
      phase: "error",
      error: "AUTH_STORE_INVALID",
    });
    read.mockRestore();
    expect(auth.desktopAuthSnapshot()).toMatchObject({ phase: "signed_in", error: null });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves both stores while encryption is unavailable and retries reading them", async () => {
    const { remoteService } = await import("./remoteService");
    try {
      fixture.secure = false;
      await remoteService.start();
      expect(remoteService.snapshot().credentialState).toBe("invalid");
      fixture.secure = true;
      expect(remoteService.snapshot()).toMatchObject({
        accountReady: true,
        credentialState: "ready",
        grant,
      });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      remoteService.dispose();
    }
  });

  it.each(["AUTH_NETWORK_UNAVAILABLE", "AUTH_NETWORK_TIMEOUT"])(
    "retries %s on cold start without re-enrollment or sign-in",
    async (code) => {
      const { remoteService } = await import("./remoteService");
      vi.useFakeTimers();
      const failure = new Error("offline");
      if (code === "AUTH_NETWORK_TIMEOUT") failure.name = "TimeoutError";
      vi.mocked(fetch)
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce(
          Response.json({
            access_token: "new-access",
            refresh_token: "new-refresh",
            expires_in: 900,
          }),
        )
        .mockRejectedValue(new Error("relay offline"));
      try {
        await remoteService.start();
        expect(remoteService.snapshot()).toMatchObject({
          accountReady: true,
          error: code,
          grant,
          connectionState: "disconnected",
        });
        await vi.advanceTimersByTimeAsync(LIMITS.pollMs);
        expect(remoteService.snapshot().error).toBe("NETWORK_UNCERTAIN");
        expect(fixture.openBrowser).not.toHaveBeenCalled();
      } finally {
        remoteService.dispose();
      }
      vi.resetModules();
      expect((await import("../settings/desktopAuthStore")).loadDesktopAuth()?.refreshToken).toBe(
        "new-refresh",
      );
      expect((await import("../settings/remoteStore")).loadRemoteGrant()).toEqual(grant);
    },
  );

  it("does not treat a temporary provider failure as a logout or block quitting", async () => {
    const auth = await import("./desktopAuth");
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ error: "invalid_grant" }, { status: 503 }),
    );
    const refresh = auth.desktopAccessToken();
    const pending = auth.pendingDesktopRefresh();
    await expect(refresh).rejects.toThrow("AUTH_NETWORK_UNAVAILABLE");
    await expect(pending).resolves.toBeUndefined();
    expect(auth.desktopAuthSnapshot().phase).toBe("signed_in");
    expect(JSON.parse(fs.readFileSync(file("auth0-session.bin"), "utf8"))).toEqual(account);
  });

  it("waits for the new token to be saved and does not refresh twice on quit", async () => {
    const auth = await import("./desktopAuth");
    expect(auth.pendingDesktopRefresh()).toBeNull();
    let finish!: (response: Response) => void;
    vi.mocked(fetch)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockRejectedValue(new Error("profile offline"));
    const refresh = auth.desktopAccessToken();
    const settled = vi.fn();
    const pending = auth.pendingDesktopRefresh()?.then(settled);
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
    finish(
      Response.json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 900 }),
    );
    await pending;
    expect(settled).toHaveBeenCalledOnce();
    expect(JSON.parse(fs.readFileSync(file("auth0-session.bin"), "utf8")).refreshToken).toBe(
      "new-refresh",
    );
    await refresh;
    expect(auth.pendingDesktopRefresh()).toBeNull();
  });
});
