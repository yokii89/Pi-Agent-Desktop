import { describe, expect, it } from "vitest";
import { emitPrefetchDiagnostic, subscribePrefetchDiagnostics } from "./prefetchDiagnostics";

describe("prefetch measurement tap", () => {
  it("keeps observer failures outside the session path and releases subscriptions", () => {
    const stopBroken = subscribePrefetchDiagnostics(() => {
      throw new Error("broken recorder");
    });
    const received: { stage: string; mainMs: number }[] = [];
    const stop = subscribePrefetchDiagnostics((event) => received.push(event));
    try {
      expect(() =>
        emitPrefetchDiagnostic({ stage: "skipped", reason: "quota", hintId: 17 }),
      ).not.toThrow();
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({ stage: "skipped", reason: "quota", hintId: 17 });
      expect(Number.isFinite(received[0].mainMs)).toBe(true);
      stop();
      emitPrefetchDiagnostic({ stage: "attempt" });
      expect(received).toHaveLength(1);
    } finally {
      stop();
      stopBroken();
    }
  });
});
