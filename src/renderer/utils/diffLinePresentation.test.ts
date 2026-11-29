import { describe, expect, it } from "vitest";
import type { GitDiffLine } from "../../shared/ipc";
import { presentDiffLines } from "./diffLinePresentation";

function line(
  kind: GitDiffLine["kind"],
  text: string,
  extra: Partial<GitDiffLine> = {},
): GitDiffLine {
  return {
    kind,
    text,
    oldLine: kind === "add" ? null : 12,
    newLine: kind === "del" ? null : 15,
    ...extra,
  };
}

describe("diff 行辅助标识", () => {
  it("增删使用非颜色标识，上下文留空", () => {
    expect(
      presentDiffLines([line("del", "old"), line("add", "new"), line("context", "same")]),
    ).toEqual([
      { sign: "-", noNewline: false, lineEnding: null },
      { sign: "+", noNewline: false, lineEnding: null },
      { sign: "", noNewline: false, lineEnding: null },
    ]);
  });

  it("纯换行格式变化标出原行 CRLF 和新行 LF", () => {
    const lines = [
      line("del", "same", { lineEnding: "crlf" }),
      line("add", "same", { lineEnding: "lf" }),
    ];
    expect(presentDiffLines(lines).map((item) => item.lineEnding)).toEqual(["crlf", "lf"]);
  });

  it("LF 改 CRLF 的多行块保留两侧各自行尾", () => {
    const lines = [
      line("del", "one", { lineEnding: "lf" }),
      line("del", "two", { lineEnding: "lf" }),
      line("add", "one", { lineEnding: "crlf" }),
      line("add", "two", { lineEnding: "crlf" }),
    ];
    expect(presentDiffLines(lines).map((item) => item.lineEnding)).toEqual([
      "lf",
      "lf",
      "crlf",
      "crlf",
    ]);
  });

  it("普通代码替换、相同行尾和纯新增不堆行尾标签", () => {
    const lines = [
      line("del", "before", { lineEnding: "crlf" }),
      line("add", "after", { lineEnding: "lf" }),
      line("del", "same", { lineEnding: "lf" }),
      line("add", "same", { lineEnding: "lf" }),
      line("add", "brand new", { lineEnding: "crlf" }),
    ];
    expect(presentDiffLines(lines).every((item) => item.lineEnding === null)).toBe(true);
  });

  it("不跨上下文匹配碰巧相同的文本", () => {
    const lines = [
      line("del", "repeated", { lineEnding: "crlf" }),
      line("context", "separator", { lineEnding: "lf" }),
      line("add", "repeated", { lineEnding: "lf" }),
    ];
    expect(presentDiffLines(lines).every((item) => item.lineEnding === null)).toBe(true);
  });

  it("元数据缺省时不推测 LF，也不制造行尾提示", () => {
    expect(
      presentDiffLines([line("del", "same", { lineEnding: "crlf" }), line("add", "same")]).map(
        (item) => item.lineEnding,
      ),
    ).toEqual([null, null]);
    expect(presentDiffLines([])).toEqual([]);
  });

  it("无末尾换行仅标记对应侧，不同时声称该行以 LF/CRLF 结束", () => {
    const lines = [
      line("del", "same", { noNewline: true, lineEnding: "crlf" }),
      line("add", "same", { lineEnding: "lf" }),
      line("context", "last", { noNewline: true }),
    ];
    expect(presentDiffLines(lines)).toEqual([
      { sign: "-", noNewline: true, lineEnding: null },
      { sign: "+", noNewline: false, lineEnding: null },
      { sign: "", noNewline: true, lineEnding: null },
    ]);
  });

  it("空白正文与原始行号不因生成提示被改写", () => {
    const original = Object.freeze([
      Object.freeze(line("del", "\t ", { lineEnding: "crlf", oldLine: 21 })),
      Object.freeze(line("add", "\t ", { lineEnding: "lf", newLine: 24 })),
      Object.freeze(line("add", "", { noNewline: true, newLine: 25 })),
    ]);
    expect(() => presentDiffLines(original)).not.toThrow();
    expect(original.map((item) => item.text)).toEqual(["\t ", "\t ", ""]);
    expect(original.map((item) => [item.oldLine, item.newLine])).toEqual([
      [21, null],
      [null, 24],
      [null, 25],
    ]);
  });
});
