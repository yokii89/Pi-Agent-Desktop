import { expect, it } from "vitest";
import {
  getSessionComputerWait,
  noteSessionComputerTool,
  publishSessionActivity,
  revokeSessionComputerInput,
} from "./sessionActivity";

it("binds only an accepted original local input and an actually executing Guide tool", () => {
  const token = {};
  const sessionId = "guide-local";
  const get = () => getSessionComputerWait(sessionId, token, "input", "tool");
  publishSessionActivity({
    sessionId,
    token,
    kind: "input",
    origin: { id: "input", source: "local" },
  });
  noteSessionComputerTool(sessionId, token, "tool", "computer_request_guide");
  expect(get()).toBeNull();
  publishSessionActivity({
    sessionId,
    token,
    kind: "accepted",
    inputId: "input",
    disposition: "started",
  });
  noteSessionComputerTool(sessionId, token, "tool", "computer_observe");
  expect(get()).toBeNull();
  noteSessionComputerTool(sessionId, token, "tool", "computer_request_guide");
  const wait = get();
  expect(wait?.signal.aborted).toBe(false);
  expect(getSessionComputerWait(sessionId, {}, "input", "tool")).toBeNull();
  noteSessionComputerTool(sessionId, {}, "tool");
  expect(get()).toBe(wait);
  noteSessionComputerTool(sessionId, token, "tool");
  expect(wait?.signal.aborted).toBe(true);
  expect(get()).toBeNull();
  publishSessionActivity({ sessionId, token, kind: "exit" });
});
it.each(["remote", "scheduler", "extension", "unknown"] as const)(
  "%s input cannot create a waiting proof",
  (source) => {
    const token = {};
    const sessionId = `guide-${source}`;
    publishSessionActivity({ sessionId, token, kind: "input", origin: { id: "input", source } });
    publishSessionActivity({
      sessionId,
      token,
      kind: "accepted",
      inputId: "input",
      disposition: "started",
    });
    noteSessionComputerTool(sessionId, token, "tool", "computer_request_guide");
    expect(getSessionComputerWait(sessionId, token, "input", "tool")).toBeNull();
    publishSessionActivity({ sessionId, token, kind: "exit" });
  },
);
it("revokes waiting proof synchronously on access changes, abort and SDK-generated follow-up cancellation", () => {
  for (const kind of ["access", "abort", "followup"] as const) {
    const token = {};
    const sessionId = `guide-revoke-${kind}`;
    publishSessionActivity({
      sessionId,
      token,
      kind: "input",
      origin: { id: "input", source: "local" },
    });
    publishSessionActivity({
      sessionId,
      token,
      kind: "accepted",
      inputId: "input",
      disposition: "started",
    });
    noteSessionComputerTool(sessionId, token, "tool", "computer_request_guide");
    const wait = getSessionComputerWait(sessionId, token, "input", "tool");
    if (kind === "access") publishSessionActivity({ sessionId, kind });
    else if (kind === "abort") publishSessionActivity({ sessionId, token, kind });
    else revokeSessionComputerInput(sessionId, token, "input");
    expect(wait?.signal.aborted).toBe(true);
    expect(getSessionComputerWait(sessionId, token, "input", "tool")).toBeNull();
    publishSessionActivity({ sessionId, token, kind: "exit" });
  }
});
