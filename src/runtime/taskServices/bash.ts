import type {
  BoundaryState,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { formatJobExitNotice } from "../native/jobs/core/format.js";
import { createJobRegistry } from "../native/jobs/core/jobs.js";
import { decideExitWake } from "../native/jobs/core/notify.js";
import { createWakeQueue } from "../native/jobs/core/wake.js";
import { jobLogDir } from "../native/jobs/infra/paths.js";
import { createRingBuffer } from "../native/jobs/infra/ring.js";
import { isProcessAlive } from "../native/jobs/infra/shell.js";
import { createJobLogTee, type JobLogTee } from "../native/jobs/infra/tee.js";
import { DEFAULT_CONFIG } from "../native/jobs/state/config.js";
import { buildSnapshot, loadSnapshot, saveSnapshot } from "../native/jobs/state/persist.js";

/** How many lines of a job's tail a snapshot keeps for orphan display after a restart. */
const SNAPSHOT_TAIL_LINES = 200;
/** Persist writes are debounced: a chatty job must not write a file per line. */
const PERSIST_DEBOUNCE_MS = 500;

export function createBashTaskService() {
  let pi: Pick<ExtensionAPI, "sendMessage"> | undefined;
  const config = DEFAULT_CONFIG;
  const registry = createJobRegistry();
  /** Jobs the model stopped itself: the tool result already says so, no wake needed. */
  const stopNotified = new Set<string>();
  /** Current session id, if any. Used to track the current session's jobs. */
  let sessionId: string | undefined;
  let currentContext: ExtensionContext | undefined;
  /** Debounced snapshot timer.（PERSIST_DEBOUNCE_MS）*/
  let persistTimer: NodeJS.Timeout | undefined;
  /** Per-session job log tee (方案 B): recreated per session, flushed on settle/shutdown. */
  let tee: JobLogTee | undefined;
  let closed = false;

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
    if (closed || persistTimer || !sessionId) return;
    persistTimer = setTimeout(() => {
      persistTimer = undefined;
      snapshotNow();
    }, PERSIST_DEBOUNCE_MS);
    // A pending snapshot must not keep pi alive on its own.
    persistTimer.unref?.();
  };

  // One wake queue for every path that wants the model's attention (seam #2 of doc 132 §10).
  // The queue survives extension reloads and is disposed only with the task scope.
  const createSessionWakeQueue = () =>
    createWakeQueue({
      coalesceMs: config.wakeCoalesceMs,
      maxPerHour: config.maxWakePerHour,
      canSend: () => currentContext?.isIdle() === true,
      send: (text) => {
        pi?.sendMessage(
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
  const wake = createSessionWakeQueue();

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
  function start(ctx: ExtensionContext) {
    currentContext = ctx;
    const nextSessionId = ctx.sessionManager.getSessionId();
    if (sessionId === nextSessionId) return;
    if (sessionId !== undefined) throw new Error("Bash task service belongs to another session");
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
  }

  function close() {
    if (closed) return;
    closed = true;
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
    pi = undefined;
    currentContext = undefined;
    tee?.dispose();
    tee = undefined;
  }
  return {
    registry,
    config,
    stopNotified,
    get tee() {
      return tee;
    },
    attach(api: Pick<ExtensionAPI, "sendMessage">, ctx: ExtensionContext) {
      if (closed) throw new Error("Bash task service closed");
      pi = api;
      start(ctx);
      wake.resume();
      return () => {
        if (pi === api) {
          pi = undefined;
          currentContext = undefined;
        }
      };
    },
    boundary(event: BoundaryState, kind: "turn" | "settle") {
      if (kind === "turn" ? config.wakeOnExit === "steer" : config.wakeOnExit !== "off")
        return deliverAtBoundary(event);
    },
    resume() {
      wake.resume();
    },
    close,
  };
}
export type BashTaskService = ReturnType<typeof createBashTaskService>;
