import type { TerminalHistoryEvent, TerminalReplay } from "./terminalHistory";

interface TerminalWriter {
  resize(cols: number, rows: number): void;
  write(data: string, callback: () => void): void;
}

type PlaybackEvent = TerminalHistoryEvent | { type: "replayEnd" };

/** Serialize async xterm writes and resizes, including output arriving during replay. */
export class TerminalPlayback {
  private queue: PlaybackEvent[];
  private position = 0;
  private writing = false;
  private disposed = false;
  private replaying = true;

  constructor(
    private readonly terminal: TerminalWriter,
    replay: TerminalReplay,
  ) {
    this.queue = [
      { type: "resize", ...replay.initialSize },
      ...replay.events,
      { type: "replayEnd" },
    ];
    this.drain();
  }

  /** Historical control queries must never be answered to the live shell. */
  isReplaying(): boolean {
    return this.replaying;
  }

  /** Queue live output after all previously received output and size changes. */
  write(data: string): void {
    if (this.disposed) return;
    this.queue.push({ type: "data", data });
    this.drain();
  }

  /** A resize must wait for preceding xterm writes to finish parsing. */
  resize(cols: number, rows: number): void {
    if (this.disposed) return;
    this.queue.push({ type: "resize", cols, rows });
    this.drain();
  }

  /** Ignore pending write callbacks after the owning view has unmounted. */
  dispose(): void {
    this.disposed = true;
    this.queue = [];
    this.position = 0;
  }

  private drain(): void {
    if (this.disposed || this.writing) return;
    while (this.position < this.queue.length) {
      const event = this.queue[this.position++];
      if (event.type === "resize") {
        this.terminal.resize(event.cols, event.rows);
      } else if (event.type === "replayEnd") {
        this.replaying = false;
      } else {
        let data = event.data;
        while (this.queue[this.position]?.type === "data") {
          const next = this.queue[this.position++];
          if (next.type === "data") data += next.data;
        }
        if (this.position >= 256 || this.position === this.queue.length) {
          this.queue = this.queue.slice(this.position);
          this.position = 0;
        }
        this.writing = true;
        this.terminal.write(data, () => {
          this.writing = false;
          this.drain();
        });
        return;
      }
    }
    this.queue = [];
    this.position = 0;
  }
}
