import type { TerminalWindowsPty } from "../../shared/ipc";

/** Match node-pty's system ConPTY selection; the bundled ConPTY DLL is not enabled. */
export function resolveTerminalWindowsPty(
  platform: string,
  release: string,
): TerminalWindowsPty | undefined {
  if (platform !== "win32") return undefined;
  const buildNumber = Number(/^\d+\.\d+\.(\d+)/.exec(release)?.[1] ?? 0);
  return { backend: buildNumber >= 18309 ? "conpty" : "winpty", buildNumber };
}
