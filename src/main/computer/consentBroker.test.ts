import { expect, it, vi } from "vitest";
import { ComputerConsentBroker } from "./consentBroker";

function fixture(enabled = false, version?: number) {
  let settings = { enabled, version };
  const save = vi.fn((nextEnabled: boolean, nextVersion?: number) => {
    settings = { enabled: nextEnabled, version: nextVersion };
  });
  const changed = vi.fn();
  const create = () => new ComputerConsentBroker({ read: () => settings, save, changed });
  return { create, save, changed, read: () => settings };
}
it("requires explicit first-use consent for an existing enabled single-window installation", async () => {
  const f = fixture(true);
  const broker = f.create();
  expect(broker.allowed).toBe(false);
  const waiting = broker.ensure(new AbortController().signal);
  const pending = broker.snapshot();
  expect(pending.requestId).toBeTruthy();
  expect(f.save).not.toHaveBeenCalled();
  if (!pending.requestId) throw new Error("missing request");
  broker.decide({ requestId: pending.requestId, accept: true });
  await waiting;
  expect(broker.allowed).toBe(true);
  expect(f.create().request()).toMatchObject({
    accepted: true,
    enabled: true,
    requestId: undefined,
  });
  expect(f.save).toHaveBeenCalledOnce();
});
it("rejects declined and cancelled tool waits, and stale decisions cannot grant access", async () => {
  const f = fixture();
  const broker = f.create();
  const abort = new AbortController();
  const waiting = expect(broker.ensure(abort.signal)).rejects.toThrow("COMPUTER_CONSENT");
  const id = broker.snapshot().requestId;
  if (!id) throw new Error("missing request");
  abort.abort();
  await waiting;
  expect(broker.snapshot().requestId).toBeUndefined();
  expect(() => broker.decide({ requestId: id, accept: true })).toThrow("COMPUTER_CONSENT");
  expect(f.save).not.toHaveBeenCalled();
});
it("grants nothing on persistence failure and keeps the same dialog available for retry", async () => {
  const f = fixture();
  const broker = f.create();
  const waiting = broker.ensure(new AbortController().signal);
  const requestId = broker.snapshot().requestId;
  if (!requestId) throw new Error("missing request");
  f.save.mockImplementationOnce(() => {
    throw new Error("disk full");
  });
  expect(() => broker.decide({ requestId, accept: true })).toThrow("disk full");
  expect(broker.allowed).toBe(false);
  expect(broker.snapshot().requestId).toBe(requestId);
  broker.decide({ requestId, accept: true });
  await waiting;
  expect(broker.allowed).toBe(true);
});
it("a stale tool cannot re-enable a disabled feature; local re-enable reuses saved consent", async () => {
  const f = fixture(false, 1);
  const broker = f.create();
  await expect(broker.ensure(new AbortController().signal)).rejects.toThrow("COMPUTER_CONSENT");
  expect(f.save).not.toHaveBeenCalled();
  expect(broker.request()).toMatchObject({ enabled: true, accepted: true, requestId: undefined });
  broker.reset();
  expect(f.read()).toEqual({ enabled: false, version: undefined });
  expect(broker.request().requestId).toBeTruthy();
});
