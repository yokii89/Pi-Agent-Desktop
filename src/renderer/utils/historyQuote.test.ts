import { describe, expect, it } from "vitest";
import { parseSessionMessageLink } from "../../shared/historySearch";
import { ComposerDraftStore } from "../stores/composerDrafts";
import { historyQuoteText, splitHistorySourceLinks } from "./historyQuote";
import { markdownUrlTransform } from "./markdownImageSource";
import { formatQuoteBlock } from "./quoteFormat";
import { parseUserMessageSegments } from "./userMessageSegments";

const source = { sessionId: "session-1", entryId: "entry-17", textOffset: 19200 };

describe("historical message quotes", () => {
  it("keeps its saved source link and selected text through composer quote formatting and disk text", () => {
    const quote = historyQuoteText(
      "Source: why electron-vite\r\nwas avoided",
      source,
      "original\nselected text",
    );
    const sent = `existing draft${formatQuoteBlock("existing draft", quote)}`;
    const segments = parseUserMessageSegments(sent);
    const quoted = segments.find((part) => part.kind === "quote");
    expect(quoted?.content).toContain("original\nselected text");
    const links = splitHistorySourceLinks(quoted?.content ?? "");
    expect(links.filter((part) => part.source)).toHaveLength(1);
    const link = links.find((part) => part.source)?.text ?? "";
    expect(parseSessionMessageLink(link)).toEqual(source);
    expect(markdownUrlTransform(link, "href")).toBe(link);
    expect(markdownUrlTransform(link, "src")).toBe("");
    expect(quoted?.content).toContain("Source: why electron-vite was avoided");
  });

  it("enqueues into a bound destination handle without replacing content or attachments after migration", () => {
    const store = new ComposerDraftStore();
    const file = { path: "C:/repo/note.md", displayPath: "note.md" };
    store.update("session:old", (draft) => ({
      ...draft,
      content: [
        { kind: "text", text: "unfinished draft" },
        { kind: "file", path: file.path },
      ],
      fileMentions: [file],
    }));
    const handle = store.bind("session:old");
    const original = handle.getSnapshot();
    store.move("session:old", "session:new");
    const quote = historyQuoteText("Source", source, "quoted conclusion");
    handle.enqueue({ kind: "quote", text: quote });
    expect(store.bind("session:new")).toBe(handle);
    expect(handle.getSnapshot().content).toEqual(original.content);
    expect(handle.getSnapshot().fileMentions).toBe(original.fileMentions);
    expect(handle.getSnapshot().edits).toEqual([{ kind: "quote", text: quote }]);
  });

  it("preserves malformed source URLs as readable text", () => {
    for (const text of [
      "pidesk-history://message?session=../file&entry=a",
      "pidesk-history://message?session=header&entry=entry&unexpected=value",
      "pidesk-history://message?session=header",
    ]) {
      const parts = splitHistorySourceLinks(text);
      expect(parts.some((part) => part.source)).toBe(false);
      expect(parts.map((part) => part.text).join("")).toBe(text);
    }
  });

  it("recognizes source links beside Chinese punctuation and with a case-insensitive scheme", () => {
    const link = historyQuoteText("Source", source, "body").split("\n")[1];
    const uppercase = link.replace("pidesk-history:", "PIDESK-HISTORY:");
    const text = `（${link}），${uppercase}。`;
    const parts = splitHistorySourceLinks(text);
    expect(
      parts.filter((part) => part.source).map((part) => parseSessionMessageLink(part.text)),
    ).toEqual([source, source]);
    expect(parts.map((part) => part.text).join("")).toBe(text);
  });

  it("keeps trailing sentence punctuation outside source links", () => {
    for (const target of [source, { sessionId: "session.1", entryId: "entry.17" }]) {
      const link = historyQuoteText("Source", target, "body").split("\n")[1];
      for (const ending of [".", ",", "!", "?", ";", ":", "」", "』", "”", "'", ")", "]."]) {
        const text = `Source: ${link}${ending}`;
        const parts = splitHistorySourceLinks(text);
        expect(parts.filter((part) => part.source).map((part) => part.text)).toEqual([link]);
        expect(parts.map((part) => part.text).join("")).toBe(text);
        expect(parseSessionMessageLink(parts.find((part) => part.source)?.text ?? "")).toEqual(
          target,
        );
      }
    }
  });

  it("leaves regular links and invalid source schemes on their ordinary paths", () => {
    const text = "explanation https://example.com\n";
    expect(splitHistorySourceLinks(text)).toEqual([{ text, source: false }]);
    expect(markdownUrlTransform("pidesk-history://message?session=../file&entry=a", "href")).toBe(
      "",
    );
    expect(splitHistorySourceLinks("")).toEqual([]);
  });
});
