import {
  type ClaimStatus,
  exact,
  fail,
  type Grant,
  parseClaim,
  parseGrant,
  record,
} from "./contract";

import { type HistoryProjection, parseHistoryProjection } from "./history";

export const RELAY_FEATURE_HEADER = "X-PiDesk-Relay-Features";
export const RELAY_FEATURES = [
  "state-push-v1",
  "session-reauth-v1",
  "completed-history-v1",
  "push-notifications-v1",
  "mobile-app-state-v1",
] as const;
export type RelayFeature = (typeof RELAY_FEATURES)[number];
export const RELAY_FEATURE_VALUE = RELAY_FEATURES.join(",");
export const RELAY_TIMING = {
  directoryRefreshMs: 120_000,
  overviewLeaseMs: 180_000,
  localReconcileMs: 10_000,
  /** Room access token renews this early; normal interval = LIMITS.accessMs - renewBeforeMs. */
  renewBeforeMs: 5 * 60_000,
  /** Auth0 access tokens have shorter lifetimes and keep their own renewal window. */
  accountRenewBeforeMs: 60_000,
  /** Wait for a reauthenticate acknowledgement before replacing the socket. */
  renewAckMs: 15_000,
  /** Backoff between failed credential acquisitions inside the renewal window. */
  renewRetryMs: 30_000,
  /** Foreground app_state round trip before replacing a possibly stale socket. */
  resumeCheckMs: 15_000,
  unavailableRetryMs: 300_000,
} as const;

export interface PairingSnapshot {
  revision: number;
  grant: Grant | null;
  claim: ClaimStatus | null;
}

export function parsePairingState(value: unknown): PairingSnapshot {
  const r = exact(value, ["revision", "grant", "claim"]);
  if (!Number.isSafeInteger(r.revision) || Number(r.revision) < 0) fail("INVALID_FRAME");
  return {
    revision: r.revision as number,
    grant: r.grant === null ? null : parseGrant(r.grant),
    claim: r.claim === null ? null : parseClaim(r.claim),
  };
}

export function relayFeatures(value: unknown): RelayFeature[] {
  if (!Array.isArray(value) || value.length > RELAY_FEATURES.length) fail("VERSION_MISMATCH");
  if (new Set(value).size !== value.length) fail("VERSION_MISMATCH");
  return value.map((feature) => {
    if (!(RELAY_FEATURES as readonly unknown[]).includes(feature)) fail("VERSION_MISMATCH");
    return feature as RelayFeature;
  });
}

export const REQUIRED_RELAY_FEATURES: readonly RelayFeature[] = [
  "state-push-v1",
  "session-reauth-v1",
  "completed-history-v1",
];

export function requireRelayFeatures(value: unknown): void {
  const features = relayFeatures(value);
  if (REQUIRED_RELAY_FEATURES.some((feature) => !features.includes(feature)))
    fail("VERSION_MISMATCH");
}

export type HistoryNotice =
  | ({ kind: "history_committed"; revision: string } & Partial<HistoryProjection>)
  | { kind: "status_changed"; changes: ("projects" | "sessions")[] };

export function parseHistoryNotice(value: unknown): HistoryNotice {
  const r = record(value);
  if (r.kind === "history_committed") {
    const projection = parseHistoryProjection(r);
    exact(r, ["kind", "revision", ...(projection ? ["contentMode", "projectionVersion"] : [])]);
    if (typeof r.revision !== "string" || !r.revision || r.revision.length > 128)
      fail("INVALID_FRAME");
    return { kind: r.kind, revision: r.revision, ...projection };
  }
  exact(r, ["kind", "changes"]);
  if (r.kind !== "status_changed" || !Array.isArray(r.changes) || r.changes.length > 2)
    fail("INVALID_FRAME");
  const changes = r.changes.map((item) => {
    if (item !== "projects" && item !== "sessions") fail("INVALID_FRAME");
    return item as "projects" | "sessions";
  });
  if (new Set(changes).size !== changes.length) fail("INVALID_FRAME");
  return { kind: r.kind, changes };
}
