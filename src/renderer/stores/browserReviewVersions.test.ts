import { describe, expect, it } from "vitest";
import { BrowserReviewVersions } from "./browserReviewVersions";

describe("browser review invalidation", () => {
  it("cancels an ordinary screenshot wait when HMR detaches the picked target", () => {
    const versions = new BrowserReviewVersions();
    const ordinary = versions.capture();
    versions.invalidate("detached");
    expect(versions.isCurrent(ordinary)).toBe(false);
  });

  it.each([true, false])(
    "allows only the requesting verification through reload (invalidate first: %s)",
    (invalidateFirst) => {
      const versions = new BrowserReviewVersions();
      const ordinary = versions.capture();
      const verification = versions.capture();
      const finish = versions.expectReload(verification, "http://localhost/page");
      if (invalidateFirst) versions.invalidate("navigated");
      versions.navigated("http://localhost/page");
      if (!invalidateFirst) versions.invalidate("navigated");
      finish?.();
      expect(versions.isCurrent(verification)).toBe(true);
      expect(versions.isCurrent(ordinary)).toBe(false);
      versions.navigated("http://localhost/page");
      expect(versions.isCurrent(verification)).toBe(false);
    },
  );

  it("does not tolerate a reload during cleanup before the expected reload begins", () => {
    const versions = new BrowserReviewVersions();
    const verification = versions.capture();
    versions.invalidate("navigated");
    expect(versions.expectReload(verification, "http://localhost/page")).toBeNull();
  });

  it.each(["detached", "redirect", "second commit"])(
    "cancels verification for %s even during expected reload",
    (event) => {
      const versions = new BrowserReviewVersions();
      const verification = versions.capture();
      versions.expectReload(verification, "http://localhost/page");
      if (event === "detached") versions.invalidate("detached");
      if (event === "redirect") {
        versions.navigated("http://localhost/other");
        versions.navigated("http://localhost/page");
      }
      if (event === "second commit") {
        versions.navigated("http://localhost/page");
        versions.navigated("http://localhost/page");
      }
      expect(versions.isCurrent(verification)).toBe(false);
    },
  );
});
