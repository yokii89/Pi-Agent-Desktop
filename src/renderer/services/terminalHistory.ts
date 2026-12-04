import { INITIAL_TERMINAL_SIZE } from "../../shared/ipc";
import type { TerminalDimensions } from "./terminalViewports";

export type TerminalHistoryEvent =
  | { type: "data"; data: string }
  | ({ type: "resize" } & TerminalDimensions);

export interface TerminalReplay {
  initialSize: TerminalDimensions;
  events: TerminalHistoryEvent[];
}

/** Keep resize boundaries with output so a remounted view reproduces the original screen. */
export class TerminalHistory {
  private initialSize: TerminalDimensions = { ...INITIAL_TERMINAL_SIZE };
  private currentSize: TerminalDimensions = { ...INITIAL_TERMINAL_SIZE };
  private events: TerminalHistoryEvent[] = [];
  private characters = 0;

  constructor(private readonly maxCharacters = 512 * 1024) {}

  /** Append output without dropping the sizes at which retained output was received. */
  append(data: string): void {
    if (!data) return;
    const last = this.events.at(-1);
    if (last?.type === "data") last.data += data;
    else this.events.push({ type: "data", data });
    this.characters += data.length;
    this.trim();
  }

  /** Keep intermediate sizes: a shrink followed by a grow changes the scrollback. */
  resize(cols: number, rows: number): void {
    if (this.currentSize.cols === cols && this.currentSize.rows === rows) return;
    this.currentSize = { cols, rows };
    if (this.events.length === 0) this.initialSize = { cols, rows };
    else this.events.push({ type: "resize", cols, rows });
  }

  /** Return an independent snapshot; later output must not mutate an in-flight replay. */
  snapshot(): TerminalReplay {
    return {
      initialSize: { ...this.initialSize },
      events: this.events.map((event) => ({ ...event })),
    };
  }

  private trim(): void {
    while (this.characters > this.maxCharacters) {
      const first = this.events[0];
      if (!first) break;
      if (first.type === "resize") {
        this.initialSize = { cols: first.cols, rows: first.rows };
        this.events.shift();
      } else {
        const remove = Math.min(first.data.length, this.characters - this.maxCharacters);
        this.characters -= remove;
        if (remove === first.data.length) this.events.shift();
        else first.data = first.data.slice(remove);
      }
    }
    while (this.events[0]?.type === "resize") {
      const first = this.events.shift();
      if (first?.type === "resize") {
        this.initialSize = { cols: first.cols, rows: first.rows };
      }
    }
  }
}
