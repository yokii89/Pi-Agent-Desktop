import { describe, expect, it } from "vitest";
import { SessionPendingSends } from "./sessionPendingSends";

describe("SessionPendingSends", () => {
  it("cancels only unsubmitted sends for the targeted session", () => {
    const pending = new SessionPendingSends();
    const first = pending.begin("a", true);
    const submitted = pending.begin("a", false);
    const other = pending.begin("b", true);
    expect(pending.submit(submitted)).toBe(true);

    expect(pending.cancelUnsubmitted("a")).toEqual([first]);
    expect(pending.isCancelled(first)).toBe(true);
    expect(pending.submit(first)).toBe(false);
    expect(pending.isCancelled(submitted)).toBe(false);
    expect(pending.isCancelled(other)).toBe(false);
    expect(pending.hasStartPending("a")).toBe(false);
    expect(pending.hasStartPending("b")).toBe(true);
  });

  it("follows all requests across remap, including cancelled requests waiting for start", () => {
    const pending = new SessionPendingSends();
    const old = pending.begin("temporary", true);
    pending.cancelUnsubmitted("temporary");
    const retry = pending.begin("temporary", true);
    pending.remap("temporary", "authoritative");

    pending.remap("authoritative", "final");
    expect(old.rollbackSessionIds).toEqual(new Set(["temporary", "authoritative", "final"]));
    expect(old.sessionId).toBe("final");
    expect(retry.sessionId).toBe("final");
    expect(pending.cancelUnsubmitted("temporary")).toHaveLength(0);
    expect(pending.cancelUnsubmitted("final")).toEqual([retry]);
    expect(pending.submit(old)).toBe(false);
    expect(pending.submit(retry)).toBe(false);
  });

  it("keeps a later retry's start and submission independent from late completion", () => {
    const pending = new SessionPendingSends();
    const old = pending.begin("a", true);
    pending.cancelUnsubmitted("a");
    const retry = pending.begin("a", true);

    pending.finishStart(old);
    pending.finish(old);
    expect(pending.isCancelled(old)).toBe(true);
    expect(pending.hasStartPending("a")).toBe(true);
    expect(pending.hasUncancelled("a")).toBe(true);
    expect(pending.submit(old)).toBe(false);
    pending.finishStart(retry);
    expect(pending.hasStartPending("a")).toBe(false);
    expect(pending.submit(retry)).toBe(true);
    expect(pending.submit(retry)).toBe(false);
    pending.finish(retry);
    expect(pending.hasUncancelled("a")).toBe(false);
  });

  it("does not let late cancellation cleanup own a newer completed send", () => {
    const pending = new SessionPendingSends();
    const old = pending.begin("a", true);
    pending.cancelUnsubmitted("a");
    const newer = pending.begin("a", false);
    expect(pending.submit(newer)).toBe(true);
    pending.finish(newer);
    pending.finishStart(old);
    pending.finish(old);
    expect(pending.hasUncancelled("a")).toBe(false);
    expect(pending.isLatest(old)).toBe(false);
    expect(pending.isLatest(newer)).toBe(true);
  });

  it("does not overwrite the newer owner's identity when remapping an older request", () => {
    const pending = new SessionPendingSends();
    const old = pending.begin("temporary", true);
    const newer = pending.begin("authoritative", false);
    pending.submit(newer);
    pending.finish(newer);
    pending.remap("temporary", "authoritative");
    expect(pending.isLatest(old)).toBe(false);
    expect(pending.isLatest(old, "temporary")).toBe(true);
    expect(pending.isLatest(newer)).toBe(true);
    expect(old.rollbackSessionIds).toEqual(new Set(["temporary", "authoritative"]));
    expect(old.sessionId).toBe("authoritative");
    const retry = pending.begin("temporary", false);
    pending.submit(retry);
    pending.finish(retry);
    expect(pending.isLatest(old, "temporary")).toBe(false);
    expect(pending.isLatest(retry, "temporary")).toBe(true);
  });

  it("prevents a delayed start from submitting after stop while another session proceeds", async () => {
    const pending = new SessionPendingSends();
    const first = pending.begin("a", true);
    const other = pending.begin("b", true);
    let finishStart: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      finishStart = resolve;
    });
    const submitted: string[] = [];
    const send = async (request: typeof first): Promise<string | null> => {
      await started;
      pending.finishStart(request);
      if (pending.isCancelled(request)) return null;
      if (!pending.submit(request)) return null;
      submitted.push(request.sessionId);
      pending.finish(request);
      return "started";
    };
    const firstResult = send(first);
    const otherResult = send(other);
    pending.cancelUnsubmitted("a");
    finishStart?.();

    expect(await firstResult).toBeNull();
    expect(await otherResult).toBe("started");
    expect(submitted).toEqual(["b"]);
  });
});
