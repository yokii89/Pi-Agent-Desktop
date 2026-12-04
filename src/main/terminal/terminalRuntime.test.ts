import { describe, expect, it } from "vitest";
import { resolveTerminalWindowsPty } from "./terminalRuntime";

describe("terminal Windows PTY metadata", () => {
  it.each(["darwin", "linux"])("does not enable Windows behavior on %s", (platform) => {
    expect(resolveTerminalWindowsPty(platform, "10.0.26200")).toBeUndefined();
  });

  it.each([
    ["10.0.18308", "winpty", 18308],
    ["10.0.18309", "conpty", 18309],
    ["10.0.21376", "conpty", 21376],
    ["10.0.26200", "conpty", 26200],
  ])("matches node-pty backend selection for %s", (release, backend, buildNumber) => {
    expect(resolveTerminalWindowsPty("win32", release)).toEqual({ backend, buildNumber });
  });

  it("uses node-pty's legacy fallback if the release cannot be parsed", () => {
    expect(resolveTerminalWindowsPty("win32", "unknown")).toEqual({
      backend: "winpty",
      buildNumber: 0,
    });
  });
});
