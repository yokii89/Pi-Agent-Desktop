import { describe, expect, it, vi } from "vitest";

vi.mock("../github/authStore", () => ({ readToken: () => null }));

import { parseUnifiedDiff } from "./gitService";

const noNewline = "\\ No newline at end of file";
const patch = (...lines: string[]): string => `${lines.join("\n")}\n`;
const additions = (count: number): string[] => [
  `@@ -0,0 +1,${count} @@`,
  ...Array.from({ length: count }, (_, index) => `+line ${index + 1}`),
];

describe("Review unified diff", () => {
  it("末尾换行标记属于原侧内容行，不丢失位置或推动行号", () => {
    const diff = parseUnifiedDiff(patch("@@ -1 +1 @@", "-same", noNewline, "+same"), "a.txt", null);
    expect(diff.hunks[0].lines).toEqual([
      { kind: "del", text: "same", oldLine: 1, newLine: null, noNewline: true },
      { kind: "add", text: "same", oldLine: null, newLine: 1, lineEnding: "lf" },
    ]);
  });

  it("移除末尾换行时明确标记现侧", () => {
    const diff = parseUnifiedDiff(patch("@@ -1 +1 @@", "-same", "+same", noNewline), "a.txt", null);
    expect(diff.hunks[0].lines).toEqual([
      { kind: "del", text: "same", oldLine: 1, newLine: null, lineEnding: "lf" },
      { kind: "add", text: "same", oldLine: null, newLine: 1, noNewline: true },
    ]);
  });

  it("保留 CRLF/LF 的差别，正文不包含 CR", () => {
    const diff = parseUnifiedDiff(
      patch("@@ -1,2 +1,2 @@", " context\r", "-same\r", "+same"),
      "a.txt",
      null,
    );
    expect(diff.hunks[0].lines).toEqual([
      { kind: "context", text: "context", oldLine: 1, newLine: 1, lineEnding: "crlf" },
      { kind: "del", text: "same", oldLine: 2, newLine: null, lineEnding: "crlf" },
      { kind: "add", text: "same", oldLine: null, newLine: 2, lineEnding: "lf" },
    ]);
  });

  it.each([3999, 4000, 4001])("只在确实超过预算时标记截断（%s 行）", (count) => {
    const diff = parseUnifiedDiff(patch(...additions(count)), "a.txt", null);
    expect(diff.hunks.flatMap((hunk) => hunk.lines)).toHaveLength(Math.min(count, 4000));
    expect(diff.truncated).toBe(count > 4000);
  });

  it("第 4000 行之后的末尾换行标记仍会解析，且不误报截断", () => {
    const diff = parseUnifiedDiff(patch(...additions(4000), noNewline), "a.txt", null);
    expect(diff.truncated).toBe(false);
    expect(diff.hunks[0].lines.at(-1)).toMatchObject({ text: "line 4000", noNewline: true });
    expect(diff.hunks[0].lines.at(-1)?.lineEnding).toBeUndefined();
  });

  it("下一 hunk 的第 4001 行触发截断，不产生空 hunk", () => {
    const diff = parseUnifiedDiff(
      patch(...additions(4000), "@@ -1 +4002 @@", "+extra"),
      "a.txt",
      null,
    );
    expect(diff.truncated).toBe(true);
    expect(diff.hunks).toHaveLength(1);
    expect(diff.hunks[0].lines).toHaveLength(4000);
  });

  it("二进制与冲突继续走标记分支", () => {
    expect(
      parseUnifiedDiff("Binary files a/a.bin and b/a.bin differ\n", "a.bin", null),
    ).toMatchObject({
      binary: true,
      conflicted: false,
      hunks: [],
    });
    expect(
      parseUnifiedDiff("diff --cc a.txt\n@@@ -1,1 -1,1 +1,1 @@@\n++conflict\n", "a.txt", null),
    ).toMatchObject({
      binary: false,
      conflicted: true,
      hunks: [],
    });
  });
});
