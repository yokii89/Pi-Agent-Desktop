import { expect, it } from "vitest";
import {
  getSessionComputerWait,
  noteSessionComputerTool,
  publishSessionActivity,
  revokeSessionComputerInput,
} from "./sessionActivity";

it("binds only accepted local input to explicitly registered desktop tools", () => {
  const token = {};
  const sessionId = "desktop-local";
  const get = () => getSessionComputerWait(sessionId, token, "input", "tool");
  publishSessionActivity({
    sessionId,
    token,
    kind: "input",
    origin: { id: "input", source: "local" },
  });
  noteSessionComputerTool(sessionId, token, "tool", "computer_windows");
  expect(get()).toBeNull();
  publishSessionActivity({
    sessionId,
    token,
    kind: "accepted",
    inputId: "input",
    disposition: "started",
  });
  noteSessionComputerTool(sessionId, token, "tool", "computer_unknown");
  expect(get()).toBeNull();
  noteSessionComputerTool(sessionId, token, "tool", "computer_windows");
  const wait = get();
  expect(wait?.signal.aborted).toBe(false);
  expect(wait?.toolName).toBe("computer_windows");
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
    const sessionId = `desktop-${source}`;
    publishSessionActivity({ sessionId, token, kind: "input", origin: { id: "input", source } });
    publishSessionActivity({
      sessionId,
      token,
      kind: "accepted",
      inputId: "input",
      disposition: "started",
    });
    noteSessionComputerTool(sessionId, token, "tool", "computer_windows");
    expect(getSessionComputerWait(sessionId, token, "input", "tool")).toBeNull();
    publishSessionActivity({ sessionId, token, kind: "exit" });
  },
);
it("revokes waiting proof synchronously on access changes, abort and SDK-generated follow-up cancellation", () => {
  for (const kind of ["access", "abort", "followup"] as const) {
    const token = {};
    const sessionId = `desktop-revoke-${kind}`;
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
    noteSessionComputerTool(sessionId, token, "tool", "computer_windows");
    const wait = getSessionComputerWait(sessionId, token, "input", "tool");
    if (kind === "access") publishSessionActivity({ sessionId, kind });
    else if (kind === "abort") publishSessionActivity({ sessionId, token, kind });
    else revokeSessionComputerInput(sessionId, token, "input");
    expect(wait?.signal.aborted).toBe(true);
    expect(getSessionComputerWait(sessionId, token, "input", "tool")).toBeNull();
    publishSessionActivity({ sessionId, token, kind: "exit" });
  }
});
