/**
 * Extension Worker 的 worker-safe 清单声明。
 */

import { describe, expect, it } from "vitest";
import { parsePideskManifest } from "../extension/contributionSchema";

describe("worker-safe manifest gate", () => {
  it("default safe=false when pidesk.worker missing", () => {
    expect(parsePideskManifest({}).workerSafe).toBe(false);
    expect(parsePideskManifest({ worker: {} }).workerSafe).toBe(false);
    expect(parsePideskManifest({ worker: { safe: false } }).workerSafe).toBe(false);
  });

  it("only explicit safe=true enables worker load", () => {
    expect(parsePideskManifest({ worker: { safe: true } }).workerSafe).toBe(true);
  });
});
