import { describe, expect, it } from "vitest";
import { TerminalHistory } from "./terminalHistory";

describe("terminal history", () => {
  it("retains the original grid and resize boundaries between output chunks", () => {
    const history = new TerminalHistory();
    history.append("startup");
    history.resize(100, 12);
    history.append("bottom");
    history.resize(35, 40);
    history.append("sidebar");
    expect(history.snapshot()).toEqual({
      initialSize: { cols: 80, rows: 24 },
      events: [
        { type: "data", data: "startup" },
        { type: "resize", cols: 100, rows: 12 },
        { type: "data", data: "bottom" },
        { type: "resize", cols: 35, rows: 40 },
        { type: "data", data: "sidebar" },
      ],
    });
  });

  it("does not mutate an earlier snapshot when output or measurements arrive", () => {
    const history = new TerminalHistory();
    history.append("one");
    const output = history.snapshot();
    history.append("two");
    history.resize(100, 12);
    const resized = history.snapshot();
    history.resize(35, 40);
    expect(output.events).toEqual([{ type: "data", data: "one" }]);
    expect(resized.events.at(-1)).toEqual({ type: "resize", cols: 100, rows: 12 });
  });

  it("preserves the character budget and the grid at the retained history boundary", () => {
    const history = new TerminalHistory(8);
    history.append("aaaaa");
    history.resize(100, 12);
    history.append("bbbbb");
    expect(history.snapshot()).toEqual({
      initialSize: { cols: 80, rows: 24 },
      events: [
        { type: "data", data: "aaa" },
        { type: "resize", cols: 100, rows: 12 },
        { type: "data", data: "bbbbb" },
      ],
    });
    history.append("cccc");
    expect(history.snapshot()).toEqual({
      initialSize: { cols: 100, rows: 12 },
      events: [{ type: "data", data: "bbbbcccc" }],
    });
  });

  it("compacts size changes only before the first output", () => {
    const history = new TerminalHistory();
    for (let rows = 2; rows <= 40; rows++) history.resize(100, rows);
    expect(history.snapshot()).toEqual({
      initialSize: { cols: 100, rows: 40 },
      events: [],
    });
  });

  it("retains shrink and grow boundaries even when no output arrives between them", () => {
    const history = new TerminalHistory();
    history.resize(35, 40);
    history.append("output");
    history.resize(100, 12);
    history.resize(35, 40);
    expect(history.snapshot()).toEqual({
      initialSize: { cols: 35, rows: 40 },
      events: [
        { type: "data", data: "output" },
        { type: "resize", cols: 100, rows: 12 },
        { type: "resize", cols: 35, rows: 40 },
      ],
    });
  });

  it("ignores unchanged sizes even after new output", () => {
    const history = new TerminalHistory();
    history.resize(35, 40);
    history.append("one");
    for (let repeat = 0; repeat < 40; repeat++) history.resize(35, 40);
    history.append("two");
    history.resize(100, 12);
    history.resize(100, 12);
    history.append("three");
    history.resize(100, 12);
    expect(history.snapshot()).toEqual({
      initialSize: { cols: 35, rows: 40 },
      events: [
        { type: "data", data: "onetwo" },
        { type: "resize", cols: 100, rows: 12 },
        { type: "data", data: "three" },
      ],
    });
  });
});
