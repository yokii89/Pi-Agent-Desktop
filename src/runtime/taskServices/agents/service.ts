import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import type { PiSdk } from "../../runtimeSettings";
import { runChild } from "./child";
import { AgentRegistry, type AgentRun, type Task } from "./registry";

interface TaskObserver {
  changed(): void;
  completed(run: AgentRun): void;
}

/** A session owns the registry and child runs; extension instances borrow a binding. */
export class AgentTaskService {
  private observer?: TaskObserver;
  private closed = false;
  private readonly pending = new Map<string, AgentRun>();
  readonly registry = new AgentRegistry(
    () => {
      try {
        this.observer?.changed();
      } catch {
        /* A failed View binding cannot change a running task. */
      }
    },
    (run) => {
      const oldest = this.pending.keys().next().value;
      if (this.pending.size >= 24 && oldest !== undefined) this.pending.delete(oldest);
      this.pending.set(run.id, run);
      this.deliver();
    },
  );
  constructor(private readonly sdk: PiSdk) {}

  get activeCount(): number {
    return [...this.registry.runs.values()].filter((run) => run.state === "running").length;
  }

  attach(observer: TaskObserver) {
    if (this.closed) throw new Error("Agent task service closed");
    this.observer = observer;
    this.deliver();
    try {
      observer.changed();
    } catch {
      /* The next update can refresh the binding. */
    }
    return () => {
      if (this.observer === observer) this.observer = undefined;
    };
  }

  private deliver() {
    const observer = this.observer;
    if (!observer) return;
    for (const [id, run] of this.pending) {
      try {
        observer.completed(run);
      } catch {
        return;
      }
      this.pending.delete(id);
    }
  }

  start(task: Task, ctx: ExtensionToolContext, active: string[], signal?: AbortSignal) {
    return this.registry.start(task, (run) => runChild(this.sdk, ctx, run, active), signal);
  }

  async close() {
    this.closed = true;
    this.observer = undefined;
    this.pending.clear();
    await this.registry.close();
  }
}
