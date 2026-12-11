import { describe, expect, it } from "vitest";
import {
  findHistoryLiteral,
  formatSessionMessageLink,
  HISTORY_TEXT_OFFSET_LIMIT,
  historySearchSnippet,
  isSessionMessageTarget,
  parseSessionMessageLink,
} from "./historySearch";

describe("saved history links and literal excerpts", () => {
  it("round trips opaque native and legacy identities", () => {
    for (const entryId of ["a9bc08ff", "legacy:123:0123456789abcdef"]) {
      for (const textOffset of [undefined, 0, 20000, HISTORY_TEXT_OFFSET_LIMIT]) {
        const target = {
          sessionId: "header-uuid",
          entryId,
          ...(textOffset === undefined ? {} : { textOffset }),
        };
        expect(parseSessionMessageLink(formatSessionMessageLink(target))).toEqual(target);
      }
    }
    const branchTarget = {
      sessionId: "header",
      entryId: "ancestor",
      branchId: "legacy:abcdef:2",
      textOffset: 123,
    };
    expect(parseSessionMessageLink(formatSessionMessageLink(branchTarget))).toEqual(branchTarget);
  });

  it("rejects paths, arbitrary parameters, duplicates, malformed and oversized links", () => {
    for (const url of [
      "https://message?session=a&entry=b",
      "pidesk-history://message/?session=a&entry=b",
      "pidesk-history://message?session=a&entry=b&path=C:/secret",
      "pidesk-history://message?session=a&entry=b&entry=c",
      "pidesk-history://message?session=a&entry=%2Fsecret",
      "pidesk-history://message?session=a&entry=b#fragment",
      "pidesk-history://other?session=a&entry=b",
      "pidesk-history://message?session=a",
      `pidesk-history://message?session=${"a".repeat(257)}&entry=b`,
      "pidesk-history://message?session=a&entry=%00",
      "pidesk-history://message?session=a&entry=b&branch=../secret",
      "pidesk-history://message?session=a&entry=b&branch=one&branch=two",
      "pidesk-history://message?session=a&entry=b&offset=1&branch=one&path=secret",
      "pidesk-history://message?session=a&entry=b&branch=",
      "not a link",
    ])
      expect(parseSessionMessageLink(url)).toBeNull();
    expect(() => formatSessionMessageLink({ sessionId: "../file", entryId: "x" })).toThrow();
  });

  it("strictly validates optional UTF-16 page offsets and known link parameters", () => {
    for (const offset of [
      "",
      "-1",
      "1.5",
      "1e3",
      "+1",
      "01",
      "NaN",
      "Infinity",
      "9007199254740992",
      String(HISTORY_TEXT_OFFSET_LIMIT + 1),
      "%20",
      "%2Fsecret",
    ]) {
      expect(
        parseSessionMessageLink(`pidesk-history://message?session=a&entry=b&offset=${offset}`),
      ).toBeNull();
    }
    for (const suffix of ["&offset=1&offset=2", "&offset=1&path=secret", "&entry=b&offset=1"]) {
      expect(
        parseSessionMessageLink(`pidesk-history://message?session=a&entry=b${suffix}`),
      ).toBeNull();
    }
    for (const textOffset of [-1, 1.5, NaN, Infinity, HISTORY_TEXT_OFFSET_LIMIT + 1, "2", null]) {
      const target = { sessionId: "header", entryId: "entry", textOffset };
      expect(isSessionMessageTarget(target)).toBe(false);
      expect(() =>
        formatSessionMessageLink(target as Parameters<typeof formatSessionMessageLink>[0]),
      ).toThrow();
    }
    expect(
      parseSessionMessageLink("pidesk-history://message?offset=20000&entry=b&session=a"),
    ).toEqual({ sessionId: "a", entryId: "b", textOffset: 20000 });
  });

  it("matches a trimmed literal whole phrase and retains original snippet coordinates", () => {
    const query = " [Hello].* WORLD ";
    const text = `${"prefix ".repeat(100)}[hello].* world${" suffix".repeat(100)}`;
    const result = historySearchSnippet(text, query);
    expect(result).not.toBeNull();
    expect(result?.snippet.slice(result.matchStart, result.matchStart + result.matchLength)).toBe(
      "[hello].* world",
    );
    expect(result?.snippet.length).toBeLessThan(310);
    expect(findHistoryLiteral("İ actual", "actual")).toEqual({ start: 2, length: 6 });
    expect(findHistoryLiteral("hello\nworld", "hello world")).toBeNull();
    expect(findHistoryLiteral("anything", "  ")).toBeNull();
  });
});
