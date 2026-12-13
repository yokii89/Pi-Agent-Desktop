import { isDeepStrictEqual } from "node:util";
import {
  ALL_SCOPES,
  type ClaimStatus,
  type ControlClient,
  exact,
  fail,
  type Grant,
  LIMITS,
  type PairingQr,
  parseClaim,
  parseGrant,
  parseQr,
  revoked,
  sameAuthorization,
} from "../../shared/remote";

type IsCurrent = () => boolean;
const alwaysCurrent: IsCurrent = () => true;

export interface DesktopGrantStore {
  read(): Grant | null;
  save(grant: Grant): void;
}
/** Desktop is the authority. Every state transition is durable before it is acknowledged. */
export class DesktopPairing {
  claim: ClaimStatus | null = null;
  qr: PairingQr | null = null;
  revocationPending = false;
  private syncedRevocation: Grant | null = null;
  constructor(
    readonly client: ControlClient,
    private readonly store: DesktopGrantStore,
    private readonly newId: () => string,
    private readonly projects: () => readonly string[],
    readonly binding: { relayInstanceId: string; desktopId: string },
    private readonly access: () => Promise<string>,
  ) {}
  get grant(): Grant | null {
    return this.store.read();
  }
  needsRevocationSync(): boolean {
    const grant = this.grant;
    return grant?.state === "revoked" && !isDeepStrictEqual(this.syncedRevocation, grant);
  }
  private markRevocationSynced(): void {
    const grant = this.grant;
    this.syncedRevocation = grant?.state === "revoked" ? structuredClone(grant) : null;
  }
  private async call<T>(
    path: string,
    body: Record<string, unknown> | null,
    parse: (v: unknown) => T,
    isCurrent: IsCurrent = alwaysCurrent,
  ): Promise<T> {
    if (!isCurrent()) fail("DESKTOP_OFFLINE");
    const access = await this.access();
    if (!isCurrent()) fail("DESKTOP_OFFLINE");
    return this.client.request(
      body === null ? "GET" : "POST",
      path,
      access,
      body,
      parse,
      undefined,
      async () => {
        if (!isCurrent()) fail("DESKTOP_OFFLINE");
      },
    );
  }
  async invite(): Promise<PairingQr> {
    this.qr = null;
    this.claim = null;
    this.qr = await this.call("/pairings", {}, (v) => parseQr(JSON.stringify(v)));
    return this.qr;
  }
  expireInvitation(): void {
    if (this.qr && this.client.now() >= Date.parse(this.qr.expiresAt)) this.qr = null;
  }
  async poll(): Promise<void> {
    const state = await this.call("/state", null, (v) => {
      const r = exact(v, ["grant", "claim"]);
      return {
        grant: r.grant === null ? null : parseGrant(r.grant),
        claim: r.claim === null ? null : parseClaim(r.claim),
      };
    });
    await this.applyState(state);
  }
  async applyState(
    state: { grant: Grant | null; claim: ClaimStatus | null },
    isCurrent: IsCurrent = alwaysCurrent,
  ): Promise<void> {
    if (!isCurrent()) return;
    this.claim = state.claim;
    if (state.claim || (this.qr && this.client.now() >= Date.parse(this.qr.expiresAt)))
      this.qr = null;
    const local = this.grant;
    if (
      local?.state === "revoked" &&
      state.grant?.grantId === local.grantId &&
      state.grant.state !== "revoked"
    ) {
      await this.revoke(isCurrent);
      return;
    }
    if (
      local?.state === "prepared" &&
      !state.claim &&
      (!state.grant || state.grant.state === "revoked")
    )
      this.store.save(revoked(local, this.client.now(), "pairing_terminated"));
    if (
      local &&
      state.grant?.grantId === local.grantId &&
      state.grant.state === "revoked" &&
      local.state !== "revoked"
    )
      this.store.save(revoked(local, this.client.now(), "relay_revoked"));
    const current = this.grant;
    if (
      current?.state === "revoked" &&
      (!state.grant ||
        (state.grant.state === "revoked" &&
          state.grant.grantId === current.grantId &&
          state.grant.grantVersion >= current.grantVersion))
    )
      this.markRevocationSynced();
    if (this.claim?.state === "activating") await this.activate(this.claim, isCurrent);
  }
  async approve(claimId: string): Promise<void> {
    const claim = this.claim;
    if (
      !claim ||
      claim.claimId !== claimId ||
      !["claimed", "approved"].includes(claim.state) ||
      this.client.now() >= Date.parse(claim.expiresAt)
    )
      fail("PAIRING_UNAVAILABLE");
    const selectedScopes = [...ALL_SCOPES].sort();
    let grant = this.grant;
    if (grant && grant.state !== "revoked") {
      const existing = grant;
      if (
        existing.deviceId !== claim.deviceId ||
        existing.state !== "prepared" ||
        existing.projectIds !== "all" ||
        JSON.stringify([...existing.scopes].sort()) !== JSON.stringify(selectedScopes)
      )
        fail("IDEMPOTENCY_CONFLICT");
    } else {
      const now = this.client.now();
      grant = {
        relayInstanceId: this.binding.relayInstanceId,
        desktopId: this.binding.desktopId,
        grantId: this.newId(),
        deviceId: claim.deviceId,
        grantVersion: 1,
        state: "prepared",
        scopes: selectedScopes,
        projectIds: "all",
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + LIMITS.grantMs).toISOString(),
        revokedAt: null,
        revocationReason: null,
        approvalId: this.newId(),
        activationId: null,
        activationExpiresAt: new Date(now + LIMITS.activationMs).toISOString(),
      };
      this.store.save(grant);
    }
    this.claim = await this.call(
      `/claims/${claim.claimId}/approve`,
      { approvalId: grant.approvalId, grant },
      parseClaim,
    );
  }
  async reject(): Promise<void> {
    if (!this.claim) fail("PAIRING_UNAVAILABLE");
    const local = this.grant;
    if (local?.state === "prepared") this.store.save(revoked(local, this.client.now(), "rejected"));
    this.claim = await this.call(`/claims/${this.claim.claimId}/reject`, {}, parseClaim);
    this.qr = null;
  }
  private async activate(claim: ClaimStatus, isCurrent: IsCurrent): Promise<void> {
    if (!isCurrent()) return;
    const remote = claim.grant;
    let local = this.grant;
    if (
      !local ||
      !remote ||
      local.state === "revoked" ||
      !sameAuthorization(local, remote) ||
      claim.deviceId !== local.deviceId ||
      remote.state === "revoked" ||
      !remote.activationId ||
      this.client.now() >= Date.parse(local.activationExpiresAt) ||
      (local.projectIds !== "all" && local.projectIds.some((p) => !this.projects().includes(p)))
    )
      fail("DEVICE_REVOKED");
    if (local.activationId && local.activationId !== remote.activationId)
      fail("IDEMPOTENCY_CONFLICT");
    if (local.state !== "active") {
      local = { ...local, state: "active", activationId: remote.activationId };
      this.store.save(local);
    }
    const activated = structuredClone(local);
    const activationCurrent = () => isCurrent() && isDeepStrictEqual(this.grant, activated);
    const confirmed = await this.call(
      "/activation-ack",
      {
        grantId: local.grantId,
        grantVersion: local.grantVersion,
        activationId: local.activationId,
      },
      (v) => {
        const r = exact(v, ["state", "grant"]);
        if (r.state !== "active") fail("STATE_UNAVAILABLE");
        return parseGrant(r.grant);
      },
      activationCurrent,
    ).catch((cause: unknown) => {
      if (activationCurrent()) throw cause;
      return null;
    });
    if (!activationCurrent() || !confirmed) return;
    if (!sameAuthorization(local, confirmed) || confirmed.activationId !== local.activationId) {
      this.store.save(revoked(local, this.client.now(), "activation_mismatch"));
      this.revocationPending = true;
      fail("DEVICE_REVOKED");
    }
  }
  async reconcile(startup: boolean, isCurrent: IsCurrent = alwaysCurrent): Promise<void> {
    if (!isCurrent()) return;
    const local = this.grant;
    // An interrupted prepared grant never survives a desktop process restart.
    if (startup && local?.state === "prepared")
      this.store.save(revoked(local, this.client.now(), "desktop_restart"));
    // Bind the reply to the complete persisted grant, including its activation and state.
    const requested = structuredClone(this.grant);
    const reconciliationCurrent = () => isCurrent() && isDeepStrictEqual(this.grant, requested);
    const remote = await this.call(
      "/reconcile",
      { grant: requested, startup },
      (v) => {
        const r = exact(v, ["grant"]);
        return r.grant === null ? null : parseGrant(r.grant);
      },
      reconciliationCurrent,
    ).catch((cause: unknown) => {
      if (reconciliationCurrent()) throw cause;
      return null;
    });
    if (!reconciliationCurrent()) return;
    const current = this.grant;
    if (
      current &&
      current.state !== "revoked" &&
      (!remote || remote.state === "revoked" || !sameAuthorization(current, remote))
    )
      this.store.save(revoked(current, this.client.now(), "reconciliation"));
    const updated = this.grant;
    if (updated?.state === "revoked" && (!remote || remote.state === "revoked"))
      this.markRevocationSynced();
    this.revocationPending = false;
  }
  async revoke(isCurrent: IsCurrent = alwaysCurrent): Promise<void> {
    if (!isCurrent()) return;
    const local = this.grant;
    if (!local) return;
    const next = revoked(local, this.client.now(), "user_revoked");
    this.store.save(next);
    this.revocationPending = true;
    this.qr = null;
    const revocationCurrent = () => isCurrent() && isDeepStrictEqual(this.grant, next);
    await this.call(
      `/devices/${next.deviceId}/revoke`,
      { grantId: next.grantId, grantVersion: next.grantVersion },
      (v) => exact(v, ["grant"]),
      revocationCurrent,
    ).catch((cause: unknown) => {
      if (revocationCurrent()) throw cause;
    });
    if (!revocationCurrent()) return;
    this.revocationPending = false;
    this.syncedRevocation = structuredClone(next);
  }
}
