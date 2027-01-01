import { expect, it } from "vitest";
import { COMPUTER_RECOVERABLE_ERRORS } from "../../shared/computer/errors";
import type { NativeServiceCall } from "../../shared/nativeServices";
import { nativeServiceError } from "./nativeServiceError";

const call: NativeServiceCall = {
  service: "computer",
  request: { action: "observe", inputId: "local" },
};
it("preserves only bounded recoverable computer codes across the host bridge", () => {
  for (const code of COMPUTER_RECOVERABLE_ERRORS)
    expect(nativeServiceError(call, new Error(code))).toBe(code);
  for (const error of [
    new Error("Computer helper: private application diagnostic"),
    new Error("COMPUTER_STALE_OBSERVATION private title"),
    new Error("COMPUTER_AUTHORITY"),
    "COMPUTER_STALE_OBSERVATION",
  ])
    expect(nativeServiceError(call, error)).toBe(
      "Application service unavailable or configuration changed",
    );
  expect(
    nativeServiceError(
      { service: "skills", request: { action: "list" }, loaded: [] },
      new Error("COMPUTER_STALE_OBSERVATION"),
    ),
  ).toBe("Application service unavailable or configuration changed");
});
