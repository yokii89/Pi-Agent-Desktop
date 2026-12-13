import { describe, expect, it, vi } from "vitest";
import {
  ALL_SCOPES,
  type ClaimStatus,
  ControlClient,
  ControlError,
  type ControlFetch,
  type Grant,
  LIMITS,
  READ_SCOPES,
} from "../../shared/remote";
import { DesktopPairing } from "./desktopPairing";

const now = Date.parse("2026-11-19T10:00:00Z");
const binding = { relayInstanceId: "relay-1", desktopId: "00000000-0000-4000-8000-000000000001" };
const baseGrant = (): Grant => ({
  ...binding,
  deviceId: "phone-1",
  grantId: "grant-1",
  grantVersion: 1,
  state: "prepared",
  scopes: [...READ_SCOPES],
  projectIds: ["allowed", "other"],
  createdAt: new Date(now).toISOString(),
  expiresAt: new Date(now + LIMITS.grantMs).toISOString(),
  revokedAt: null,
  revocationReason: null,
  approvalId: "approval-1",
  activationId: null,
  activationExpiresAt: new Date(now + LIMITS.activationMs).toISOString(),
});
const baseClaim = (): ClaimStatus => ({
  invitationId: "invitation-1",
  claimId: "claim-1",
  deviceId: "phone-1",
  state: "claimed",
  deviceName: "Test phone",
  confirmationCode: "12345678",
  expiresAt: new Date(now + LIMITS.approvalMs).toISOString(),
  grant: null,
});

