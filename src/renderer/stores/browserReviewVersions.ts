import type { InspectorInvalidationReason } from "../../shared/ipc";

export interface BrowserReviewVersion {
  document: number;
  target: number;
}

/** Only the verification that requested a reload may cross its document invalidation. */
export class BrowserReviewVersions {
  private document = 0;
  private target = 0;
  private expected: {
    version: BrowserReviewVersion;
    url: string;
    committed: boolean;
    invalidated: boolean;
  } | null = null;

  capture(): BrowserReviewVersion {
    return { document: this.document, target: this.target };
  }

  isCurrent(version: BrowserReviewVersion): boolean {
    return version.document === this.document && version.target === this.target;
  }

  navigated(url: string): void {
    const expected = this.expected;
    const accepted =
      expected && this.isCurrent(expected.version) && expected.url === url && !expected.committed;
    this.document += 1;
    if (accepted) {
      expected.committed = true;
      expected.version.document = this.document;
    }
  }

  invalidate(reason: InspectorInvalidationReason): void {
    const expected = this.expected;
    const accepted =
      expected &&
      this.isCurrent(expected.version) &&
      reason === "navigated" &&
      !expected.invalidated;
    this.target += 1;
    if (accepted) {
      expected.invalidated = true;
      expected.version.target = this.target;
    }
  }

  expectReload(version: BrowserReviewVersion, url: string): (() => void) | null {
    if (!this.isCurrent(version)) return null;
    const expected = { version, url, committed: false, invalidated: false };
    this.expected = expected;
    return () => {
      if (this.expected === expected) this.expected = null;
    };
  }
}
