/**
 * pi-bash-jobs — bash gains a third state: background job.
 *
 * The problem this solves (docs/design/129 in PiDesk): pi's bash has two outcomes, "blocked until
 * exit" and "killed by timeout". A dev server or a 15-hour download is neither. This extension
 * replaces the bash tool so a call can **yield** — the process keeps running, the model gets a
 * job id, and `tool_execution_inspect_output` / `bash_job_stop` become the way to follow or end
 * it. Killing only ever happens on two explicit paths: a caller-supplied `timeout`, or a person
 * / the model asking for it.
 *
 * Wiring rules that must stay true (doc 129 §7.2, §8):
 *  - `onUpdate` keeps streaming `tool_execution_update` events, so PiDesk's tool row renders
 *    output exactly as before — no new IPC, no protocol change;
 *  - wakes go through one queue (`wake.ts`) and carry `customType: "bash-job"`;
 *  - the job registry is the only source of truth; nothing here re-derives job state.
 */

import type {
  BoundaryState,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { formatJobExitNotice, formatJobList } from "./core/format.js";
import { createJobRegistry } from "./core/jobs.js";
import { decideExitWake } from "./core/notify.js";
import { createWakeQueue } from "./core/wake.js";
import { BashDesktopPanel } from "./desktop/panel.js";
import { jobLogDir } from "./infra/paths.js";
import { createRingBuffer } from "./infra/ring.js";
import { isProcessAlive } from "./infra/shell.js";
import { createJobLogTee, type JobLogTee } from "./infra/tee.js";
import { DEFAULT_CONFIG } from "./state/config.js";
import { buildSnapshot, loadSnapshot, saveSnapshot } from "./state/persist.js";
import { createBashJobsTool } from "./tools/bashTool.js";
import { createInspectTool } from "./tools/inspectTool.js";
import { createStopTool } from "./tools/stopTool.js";

/** How many lines of a job's tail a snapshot keeps for orphan display after a restart. */
const SNAPSHOT_TAIL_LINES = 200;
/** Persist writes are debounced: a chatty job must not write a file per line. */
const PERSIST_DEBOUNCE_MS = 500;

export function register(pi: ExtensionAPI, shellPath?: string): void {
  const config = DEFAULT_CONFIG;
  const registry = createJobRegistry();
  const desktopPanel = new BashDesktopPanel(registry);
  /** Jobs the model stopped itself: the tool result already says so, no wake needed. */
  const stopNotified = new Set<string>();
  /** Current session id, if any. Used to track the current session's jobs. */
  let sessionId: string | undefined;
  let currentContext: ExtensionContext | undefined;
  /** Debounced snapshot timer.（PERSIST_DEBOUNCE_MS）*/
  let persistTimer: NodeJS.Timeout | undefined;
  /** Per-session job log tee (方案 B): recreated per session, flushed on settle/shutdown. */
  let tee: JobLogTee | undefined;

  const snapshotNow = () => {
    if (!sessionId) return;
    // Settled jobs age out here rather than on a timer of their own: the snapshot is the only
    // place TTL matters, and a background sweep would keep the process awake for nothing.
    registry.prune(config.orphanTtlHours * 60 * 60 * 1000);
    const jobs = registry.list().map((job) => ({
      record: job.snapshot(),
      tail: job.ring.tail(SNAPSHOT_TAIL_LINES),
    }));
    saveSnapshot(buildSnapshot(sessionId, jobs, Date.now()));
  };
  const schedulePersist = () => {
    if (persistTimer || !sessionId) return;
    persistTimer = setTimeout(() => {
      persistTimer = undefined;
      snapshotNow();
    }, PERSIST_DEBOUNCE_MS);
    // A pending snapshot must not keep pi alive on its own.
    persistTimer.unref?.();
  };

  // One wake queue for every path that wants the model's attention (seam #2 of doc 132 §10).
  // It is recreated per session because `dispose()` is final — a queue that outlived a session
  // shutdown would silently swallow every later wake.
  const createSessionWakeQueue = () =>
    createWakeQueue({
      coalesceMs: config.wakeCoalesceMs,
      maxPerHour: config.maxWakePerHour,
      canSend: () => currentContext?.isIdle() === true,
      send: (text) => {
        pi.sendMessage(
          {
            customType: "bash-job",
            content: [{ type: "text", text }],
            display: true,
            details: { kind: "bash-job" },
          },
          { triggerTurn: true, deliverAs: config.wakeOnExit === "steer" ? "steer" : "followUp" },
        );
      },
    });
  let wake = createSessionWakeQueue();

  // Pi's sendMessage queues a frozen follow-up/steer while busy; it has no per-message
  // withdrawal API. Keep notices here until the matching actionable boundary, then commit
  // them directly to the transcript so there is no second queue after the final read check.
  const deliverAtBoundary = (event: BoundaryState) => {
    // The custom message itself creates runnable context; canContinue may be false before
    // it is appended (the usual case after an assistant's final answer).
    if (event.outcome !== "completed") return;
    const batch = wake.takeReady();
    if (!batch) return;
    return {
      entries: [
        ...event.entries,
        {
          type: "custom_message" as const,
          customType: "bash-job",
          content: [{ type: "text" as const, text: batch.text }],
          display: true,
          details: { kind: "bash-job" },
        },
      ],
      continue: true,
    };
  };
  pi.on("turn_end", (event) => {
    if (config.wakeOnExit === "steer") return deliverAtBoundary(event);
  });
  pi.on("agent_before_settle", (event) => {
    if (config.wakeOnExit !== "off") return deliverAtBoundary(event);
  });
  pi.on("agent_settled", () => {
    // A timer may have expired while busy, or during the last boundary's dispatch.
    // Retry on a timer after all settled handlers, preserving the coalescing deadline.
    wake.resume();
  });

  registry.onEvent((event) => {
    if (event.type === "detached") {
      // The background transition changes what recovery should expose; persist it before execute returns.
      snapshotNow();
      return;
    }
    if (event.type !== "settled") {
      if (event.type === "started") schedulePersist();
      return;
    }
    schedulePersist();
    // A settled job's log must be complete on disk even if the flush debounce is pending:
    // the desktop host stops tailing (and shows the log) as soon as it sees the exit.
    tee?.flushAll();
    // Only a job that outlived its turn needs a wake: a blocking call already returned its
    // result, and telling the model "your command finished" twice is pure noise.
    if (!event.job.detached) return;
    if (config.wakeOnExit === "off") return;
    if (stopNotified.delete(event.job.id)) return;
    const jobId = event.job.id;
    /**
     * News or echo? The inspect tool and this wake share one read state (`job.consumed`), so a job
     * the model already saw finish — and that wrote nothing since — stays silent instead of costing
     * a turn to answer "noted". (`core/notify.ts` has the rule and its limits.)
     *
     * This is a function, not a value, because the answer changes while the notice sits in the
     * coalescing window: the queue calls it again at delivery time.
     */
    const noticeText = (): string | undefined => {
      const current = registry.get(jobId);
      if (!current) return undefined;
      const finalCursor = current.ring.cursor();
      const decision = decideExitWake({
        finalCursor,
        finalPending: current.ring.pending(),
        consumed: current.consumed,
      });
      if (!decision.deliver) return undefined;
      // Only what the model has not been shown: the notice used to replay a tail it had already read.
      const unread = current.ring.since(current.consumed?.cursor);
      const tail = unread.lines.slice(-20).join("\n");
      return formatJobExitNotice({
        job: current.snapshot(),
        tail,
        cursor: finalCursor,
        alreadyRead: current.consumed !== undefined,
      });
    };
    const text = noticeText();
    if (text === undefined) return;
    wake.enqueue({
      key: `job:${jobId}`,
      text,
      // Re-decided after the coalescing window: an inspect that returned the terminal state in the
      // meantime turns this notice into an echo, and an echo costs a full turn.
      refresh: () => {
        const latest = noticeText();
        return latest === undefined ? undefined : { text: latest };
      },
    });
  });

  /** 新会话开始的事件处理函数，是扩展中状态切换最复杂的部分。它要做的事很多：因为一个会话结束后，后台作业的进程可能还活着，而新的会话可能要用到它们。*/
  pi.on("session_start", (_event, ctx) => {
    currentContext = ctx;
    wake.dispose(); // Drop the old wake queue.
    wake = createSessionWakeQueue(); // Create a new one.
    // The old tee belongs to the old session's directory; flush and drop it before the id flips.
    tee?.dispose();
    tee = undefined;
    const nextSessionId = ctx.sessionManager.getSessionId();
    if (sessionId !== undefined && sessionId !== nextSessionId) {
      // Write the previous session's snapshot, but do **not** clear the jobs: their processes
      // are still ours, and killing them on `/new` would close a dev server the user was told
      // would stay up. They stay inspectable in the new session instead of becoming invisible
      // background processes nobody owns.
      snapshotNow(); // Write the previous session's snapshot.
    }
    sessionId = nextSessionId;
    tee = config.output.tee
      ? createJobLogTee({ dir: jobLogDir(sessionId), maxBytes: config.output.teeMaxBytes })
      : undefined;
    /**尝试恢复孤儿作业 */
    // 如果注册表里还有作业就说明扩展还存活，作业都还在内存，无需从磁盘读。只有注册表为空时才才需要从磁盘读。
    if (registry.list().length > 0) return;
    const restored = loadSnapshot(sessionId, { orphanTtlHours: config.orphanTtlHours });
    if (restored.length === 0) return;
    const entries = restored.map((entry) => {
      const ring = createRingBuffer(config.output);
      if (entry.tail) ring.append(entry.tail);
      return { record: entry.record, ring };
    });
    registry.restore(entries);
    // Orphans are read-only by contract: we cannot observe their exit any more, so say so
    // instead of pretending the job is still ours (doc 129 §7.4 / doc 104 F2). A pid that is
    // still alive is worth naming separately — "the dev server from last time is still up".
    const orphans = entries.filter((entry) => entry.record.status === "running");
    if (currentContext && orphans.length > 0) {
      const alive = orphans.filter((entry) => isProcessAlive(entry.record.pid)).length;
      const aliveNote =
        alive > 0
          ? ` ${alive} of them still have a live process; exit and output are no longer observable.`
          : "";
      currentContext.ui.notify(
        `${orphans.length} bash job(s) restored from a previous run as orphaned.${aliveNote}`,
        "info",
      );
    }
  });

  // Keep this independent and after restore: its early returns must never skip panel startup.
  pi.on("session_start", (_event, ctx) => desktopPanel.start(ctx));

  pi.on("session_shutdown", () => {
    desktopPanel.stop();
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = undefined;
    // Kill *before* snapshotting: `registry.kill` marks `killedBy` synchronously, and
    // `buildSnapshot` turns a kill-pending record into `killed`. Snapshotting first would file
    // these jobs as "running", and the next session would present a dead process as an orphan.
    if (!config.keepOnSessionEnd) {
      for (const job of registry.list()) {
        if (job.status === "running") registry.kill(job.id, "user");
      }
    }
    snapshotNow();
    wake.dispose();
    currentContext = undefined;
    tee?.dispose();
    tee = undefined;
  });

  if (config.replaceBuiltinBash) {
    pi.registerTool(createBashJobsTool({ config, registry, shellPath, tee: () => tee }));
  }
  pi.registerTool(createInspectTool({ registry, config }));
  pi.registerTool(
    createStopTool({
      registry,
      onModelStopped: (jobId) => stopNotified.add(jobId),
    }),
  );

  pi.registerCommand("bash-jobs", {
    description: "List bash jobs in this session (running / exited / orphaned)",
    handler: async (_args, ctx) => {
      const jobs = registry.list().map((job) => job.snapshot());
      ctx.ui.notify(formatJobList(jobs, Date.now()), "info");
    },
  });
}
