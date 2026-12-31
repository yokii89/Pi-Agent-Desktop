/**
 * Shared value types. No behavior, no imports — everything here is copied into a tool
 * result, a wake message or a persisted snapshot verbatim.
 *
 * Shape discipline comes from docs/design/129 §4: a job has one mode (how it was decided)
 * and one status (what the process is doing). The two are never merged: `mode` explains
 * why bash yielded, `status` says whether the process is still alive.
 */

/** How a command was classified. */
export type JobMode = "finish" | "detach" | "long";

/**
 * `orphaned` is not "gone": it is a job restored from a snapshot whose exit we can no
 * longer observe.
 */
export type JobStatus = "running" | "exited" | "killed" | "orphaned";

/** Who ended the process. Only these three paths may ever kill a job. */
export type KillReason = "timeout" | "user" | "model";

/** Why a `finish` call stopped blocking (and why a `long` call finally did). */
export type DetachReason = "idle" | "budget" | "timeout" | "grace";

/** What the registry hands back when a process settles. */
export interface SettleInfo {
  exitCode: number | null;
  killedBy?: KillReason;
}

/** Plain, serializable view of one job. Every consumer (tool result, notice, snapshot) reads this. */
export interface JobRecord {
  id: string;
  command: string;
  label?: string;
  mode: JobMode;
  status: JobStatus;
  /** Why the mode was chosen — a matched rule, an explicit argument, `default`. */
  reason: string;
  pid?: number;
  startedAt: number;
  lastOutputAt: number;
  exitedAt?: number;
  exitCode?: number;
  killedBy?: KillReason;
  /** Original Bash tool call id in the owning session transcript. */
  sourceToolCallId?: string;
  /** OS creation identity; a restored PID alone never authorizes a stop. */
  processIdentity?: string;
  processStartedAt?: number;
  /** A restored process can be alive without an observable exit or output stream. */
  processState?: "alive" | "gone" | "unknown";
  /** Stable session owner for the bounded saved log. */
  logSessionId?: string;
  /** True once the bounded saved log has been written and is still present. */
  logAvailable?: boolean;
  /** Set once `execute()` returned while the process was still running. */
  detached: boolean;
  /** How many bytes/lines the ring is holding right now (not lifetime totals). */
  outputBytes: number;
  outputLines: number;
}

/** Registry event payloads for job lifecycle and output changes. */
export type JobEvent =
  | { type: "started"; job: JobRecord }
  | { type: "detached"; job: JobRecord }
  | { type: "metadata"; job: JobRecord }
  | { type: "settled"; job: JobRecord };

/** One wake-queue notice before it is turned into a message. */
export interface WakeNotice {
  /** Stable key, used to collapse duplicates inside one coalescing window. */
  key: string;
  text: string;
  /**
   * Re-checked until actual delivery (after coalescing, rate limiting and any busy-agent delay).
   * Return the current text, or undefined when the model has consumed the final result.
   * The queue retains this callback while waiting for a Pi delivery boundary.
   */
  refresh?: () => Pick<WakeNotice, "text"> | undefined;
}
