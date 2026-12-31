/**
 * OS process creation identity used for safe orphan handling.
 *
 * A persisted PID is never sufficient authorization: it can be reused after the extension
 * restarts. The probe is deliberately asynchronous. It is used once, off the command's
 * critical path, for a newly detached/long-lived child and again immediately before a
 * restored orphan is stopped.
 */

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { killProcessTree } from "./shell.js";

export interface ProcessIdentitySnapshot {
  /** Stable, non-secret creation token. It intentionally does not contain a command or path. */
  processIdentity: string;
  /** Unix epoch milliseconds reported/derived from the OS creation time. */
  processStartedAt: number;
}

export type ProcessProbe =
  | ({ state: "alive" } & ProcessIdentitySnapshot)
  | { state: "gone" }
  | { state: "unknown" };

export interface ProcessIdentityPort {
  probe(pid: number): Promise<ProcessProbe>;
  killTree(pid: number): void;
}

function validPid(pid: number): boolean {
  return Number.isSafeInteger(pid) && pid > 0;
}

async function linuxProbe(pid: number): Promise<ProcessProbe> {
  try {
    const [stat, procStat, bootId] = await Promise.all([
      readFile(`/proc/${pid}/stat`, "utf8"),
      readFile("/proc/stat", "utf8"),
      readFile("/proc/sys/kernel/random/boot_id", "utf8"),
    ]);
    const close = stat.lastIndexOf(")");
    if (close < 0) return { state: "unknown" };
    // The command name may contain spaces and ')' characters; only the final ')' is structural.
    const fields = stat
      .slice(close + 2)
      .trim()
      .split(/\s+/);
    const startTicks = Number(fields[19]); // field 22, after pid and comm
    const bootSeconds = Number(procStat.match(/^btime\s+(\d+)$/m)?.[1]);
    const boot = bootId.trim();
    if (!Number.isFinite(startTicks) || !Number.isFinite(bootSeconds) || !boot)
      return { state: "unknown" };
    if (fields[0] === "Z") return { state: "gone" };
    // Linux exposes starttime in USER_HZ ticks. 100 is the stable userspace clock on the
    // supported Linux targets; the boot_id + raw tick pair remains the authoritative identity.
    const processStartedAt = Math.round((bootSeconds + startTicks / 100) * 1000);
    return {
      state: "alive",
      processIdentity: `linux:${boot}:${startTicks}`,
      processStartedAt,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { state: "gone" };
    return { state: "unknown" };
  }
}

function windowsPowerShellPath(): string {
  return join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
}

function readWindowsCreationFileTime(pid: number): Promise<number | undefined> {
  // Keep this script fixed and pass only the numeric PID through an environment variable. This
  // avoids interpolating a command or a persisted path into PowerShell/CIM.
  const script = [
    '$p = Get-CimInstance -ClassName Win32_Process -Filter ("ProcessId = " + $env:PIDESK_TARGET_PID)',
    "if ($null -eq $p) { exit 3 }",
    "$d = [Management.ManagementDateTimeConverter]::ToDateTime($p.CreationDate)",
    "[Console]::Out.WriteLine($d.ToFileTimeUtc())",
  ].join("; ");
  return new Promise((resolve) => {
    let output = "";
    let settled = false;
    const child = spawn(
      windowsPowerShellPath(),
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        script,
      ],
      {
        env: { ...process.env, PIDESK_TARGET_PID: String(pid) },
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      },
    );
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      resolve(undefined);
    }, 1_500);
    timer.unref?.();
    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.once("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(undefined);
    });
    child.once("close", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const fileTime = Number(output.trim());
      resolve(Number.isSafeInteger(fileTime) && fileTime > 0 ? fileTime : undefined);
    });
  });
}

async function windowsProbe(pid: number): Promise<ProcessProbe> {
  const fileTime = await readWindowsCreationFileTime(pid);
  if (fileTime === undefined) {
    // A failed CIM call is intentionally unknown, not gone: access restrictions and a slow
    // PowerShell host must never make a PID eligible for an unsafe stop.
    return { state: "unknown" };
  }
  const processStartedAt = fileTime / 10_000 - 11644473600000;
  return {
    state: "alive",
    processIdentity: `win32:filetime:${fileTime}`,
    processStartedAt,
  };
}

/** Probe one PID without blocking the caller's event loop. */
export async function probeProcessIdentity(pid: number): Promise<ProcessProbe> {
  if (!validPid(pid)) return { state: "gone" };
  if (process.platform === "win32") return windowsProbe(pid);
  if (process.platform === "linux") return linuxProbe(pid);
  // Unsupported Unix variants fail closed. A liveness answer without creation identity cannot
  // authorize a restored stop, so it is deliberately reported as unknown.
  try {
    process.kill(pid, 0);
    return { state: "unknown" };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH"
      ? { state: "gone" }
      : { state: "unknown" };
  }
}

/** Capture only the identity portion used by a newly spawned child. */
export async function captureProcessIdentity(
  pid: number | undefined,
): Promise<ProcessIdentitySnapshot | undefined> {
  if (pid === undefined) return undefined;
  const result = await probeProcessIdentity(pid);
  return result.state === "alive" ? result : undefined;
}

export const defaultProcessIdentityPort: ProcessIdentityPort = {
  probe: probeProcessIdentity,
  killTree: killProcessTree,
};

/** Small seam for tests and for the desktop controller's recheck. */
export function sameProcessIdentity(expected: string | undefined, actual: ProcessProbe): boolean {
  return actual.state === "alive" && expected !== undefined && actual.processIdentity === expected;
}

export function isProcessProbeAlive(
  probe: ProcessProbe,
): probe is Extract<ProcessProbe, { state: "alive" }> {
  return probe.state === "alive";
}

export type ProcessIdentityCapture = ProcessIdentityPort;

// Keep the public type name close to the injected dependency used by runBash. The alias avoids
// making the shared value types import an infrastructure module.
export { defaultProcessIdentityPort as processIdentityPort };
