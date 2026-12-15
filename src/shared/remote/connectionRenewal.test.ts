import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectionRenewal } from "./connectionRenewal";
import { LIMITS, type Principal } from "./contract";
import { RELAY_TIMING } from "./features";

const owner = `account-v1-${"a".repeat(64)}`;
const SESSION_MS = 24 * 60 * 60_000;
const principal = (expires = Date.now() + LIMITS.accessMs): Principal => ({
  relayInstanceId: "relay",
  desktopId: "desktop",
  deviceId: "phone",
  grantId: "grant",
  grantVersion: 1,
  role: "mobile",
  connectionGeneration: 3,
  accessExpiresAt: new Date(expires).toISOString(),
});
afterEach(() => vi.useRealTimers());

function fixture(accessMs = LIMITS.accessMs, accountMs = SESSION_MS) {
  vi.useFakeTimers();
  const start = Date.now();
  const send = vi.fn(),
    close = vi.fn(),
    renewed = vi.fn();
  const credentials = vi.fn(async () => ({
    accessToken: "room-token",
    accountToken: "account-token",
  }));
  const renewal = new ConnectionRenewal(
    { accountId: owner, newId: () => "renew-1", now: Date.now, credentials, send, close, renewed },
    principal(start + accessMs),
  );
  renewal.start(new Date(start + accountMs).toISOString());
  return {
    renewal,
    send,
    close,
    renewed,
    credentials,
    start,
    renewAt:
      start +
      Math.min(
        accessMs - RELAY_TIMING.renewBeforeMs,
        accountMs - RELAY_TIMING.accountRenewBeforeMs,
      ),
  };
}

describe("socket credential renewal", () => {
  it("keeps room access tokens valid for at least three hours and renews five minutes early", async () => {
    expect(LIMITS.accessMs).toBe(3 * 60 * 60_000);
    const f = fixture();
    await vi.advanceTimersByTimeAsync(LIMITS.accessMs - RELAY_TIMING.renewBeforeMs - 1);
    expect(f.send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.send).toHaveBeenCalledExactlyOnceWith({
      controlVersion: 2,
      type: "reauthenticate",
      renewalId: "renew-1",
      accessToken: "room-token",
      accountToken: "account-token",
    });
    f.renewal.accept({
      renewalId: "renew-1",
      principal: { ...principal(Date.now() + LIMITS.accessMs), accountId: owner },
      accountExpiresAt: new Date(Date.now() + SESSION_MS).toISOString(),
    });
    await vi.advanceTimersByTimeAsync(RELAY_TIMING.renewBeforeMs + 1_000);
    expect(f.close).not.toHaveBeenCalled();
    expect(f.renewed).toHaveBeenCalledWith(expect.objectContaining({ connectionGeneration: 3 }));
    f.renewal.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("renews an expiring account token on its shorter window without waiting for the room token", async () => {
    const f = fixture(LIMITS.accessMs, 15 * 60_000);
    await vi.advanceTimersByTimeAsync(15 * 60_000 - RELAY_TIMING.accountRenewBeforeMs - 1);
    expect(f.send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.renewal.renewalDue).toBe(true);
    f.renewal.dispose();
  });

  it("coalesces resume checks while fetching credentials or waiting for the relay", async () => {
    const f = fixture();
    f.renewal.checkNow();
    expect(f.renewal.renewalDue).toBe(true);
    f.renewal.checkNow();
    await vi.advanceTimersByTimeAsync(10);
    expect(f.renewal.renewalDue).toBe(true);
    f.renewal.checkNow();
    expect(f.credentials).toHaveBeenCalledOnce();
    expect(f.send).toHaveBeenCalledOnce();
    f.renewal.accept({
      renewalId: "renew-1",
      principal: { ...principal(Date.now() + LIMITS.accessMs), accountId: owner },
      accountExpiresAt: new Date(Date.now() + SESSION_MS).toISOString(),
    });
    await vi.advanceTimersByTimeAsync(LIMITS.accessMs - RELAY_TIMING.renewBeforeMs);
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.close).not.toHaveBeenCalled();
    f.renewal.dispose();
  });

  it("closes when the relay does not acknowledge renewal within the configured timeout", async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(LIMITS.accessMs - RELAY_TIMING.renewBeforeMs);
    expect(f.send).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(RELAY_TIMING.renewAckMs - 1);
    expect(f.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.close).toHaveBeenCalledOnce();
    f.renewal.dispose();
  });

  it("exposes a due renewal across suspended timers and clears it only after validation", async () => {
    const f = fixture();
    expect(f.renewal.renewalDue).toBe(false);
    vi.setSystemTime(f.renewAt - 1);
    expect(f.renewal.valid).toBe(true);
    expect(f.renewal.renewalDue).toBe(false);
    vi.setSystemTime(f.renewAt);
    expect(f.renewal.renewalDue).toBe(true);
    expect(f.credentials).not.toHaveBeenCalled();
    f.renewal.checkNow();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.renewal.renewalDue).toBe(true);
    f.renewal.accept({
      renewalId: "renew-1",
      principal: { ...principal(Date.now() + LIMITS.accessMs), accountId: owner },
      accountExpiresAt: new Date(Date.now() + SESSION_MS).toISOString(),
    });
    expect(f.renewal.renewalDue).toBe(false);
    f.renewal.dispose();
  });

  it("checks wall time even when suspended timers have not fired", () => {
    const f = fixture();
    expect(f.renewal.valid).toBe(true);
    vi.setSystemTime(f.start + LIMITS.accessMs);
    expect(f.close).not.toHaveBeenCalled();
    expect(f.renewal.valid).toBe(false);
    f.renewal.dispose();
  });

  it("rejects a different subject or generation in the acknowledgement", async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(LIMITS.accessMs - RELAY_TIMING.renewBeforeMs);
    expect(() =>
      f.renewal.accept({
        renewalId: "renew-1",
        principal: { ...principal(), accountId: owner, connectionGeneration: 4 },
      }),
    ).toThrow("AUTH_REQUIRED");
    expect(() =>
      f.renewal.accept({
        renewalId: "renew-1",
        principal: { ...principal(), accountId: owner, deviceId: "other" },
      }),
    ).toThrow("AUTH_REQUIRED");
    f.renewal.dispose();
  });

  it("does not revive a socket when credentials finish after disposal", async () => {
    const f = fixture();
    let complete!: (value: { accessToken: string; accountToken: string }) => void;
    f.credentials.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    await vi.advanceTimersByTimeAsync(LIMITS.accessMs - RELAY_TIMING.renewBeforeMs);
    f.renewal.dispose();
    complete({ accessToken: "late", accountToken: "late" });
    await vi.advanceTimersByTimeAsync(LIMITS.accessMs);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.close).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds retries and closes at the original expiry if refresh stays unavailable", async () => {
    const f = fixture();
    f.credentials.mockRejectedValue(new Error("network unavailable"));
    await vi.advanceTimersByTimeAsync(LIMITS.accessMs + 1);
    expect(f.credentials.mock.calls.length).toBeLessThanOrEqual(12);
    expect(f.close).toHaveBeenCalled();
    f.renewal.dispose();
  });
});
