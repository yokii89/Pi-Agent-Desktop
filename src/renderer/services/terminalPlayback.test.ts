import { Terminal } from "@xterm/xterm";
import { describe, expect, it, vi } from "vitest";
import { TerminalHistory } from "./terminalHistory";
import { TerminalPlayback } from "./terminalPlayback";

const windowsPty = { backend: "conpty" as const, buildNumber: 26200 };
const initial = Array.from(
  { length: 120 },
  (_, index) => `HISTORY_${String(index + 1).padStart(3, "0")}\r\n`,
).join("");
// ConPTY repaints its old visible rows after growing, leaving the added rows blank.
const redraw = `\x1b[H\x1b[2J${Array.from(
  { length: 11 },
  (_, index) => `HISTORY_${index + 110}\r\n`,
).join("")}`;

function markerCount(term: Terminal): number {
  const markers = new Set<string>();
  for (let row = 0; row < term.buffer.active.length; row++) {
    const line = term.buffer.active.getLine(row)?.translateToString(true) ?? "";
    for (const match of line.matchAll(/HISTORY_\d{3}/g)) markers.add(match[0]);
  }
  return markers.size;
}

function flush(term: Terminal): Promise<void> {
  return new Promise((resolve) => term.write("", resolve));
}

describe("terminal playback", () => {
  it("keeps all 120 history lines across repeated resizes and sidebar remounts", async () => {
    const history = new TerminalHistory();
    history.resize(100, 12);
    const term = new Terminal({ scrollback: 5000, windowsPty });
    const playback = new TerminalPlayback(term, history.snapshot());
    const append = async (data: string): Promise<void> => {
      history.append(data);
      playback.write(data);
      await flush(term);
    };
    try {
      await append(initial);
      expect(markerCount(term)).toBe(120);
      for (let cycle = 0; cycle < 5; cycle++) {
        history.resize(35, 40);
        playback.resize(35, 40);
        await append(redraw);
        expect(markerCount(term)).toBe(120);

        const sidebar = new Terminal({ scrollback: 5000, windowsPty });
        const replay = new TerminalPlayback(sidebar, history.snapshot());
        try {
          await vi.waitFor(() => expect(replay.isReplaying()).toBe(false));
          expect(sidebar.cols).toBe(35);
          expect(sidebar.rows).toBe(40);
          expect(markerCount(sidebar)).toBe(120);
        } finally {
          replay.dispose();
          sidebar.dispose();
        }
        history.resize(100, 12);
        playback.resize(100, 12);
        expect(markerCount(term)).toBe(120);
      }
    } finally {
      playback.dispose();
      term.dispose();
    }
  });

  it("keeps all 120 history lines when switching sizes without intervening output", async () => {
    const history = new TerminalHistory();
    history.resize(35, 40);
    const term = new Terminal({ scrollback: 5000, windowsPty });
    const playback = new TerminalPlayback(term, history.snapshot());
    try {
      history.append(initial);
      playback.write(initial);
      await flush(term);
      expect(markerCount(term)).toBe(120);
      for (let cycle = 0; cycle < 5; cycle++) {
        history.resize(100, 12);
        playback.resize(100, 12);
        history.resize(35, 40);
        playback.resize(35, 40);
        history.append(redraw);
        playback.write(redraw);
        await flush(term);
        expect(markerCount(term)).toBe(120);

        const sidebar = new Terminal({ scrollback: 5000, windowsPty });
        const replay = new TerminalPlayback(sidebar, history.snapshot());
        try {
          await vi.waitFor(() => expect(replay.isReplaying()).toBe(false));
          expect(markerCount(sidebar)).toBe(120);
          expect(sidebar.cols).toBe(term.cols);
          expect(sidebar.rows).toBe(term.rows);
          expect(sidebar.buffer.active.baseY).toBe(term.buffer.active.baseY);
          expect(sidebar.buffer.active.cursorY).toBe(term.buffer.active.cursorY);
        } finally {
          replay.dispose();
          sidebar.dispose();
        }
      }
    } finally {
      playback.dispose();
      term.dispose();
    }
  });

  it("waits for async parsing before resizing or appending live output", () => {
    const callbacks: (() => void)[] = [];
    const calls: unknown[][] = [];
    const terminal = {
      resize: (cols: number, rows: number) => calls.push(["resize", cols, rows]),
      write: (data: string, done: () => void) => {
        calls.push(["data", data]);
        callbacks.push(done);
      },
    };
    const playback = new TerminalPlayback(terminal, {
      initialSize: { cols: 80, rows: 24 },
      events: [
        { type: "data", data: "historical-query" },
        { type: "resize", cols: 100, rows: 12 },
        { type: "data", data: "historical-redraw" },
      ],
    });
    playback.resize(35, 40);
    playback.write("live-output");
    expect(calls).toEqual([
      ["resize", 80, 24],
      ["data", "historical-query"],
    ]);
    expect(playback.isReplaying()).toBe(true);
    callbacks.shift()?.();
    expect(calls.slice(-2)).toEqual([
      ["resize", 100, 12],
      ["data", "historical-redraw"],
    ]);
    expect(playback.isReplaying()).toBe(true);
    callbacks.shift()?.();
    expect(playback.isReplaying()).toBe(false);
    expect(calls.slice(-2)).toEqual([
      ["resize", 35, 40],
      ["data", "live-output"],
    ]);
    playback.dispose();
    callbacks.shift()?.();
  });

  it("suppresses historical query responses while allowing subsequent live queries", async () => {
    const term = new Terminal({ windowsPty });
    const playback = new TerminalPlayback(term, {
      initialSize: { cols: 100, rows: 12 },
      events: [{ type: "data", data: "\x1b[6n" }],
    });
    const responses: string[] = [];
    const listener = term.onData((data) => {
      if (!playback.isReplaying()) responses.push(data);
    });
    try {
      await vi.waitFor(() => expect(playback.isReplaying()).toBe(false));
      expect(responses).toEqual([]);
      playback.write("\x1b[6n");
      await flush(term);
      expect(responses).toEqual(["\x1b[1;1R"]);
    } finally {
      listener.dispose();
      playback.dispose();
      term.dispose();
    }
  });

  it("ignores late callbacks and output after the view is disposed", () => {
    let finishWrite = (): void => {};
    const terminal = {
      resize: vi.fn(),
      write: vi.fn((_data: string, done: () => void) => {
        finishWrite = done;
      }),
    };
    const playback = new TerminalPlayback(terminal, {
      initialSize: { cols: 80, rows: 24 },
      events: [
        { type: "data", data: "history" },
        { type: "resize", cols: 35, rows: 40 },
      ],
    });
    playback.dispose();
    finishWrite();
    playback.write("late output");
    playback.resize(100, 12);
    expect(terminal.resize).toHaveBeenCalledExactlyOnceWith(80, 24);
    expect(terminal.write).toHaveBeenCalledTimes(1);
  });
});
