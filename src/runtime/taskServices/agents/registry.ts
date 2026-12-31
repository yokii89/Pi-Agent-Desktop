import { randomUUID } from "node:crypto";
import { t } from "../../../shared/i18n";
import type { ViewAgentEvent } from "../../native/desktop";

export const DEFAULT_TURNS = 100;
export const MAX_TURNS = DEFAULT_TURNS;
const MAX_ACTIVE = 4;
const MAX_RECORDS = 24;
const MAX_EVENTS = 32;
const MAX_EVENT_CHARS = 2048;
const MAX_RESULT_CHARS = 16000;

export type AgentType = "general-purpose" | "Explore" | "Plan";
export interface Task {
  prompt: string;
  description: string;
  subagent_type?: AgentType;
  name?: string;
  run_in_background?: boolean;
  max_turns?: number;
}

function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

/** 只保留受限的展示记录；不把 SDK 会话、模型或工具参数写入父会话。 */
export class AgentRun {
  readonly id = randomUUID();
  readonly events: ViewAgentEvent[] = [];
  readonly controller = new AbortController();
  state: "running" | "completed" | "error" | "stopped" = "running";
  result = "";
  turns = 0;
  done: Promise<void> = Promise.resolve();
  steer?: (text: string) => Promise<void>;
  private sequence = 0;
  constructor(
    readonly task: Task,
    private readonly changed: () => void,
  ) {}

  log(kind: ViewAgentEvent["kind"], content: string, toolName?: string) {
    if (this.events.length >= MAX_EVENTS) this.events.shift();
    this.events.push({
      id: `${this.id}:${++this.sequence}`,
      kind,
      content: clip(content, MAX_EVENT_CHARS),
      toolName,
      timestamp: Date.now(),
    });
    this.changed();
  }

  stop() {
    if (this.state === "running") this.controller.abort();
  }

  captureResult(text: string) {
    if (text.trim()) this.result = clip(text.trim(), MAX_RESULT_CHARS);
  }

  settle(state: "error" | "completed", text: string) {
    this.steer = undefined;
    this.state = this.controller.signal.aborted ? "stopped" : state;
    const summary = this.state === "stopped" ? t("nativeAgents.stopped") : text;
    this.result = clip(
      this.state !== "completed" && this.result ? `${summary}\n\n${this.result}` : summary,
      MAX_RESULT_CHARS,
    );
    this.log(
      this.state === "completed" ? "assistant" : this.state === "error" ? "error" : "notice",
      this.result,
    );
  }
}

/** 运行中的记录不可淘汰，关闭后不再向父会话投递结果。 */
export class AgentRegistry {
  readonly runs = new Map<string, AgentRun>();
  private closed = false;
  constructor(
    private readonly changed: () => void,
    private readonly notify: (run: AgentRun) => void,
  ) {}

  find(id: string) {
    const run = this.runs.get(id) ?? [...this.runs.values()].find((item) => item.task.name === id);
    if (!run || this.closed) throw new Error(t("nativeAgents.missing"));
    return run;
  }

  start(task: Task, execute: (run: AgentRun) => Promise<string>, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.closed) throw new Error(t("nativeAgents.missing"));
    const maxTurns = task.max_turns ?? DEFAULT_TURNS;
    if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > MAX_TURNS)
      throw new Error(t("nativeAgents.invalidTurns", { limit: MAX_TURNS }));
    task = { ...task, subagent_type: task.subagent_type ?? "general-purpose", max_turns: maxTurns };
    const items = [...this.runs.values()];
    if (items.filter((item) => item.state === "running").length >= MAX_ACTIVE)
      throw new Error(t("nativeAgents.busy", { limit: MAX_ACTIVE }));
    if (task.name && items.some((item) => item.task.name === task.name || item.id === task.name))
      throw new Error(t("nativeAgents.duplicate"));
    if (items.length >= MAX_RECORDS) {
      const oldest = items.find((item) => item.state !== "running");
      if (oldest) this.runs.delete(oldest.id);
    }
    const run = new AgentRun(task, this.changed);
    this.runs.set(run.id, run);
    const stop = () => run.stop();
    // 后台工具返回后不再依赖这次 tool call 的 signal，由工作台和会话生命周期负责取消。
    if (!task.run_in_background) signal?.addEventListener("abort", stop, { once: true });
    run.log("user", task.prompt);
    run.done = (async () => {
      try {
        run.settle("completed", await execute(run));
      } catch (error) {
        run.settle("error", error instanceof Error ? error.message : t("nativeAgents.error"));
      } finally {
        signal?.removeEventListener("abort", stop);
      }
      if (!this.closed && task.run_in_background) this.notify(run);
    })();
    return run;
  }

  async close() {
    this.closed = true;
    const items = [...this.runs.values()];
    for (const item of items) item.stop();
    await Promise.allSettled(items.map((item) => item.done));
    this.runs.clear();
  }
}
