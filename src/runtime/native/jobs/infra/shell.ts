/**
 * Process layer. Everything here mirrors what pi's own bash tool does on the same platform —
 * `getShellConfig()` (Git Bash on Windows), `detached` on Unix, `taskkill /F /T` for tree kills —
 * with one deliberate difference: the child is **not** handed to pi's tracked-children set.
 *
 * That difference is the whole feature. Pi kills every tracked child on shutdown
 * (`killTrackedDetachedChildren()`), which is right for a blocking tool call and wrong for a
 * dev server the user was told would keep running.
 */

import { spawn } from "node:child_process";
import { join } from "node:path";
import type { ShellConfig } from "@earendil-works/pi-coding-agent";

/** Grace period for inherited stdio after `exit`, same idea as pi's `waitForChildProcess`. */
const EXIT_STDIO_GRACE_MS = 100;

export interface ShellSpawnRequest {
  command: string;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  shell: ShellConfig;
}

export interface ShellExit {
  exitCode: number | null;
  error?: Error;
}

export interface ShellChild {
  pid: number | undefined;
  /** Resolves exactly once, with the exit code or the spawn error. */
  exited: Promise<ShellExit>;
  onData(listener: (chunk: Buffer) => void): void;
  /** Kill the whole tree. Safe to call twice. */
  kill(): void;
}

/**
 * Kill a process and all of its children. Windows uses the trusted System32 taskkill so
 * cleanup does not depend on PATH; Unix kills the group, which is why `spawn` detaches.
 */
export function killProcessTree(pid: number): void {
  if (process.platform === "win32") {
    try {
      const child = spawn(
        join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"),
        ["/F", "/T", "/PID", String(pid)],
        { stdio: "ignore", detached: true, windowsHide: true },
      );
      // A failed spawn emits "error" asynchronously; consume it so it cannot crash pi.
      child.once("error", () => {});
    } catch {
      // taskkill is best effort: the process may already be gone.
    }
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already dead.
    }
  }
}

/** Send a signal to a process group (Unix). Windows has no equivalent; `killProcessTree` is used there. */
export function signalProcessGroup(pid: number, signal: "SIGTERM" | "SIGKILL"): void {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // Already gone.
    }
  }
}

/** Use Pi’s shell transport without enrolling detached jobs in its quit-time kill list. */
export function spawnShellCommand(request: ShellSpawnRequest): ShellChild {
  const shellConfig: ShellConfig = request.shell;
  const transport = shellConfig.commandTransport ?? "argv";
  const commandFromStdin = transport === "stdin";
  const env = request.env ?? process.env;
  const child = spawn(
    shellConfig.shell,
    transport === "argv" ? [...shellConfig.args, request.command] : shellConfig.args,
    {
      cwd: request.cwd,
      // Unix: own session/group so `process.kill(-pid)` reaches the whole tree.
      // Windows: no detach (taskkill walks the tree instead), matching pi's bash.
      detached: process.platform !== "win32",
      // Pi 1.10's Windows runner reads this key. Pi 1.4 lacks the exported constant.
      env: transport === "env" ? { ...env, PI_BASH_COMMAND: request.command } : env,
      stdio: [commandFromStdin ? "pipe" : "ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  if (commandFromStdin) {
    child.stdin?.on("error", () => {});
    child.stdin?.end(request.command);
  }

  const listeners = new Set<(chunk: Buffer) => void>();
  child.stdout?.on("data", (chunk: Buffer) => {
    for (const listener of listeners) listener(chunk);
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    for (const listener of listeners) listener(chunk);
  });

  let killed = false;
  const kill = () => {
    if (killed || child.exitCode !== null || child.signalCode !== null) return;
    killed = true;
    if (child.pid !== undefined) killProcessTree(child.pid);
  };

  const exited = new Promise<ShellExit>((resolve) => {
    let settled = false;
    let exiting = false;
    let exitCode: number | null = null;
    let stdoutEnded = child.stdout === null;
    let stderrEnded = child.stderr === null;
    let idleTimer: NodeJS.Timeout | undefined;

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      listeners.clear();
      child.removeListener("error", onError);
      child.removeListener("exit", onExit);
      child.removeListener("close", onClose);
      child.stdout?.removeListener("end", onStdoutEnd);
      child.stderr?.removeListener("end", onStderrEnd);
      resolve({ exitCode, error });
    };
    const maybeFinishAfterExit = () => {
      if (exiting && !settled && stdoutEnded && stderrEnded) finish();
    };
    const armIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      // A descendant may hold the pipe open forever (Windows daemonized child); once the
      // shell itself is gone and the pipes have been quiet for the grace period, stop waiting.
      idleTimer = setTimeout(finish, EXIT_STDIO_GRACE_MS);
    };
    function onStdoutEnd() {
      stdoutEnded = true;
      maybeFinishAfterExit();
    }
    function onStderrEnd() {
      stderrEnded = true;
      maybeFinishAfterExit();
    }
    function onExit(code: number | null) {
      exiting = true;
      exitCode = code;
      maybeFinishAfterExit();
      if (!settled) armIdleTimer();
    }
    function onClose(code: number | null) {
      if (code !== null) exitCode = code;
      finish();
    }
    function onError(error: Error) {
      finish(error);
    }
    child.stdout?.on("error", () => {});
    child.stderr?.on("error", () => {});
    child.stdout?.once("end", onStdoutEnd);
    child.stderr?.once("end", onStderrEnd);
    child.once("error", onError);
    child.once("exit", onExit);
    child.once("close", onClose);
  });

  return {
    pid: child.pid,
    exited,
    onData(listener) {
      listeners.add(listener);
    },
    kill,
  };
}

export function isProcessAlive(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means "exists, not ours"; ESRCH means gone.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
