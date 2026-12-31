import { randomUUID } from "node:crypto";
import type { ExtensionUIContext, ExtensionUIDialogOptions } from "@earendil-works/pi-coding-agent";
import type { AgentAnswer, AgentOutput } from "../shared/agent/protocol";
import type { SessionUiDialogRequest } from "../shared/ipc";

/** 每个进程独享登记表。即使 session_start 正在等待对话框，也必须能处理应答。 */
export class ExtensionUiBridge {
  private readonly pending = new Map<string, (answer?: AgentAnswer) => void>();
  private closed = false;

  constructor(private readonly send: (output: AgentOutput) => void) {}

  /** 非桌面能力（如 TUI 组件）保留 SDK 的非交互默认实现。 */
  context(base: ExtensionUIContext): ExtensionUIContext {
    return {
      ...base,
      select: async (title, options, opts) => {
        if (!options.length) return undefined;
        return (await this.ask({ method: "select", title, options }, opts))?.value;
      },
      confirm: async (title, message, opts) =>
        (await this.ask({ method: "confirm", title, message }, opts))?.confirmed === true,
      input: async (title, placeholder, opts) =>
        (await this.ask({ method: "input", title, placeholder }, opts))?.value,
      editor: async (title, prefill) =>
        (await this.ask({ method: "editor", title, prefill }))?.value,
      notify: (message, notifyType) => {
        this.send({
          kind: "ui",
          request: { id: randomUUID(), method: "notify", message, notifyType },
        });
      },
    };
  }

  answer(answer: AgentAnswer): void {
    this.pending.get(answer.id)?.(answer.cancelled ? undefined : answer);
  }

  close(): void {
    this.closed = true;
    for (const finish of this.pending.values()) finish();
  }

  private ask(
    dialog: SessionUiDialogRequest,
    options?: ExtensionUIDialogOptions,
  ): Promise<AgentAnswer | undefined> {
    const signal = options?.signal;
    if (this.closed || signal?.aborted) return Promise.resolve(undefined);
    const id = randomUUID();
    // 与宿主登记表同一上限，避免宿主已撤窗而 SDK 仍在等待。
    const timeout =
      options?.timeout && options.timeout > 0 && Number.isFinite(options.timeout)
        ? Math.min(options.timeout, 60 * 60_000)
        : undefined;
    return new Promise((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const finish = (answer?: AgentAnswer) => {
        this.pending.delete(id);
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        resolve(answer);
      };
      const dismiss = (reason: "session" | "timeout") => {
        finish();
        this.send({ kind: "dismiss", id, reason });
      };
      const abort = () => dismiss("session");
      this.pending.set(id, finish);
      signal?.addEventListener("abort", abort, { once: true });
      if (timeout !== undefined) timer = setTimeout(() => dismiss("timeout"), timeout);
      this.send({ kind: "ui", request: { id, ...dialog, timeout } });
    });
  }
}