function fixture(initial: Grant | null = baseGrant()) {
  let saved = structuredClone(initial);
  let relay = structuredClone(initial);
  let claim = baseClaim();
  let acknowledged: Grant | null = null;
  let nextId = 0;
  const save = vi.fn((grant: Grant) => {
    saved = structuredClone(grant);
  });
  const fetcher = vi.fn<ControlFetch>(async (url, init) => {
    const route = new URL(url).pathname.slice(`/v2/desktops/${binding.desktopId}`.length);
    let data: unknown;
    if (route === "/state") data = { grant: relay, claim };
    else if (route === "/reconcile") data = { grant: relay };
    else if (route === "/activation-ack") {
      expect(saved?.state).toBe("active");
      data = { state: "active", grant: acknowledged ?? saved };
    } else if (route === `/claims/${claim.claimId}/approve`) {
      expect(saved?.state).toBe("prepared");
      data = { ...claim, state: "approved", grant: saved };
    } else if (route === `/devices/${claim.deviceId}/revoke`) {
      data = { grant: { ...saved, state: "revoked" } };
    } else throw new Error(`Unexpected route: ${route}`);
    return {
      status: 200,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({
          controlVersion: 2,
          requestId: init.headers["X-Request-Id"],
          serverTime: new Date(now).toISOString(),
          data,
        }),
    };
  });
  const client = new ControlClient(
    "https://relay.example.invalid",
    () => `request-${++nextId}`,
    fetcher,
    () => now,
    {
      account: { accountId: `account-v1-${"a".repeat(64)}`, token: async () => "account-token" },
      desktopId: binding.desktopId,
    },
  );
  const pairing = new DesktopPairing(
    client,
    { read: () => saved, save },
    () => `generated-${++nextId}`,
    () => ["allowed", "other"],
    binding,
    async () => "a".repeat(43),
  );
  pairing.claim = claim;
  return {
    pairing,
    save,
    fetcher,
    saved: () => saved,
    relay: (grant: Grant | null) => {
      relay = grant;
    },
    claim: (value: ClaimStatus) => {
      claim = value;
      pairing.claim = value;
    },
    ack: (grant: Grant) => {
      acknowledged = grant;
    },
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function delayRequest(f: ReturnType<typeof fixture>, failure = false) {
  const requested = deferred();
  const released = deferred();
  const fetcher = f.fetcher.getMockImplementation();
  if (!fetcher) throw new Error("Missing fetch fixture");
  f.fetcher.mockImplementationOnce(async (...args) => {
    const response = await fetcher(...args);
    requested.resolve();
    await released.promise;
    if (failure) throw new Error("Delayed network failure");
    return response;
  });
  return { requested: requested.promise, release: released.resolve };
}

describe("desktop pairing authorization", () => {
  it.each(["replacement", "activation", "revocation"] as const)(
    "ignores reconciliation when the requested grant changed by %s",
    async (change) => {
      const local: Grant = { ...baseGrant(), state: "active", activationId: "activation-1" };
      const f = fixture(local);
      f.relay(null);
      const pending = delayRequest(f);
      const reconcile = f.pairing.reconcile(false);
      await pending.requested;
      const next: Grant =
        change === "replacement"
          ? { ...local, grantId: "replacement" }
          : change === "activation"
            ? { ...local, activationId: "replacement-activation" }
            : {
                ...local,
                state: "revoked",
                grantVersion: 2,
                revokedAt: new Date(now).toISOString(),
                revocationReason: "user_revoked",
              };
      f.save(next);
      f.save.mockClear();
      pending.release();
      await reconcile;
      expect(f.saved()).toEqual(next);
      expect(f.save).not.toHaveBeenCalled();
      if (change === "revocation") expect(f.pairing.needsRevocationSync()).toBe(true);
    },
  );

  it.each(["reconcile", "activation"] as const)(
    "ignores a stale %s failure after a replacement grant is persisted",
    async (operation) => {
      const local: Grant = { ...baseGrant(), state: "active", activationId: "activation-1" };
      const f = fixture(local);
      const pending = delayRequest(f, true);
      const result =
        operation === "reconcile"
          ? f.pairing.reconcile(false)
          : f.pairing.applyState({
              grant: local,
              claim: { ...baseClaim(), state: "activating", grant: local },
            });
      await pending.requested;
      const replacement = { ...local, grantId: "replacement" };
      f.save(replacement);
      f.save.mockClear();
      pending.release();
      await expect(result).resolves.toBeUndefined();
      expect(f.saved()).toEqual(replacement);
      expect(f.save).not.toHaveBeenCalled();
    },
  );

  it("ignores a reconcile response after its connection becomes obsolete", async () => {
    const local: Grant = { ...baseGrant(), state: "active", activationId: "activation-1" };
    const f = fixture(local);
    f.relay(null);
    const pending = delayRequest(f);
    let current = true;
    const reconcile = f.pairing.reconcile(false, () => current);
    await pending.requested;
    current = false;
    pending.release();
    await reconcile;
    expect(f.saved()).toEqual(local);
    expect(f.save).not.toHaveBeenCalled();
  });

  it("does not send an obsolete reconciliation after account-token acquisition finishes", async () => {
    const local: Grant = { ...baseGrant(), state: "active", activationId: "activation-1" };
    const f = fixture(local);
    const entered = deferred();
    const resumed = deferred();
    f.pairing.client.v2.account.token = async () => {
      entered.resolve();
      await resumed.promise;
      return "account-token";
    };
    let current = true;
    const result = f.pairing.reconcile(false, () => current);
    await entered.promise;
    current = false;
    resumed.resolve();
    await result;
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.saved()).toEqual(local);
    expect(f.save).not.toHaveBeenCalled();
  });
  it("does not apply obsolete state or revoke a prepared grant on an obsolete startup", async () => {
    const f = fixture();
    await f.pairing.applyState({ grant: null, claim: null }, () => false);
    await f.pairing.reconcile(true, () => false);
    expect(f.save).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.pairing.claim).toEqual(baseClaim());
  });

  it.each(["replacement", "pause"] as const)(
    "ignores a mismatched activation acknowledgment after %s",
    async (change) => {
      const local = baseGrant();
      const f = fixture(local);
      const claim: ClaimStatus = {
        ...baseClaim(),
        state: "activating",
        grant: { ...local, activationId: "activation-1" },
      };
      f.ack({ ...local, state: "active", activationId: "mismatched" });
      const pending = delayRequest(f);
      let current = true;
      const applying = f.pairing.applyState({ grant: local, claim }, () => current);
      await pending.requested;
      const expected: Grant = { ...local, state: "active", activationId: "activation-1" };
      if (change === "replacement") {
        expected.grantId = "replacement";
        f.save(expected);
      } else current = false;
      f.save.mockClear();
      pending.release();
      await applying;
      expect(f.saved()).toEqual(expected);
      expect(f.save).not.toHaveBeenCalled();
      expect(f.pairing.revocationPending).toBe(false);
    },
  );

  it("keeps a replacement revocation pending when a pushed state acknowledges an older grant", async () => {
    const local: Grant = {
      ...baseGrant(),
      state: "revoked",
      grantVersion: 2,
      revokedAt: new Date(now).toISOString(),
      revocationReason: "user_revoked",
    };
    const f = fixture(local);
    await f.pairing.applyState({ grant: { ...local, grantId: "old-grant" }, claim: null });
    expect(f.pairing.needsRevocationSync()).toBe(true);
    await f.pairing.applyState({ grant: local, claim: null });
    expect(f.pairing.needsRevocationSync()).toBe(false);
    f.save({ ...local, grantId: "replacement" });
    expect(f.pairing.needsRevocationSync()).toBe(true);
  });

  it("does not mark a replacement revoked grant as synchronized by an old revoke response", async () => {
    const f = fixture({ ...baseGrant(), state: "active", activationId: "activation-1" });
    const pending = delayRequest(f);
    const revoking = f.pairing.revoke();
    await pending.requested;
    const revokedGrant = f.saved();
    if (!revokedGrant) throw new Error("Missing revoked grant");
    f.save({ ...revokedGrant, grantId: "replacement" });
    pending.release();
    await revoking;
    expect(f.pairing.needsRevocationSync()).toBe(true);
    expect(f.pairing.revocationPending).toBe(true);
  });

  it("rejects approval of a different claim than the one the desktop user confirmed", async () => {
    const f = fixture(null);
    f.claim({ ...baseClaim(), claimId: "new-claim", deviceId: "other-phone" });
    await expect(f.pairing.approve("claim-1")).rejects.toThrow("PAIRING_UNAVAILABLE");
    expect(f.save).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it("rejects an expired claim before saving an authorization", async () => {
    const f = fixture(null);
    f.claim({ ...baseClaim(), expiresAt: new Date(now).toISOString() });
    f.claim({ ...baseClaim(), expiresAt: new Date(now).toISOString() });
    await expect(f.pairing.approve("claim-1")).rejects.toThrow("PAIRING_UNAVAILABLE");
    expect(f.save).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it("approves the full v2 project and action range after desktop confirmation", async () => {
    const f = fixture(null);
    await f.pairing.approve("claim-1");
    expect(f.saved()).toMatchObject({
      state: "prepared",
      projectIds: "all",
      scopes: [...ALL_SCOPES].sort(),
    });
    expect(f.pairing.claim?.state).toBe("approved");
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not expand an interrupted previously restricted grant", async () => {
    const f = fixture();
    await expect(f.pairing.approve("claim-1")).rejects.toThrow("IDEMPOTENCY_CONFLICT");
    expect(f.save).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it("never sends approval when the local authorization cannot be persisted", async () => {
    const f = fixture(null);
    f.save.mockImplementationOnce(() => {
      throw new ControlError("STATE_UNAVAILABLE");
    });
    await expect(f.pairing.approve("claim-1")).rejects.toThrow("STATE_UNAVAILABLE");
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.saved()).toBeNull();
  });

  it.each(["scopes", "projectIds"] as const)(
    "revokes a reconciled grant with different %s",
    async (field) => {
      const local: Grant = { ...baseGrant(), state: "active", activationId: "activation-1" };
      const f = fixture(local);
      const remote =
        field === "scopes"
          ? { ...local, scopes: [...READ_SCOPES, "sessions.send" as const] }
          : { ...local, projectIds: ["allowed"] };
      f.relay(remote);
      await f.pairing.reconcile(false);
      expect(f.saved()).toMatchObject({ state: "revoked", grantVersion: 2 });
    },
  );

  it("accepts equivalent authorization sets regardless of ordering", async () => {
    const local: Grant = { ...baseGrant(), state: "active", activationId: "activation-1" };
    const f = fixture(local);
    f.relay({
      ...local,
      scopes: [...local.scopes].reverse(),
      projectIds: [...local.projectIds].reverse(),
    });
    await f.pairing.reconcile(false);
    expect(f.saved()).toEqual(local);
    expect(f.save).not.toHaveBeenCalled();
  });

  it.each(["scopes", "projectIds", "deviceId"] as const)(
    "rejects activation with changed %s",
    async (field) => {
      const local = baseGrant();
      const f = fixture(local);
      const remote: Grant = { ...local, activationId: "activation-1" };
      if (field === "scopes") remote.scopes = [...READ_SCOPES, "sessions.send"];
      if (field === "projectIds") remote.projectIds = ["allowed"];
      f.claim({
        ...baseClaim(),
        state: "activating",
        deviceId: field === "deviceId" ? "other-phone" : local.deviceId,
        grant: remote,
      });
      await expect(f.pairing.poll()).rejects.toThrow("DEVICE_REVOKED");
      expect(f.saved()?.state).toBe("prepared");
      expect(f.fetcher).toHaveBeenCalledTimes(1);
    },
  );

  it("persists activation before acknowledgment and checks the acknowledged authorization", async () => {
    const local = baseGrant();
    const f = fixture(local);
    f.claim({
      ...baseClaim(),
      state: "activating",
      grant: { ...local, activationId: "activation-1" },
    });
    await f.pairing.poll();
    expect(f.saved()).toMatchObject({ state: "active", activationId: "activation-1" });
    expect(f.fetcher).toHaveBeenCalledTimes(2);
  });

  it("revokes local access if acknowledgment changes the approved capabilities", async () => {
    const local = baseGrant();
    const f = fixture(local);
    f.claim({
      ...baseClaim(),
      state: "activating",
      grant: { ...local, activationId: "activation-1" },
    });
    f.ack({
      ...local,
      state: "active",
      activationId: "activation-1",
      scopes: [...READ_SCOPES, "sessions.send"],
    });
    await expect(f.pairing.poll()).rejects.toThrow("DEVICE_REVOKED");
    expect(f.saved()).toMatchObject({ state: "revoked", revocationReason: "activation_mismatch" });
    expect(f.pairing.revocationPending).toBe(true);
  });

  it("syncs a locally revoked grant before clearing its pending state", async () => {
    const local: Grant = { ...baseGrant(), state: "active", activationId: "activation-1" };
    const f = fixture(local);
    f.save({
      ...local,
      state: "revoked",
      grantVersion: 2,
      revokedAt: new Date(now).toISOString(),
      revocationReason: "project_configuration_changed",
    });
    expect(f.pairing.needsRevocationSync()).toBe(true);
    await f.pairing.revoke();
    expect(f.pairing.needsRevocationSync()).toBe(false);
    expect(f.pairing.revocationPending).toBe(false);
    expect(f.fetcher).toHaveBeenCalledWith(
      expect.stringContaining("/devices/phone-1/revoke"),
      expect.anything(),
    );
  });
  it("invalidates an interrupted prepared grant before reconciling after restart", async () => {
    const f = fixture();
    await f.pairing.reconcile(true);
    expect(f.saved()).toMatchObject({ state: "revoked", revocationReason: "desktop_restart" });
    const body = JSON.parse(f.fetcher.mock.calls[0][1].body ?? "{}");
    expect(body.grant.state).toBe("revoked");
  });
});
