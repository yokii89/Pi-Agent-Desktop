import { describe, expect, it } from "vitest";
import type { PiAgentEvent, PiChatMessage } from "../../shared/ipc";
import {
  normalizeTurnFileChangesHistory,
  type TurnFileChanges,
} from "../../shared/turnFileChanges";
import { resolveDisplayFiles } from "../utils/editsFilePaths";
import { applyEntries, createBucketsState, ensureBucket } from "./sessionBuckets";
import {
  type EditsSummaryEntry,
  latestTurnEditsSummaryId,
  type SessionEntry,
  sessionEntriesReducer,
} from "./sessionTranscript";

const CWD = "D:/repo";
const args = (path: string) => ({ path, edits: [{ oldText: "old\n", newText: "new\n" }] });
const patch = {
  content: [{ type: "text", text: "edited" }],
  details: { patch: "@@ -1 +1 @@\n-old\n+new" },
};
function replay(entries: SessionEntry[], events: PiAgentEvent[]) {
  return sessionEntriesReducer(entries, { type: "events", events });
}
function begin(text = "change files") {
  return replay(sessionEntriesReducer([], { type: "userMessage", text }), [
    { type: "agent_start" },
  ]);
}
function tool(
  id: string,
  path: string,
  parentToolCallId?: string,
  isError = false,
): PiAgentEvent[] {
  return [
    {
      type: "tool_execution_start",
      toolCallId: id,
      toolName: "edit",
      args: args(path),
      ...(parentToolCallId ? { parentToolCallId } : {}),
    },
    {
      type: "tool_execution_end",
      toolCallId: id,
      toolName: "edit",
      result: patch,
      isError,
      ...(parentToolCallId ? { parentToolCallId } : {}),
    },
  ];
}
function cards(entries: SessionEntry[]): EditsSummaryEntry[] {
  return entries.filter((entry): entry is EditsSummaryEntry => entry.kind === "editsSummary");
}
function summary(anchor: string, paths = ["a.ts"]): TurnFileChanges {
  return {
    anchor,
    cwd: CWD,
    repoRoot: CWD,
    status: "ready",
    files: paths.map((path) => ({ path, status: "modified", additions: 1, deletions: 1 })),
  };
}
function files(entry: EditsSummaryEntry) {
  return resolveDisplayFiles(entry, CWD, CWD);
}
function shellMessages(id = "shell"): PiChatMessage[] {
  return [
    { role: "user", content: [{ type: "text", text: "delete files" }] },
    {
      role: "assistant",
      stopReason: "toolUse",
      content: [{ type: "toolCall", id, name: "bash", arguments: { command: "rm removed.ts" } }],
    },
    { role: "toolResult", toolCallId: id, toolName: "bash", content: [], isError: false },
    { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "done" }] },
  ];
}

describe("turn file changes", () => {
  it("covers two direct edits, four codemode edits and four shell deletions in one ten-file card", () => {
    let entries = replay(begin(), [
      ...tool("d1", "direct-1.ts"),
      ...tool("d2", "direct-2.ts"),
      {
        type: "tool_execution_start",
        toolCallId: "code",
        toolName: "codemode",
        args: { code: "batch edits" },
      },
    ]);
    for (let index = 0; index < 4; index += 1)
      entries = replay(entries, tool(`code/${index}`, `nested-${index}.ts`, "code"));
    entries = replay(entries, [
      {
        type: "tool_execution_end",
        toolCallId: "code",
        toolName: "codemode",
        result: { content: [] },
      },
      {
        type: "tool_execution_start",
        toolCallId: "shell",
        toolName: "bash",
        args: { command: "rm removed-*.ts" },
      },
      {
        type: "tool_execution_end",
        toolCallId: "shell",
        toolName: "bash",
        result: { content: [] },
      },
      { type: "agent_settled" },
    ]);
    expect(cards(entries)[0].files).toHaveLength(6);
    const git = summary("d1", [
      "direct-1.ts",
      "direct-2.ts",
      ...Array.from({ length: 4 }, (_, i) => `nested-${i}.ts`),
    ]);
    git.files.push(
      ...Array.from({ length: 4 }, (_, i) => ({
        path: `removed-${i}.ts`,
        status: "deleted" as const,
        additions: 0,
        deletions: 5,
      })),
    );
    entries = sessionEntriesReducer(entries, { type: "fileChanges", summary: git });
    expect(cards(entries)).toHaveLength(1);
    expect(files(cards(entries)[0])).toHaveLength(10);
    expect(files(cards(entries)[0]).filter((file) => file.status === "deleted")).toHaveLength(4);
    expect(files(cards(entries)[0]).reduce((sum, file) => sum + file.deletions, 0)).toBe(26);
  });

  it("nested successes survive a failing parent; failed edits never count and duplicate receipts do not double-count", () => {
    let entries = replay(begin(), [
      { type: "tool_execution_start", toolCallId: "code", toolName: "codemode" },
      ...tool("code/1", "./src/a.ts", "code"),
      ...tool("code/2", "failed.ts", "code", true),
      { type: "tool_execution_end", toolCallId: "code", toolName: "codemode", isError: true },
    ]);
    const receipt: PiAgentEvent = {
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "code",
        toolName: "codemode",
        content: [],
        nestedCalls: {
          calls: [
            { id: "code/1", name: "edit", status: "ok", arguments: args("./src/a.ts") },
            { id: "code/2", name: "edit", status: "error", arguments: args("failed.ts") },
          ],
        },
      },
    };
    entries = replay(entries, [receipt, receipt, { type: "agent_settled" }]);
    expect(cards(entries)[0].files).toEqual([{ path: "./src/a.ts", additions: 1, deletions: 1 }]);
  });

  it("deduplicates slash, dot and case variants across direct and nested edits", () => {
    const entries = replay(begin(), [
      ...tool("direct", "src/a.ts"),
      { type: "tool_execution_start", toolCallId: "code", toolName: "codemode" },
      ...tool("code/1", ".\\SRC\\a.ts", "code"),
      { type: "agent_settled" },
    ]);
    expect(cards(entries)[0].files).toEqual([{ path: "src/a.ts", additions: 2, deletions: 2 }]);
  });

  it("history recovers nested edit parameters and excludes failed/unfinished nested calls", () => {
    const messages: PiChatMessage[] = [
      { role: "user", content: [{ type: "text", text: "edit" }] },
      {
        role: "assistant",
        content: [{ type: "toolCall", id: "code", name: "codemode", arguments: {} }],
      },
      {
        role: "toolResult",
        toolCallId: "code",
        isError: true,
        content: [],
        nestedCalls: {
          complete: false,
          calls: [
            { id: "code/1", name: "edit", status: "ok", arguments: args("a.ts") },
            { id: "code/2", name: "edit", status: "error", arguments: args("failed.ts") },
            {
              id: "code/3",
              name: "write",
              status: "unfinished",
              arguments: { path: "unfinished.ts", content: "x" },
            },
          ],
        },
      },
    ];
    const entries = sessionEntriesReducer([], { type: "loadMessages", messages });
    expect(cards(entries)[0].files).toEqual([{ path: "a.ts", additions: 1, deletions: 1 }]);
    const parent = entries
      .flatMap((entry) => (entry.kind === "assistant" ? entry.blocks : []))
      .find((block) => block.kind === "tool");
    expect(parent?.kind === "tool" && parent.nestedCallsComplete).toBe(false);
  });

  it("a shell-only round gets a card from Git; reopening restores saved statistics without current Git state", () => {
    const git = summary("shell", ["removed.ts"]);
    git.files[0] = { path: "removed.ts", status: "deleted", additions: 0, deletions: 12 };
    const saved = normalizeTurnFileChangesHistory(
      JSON.parse(JSON.stringify([{ sessionFile: "s.jsonl", summary: git }])),
    );
    const entries = sessionEntriesReducer([], {
      type: "loadMessages",
      messages: shellMessages(),
      fileChanges: saved.map((item) => item.summary),
    });
    expect(cards(entries)).toHaveLength(1);
    expect(resolveDisplayFiles(cards(entries)[0], "C:/changed", null)).toEqual([
      expect.objectContaining({ openPath: "D:/repo/removed.ts", deletions: 12, status: "deleted" }),
    ]);
  });

  it("reopening history merges steering-separated messages into the same saved capture", () => {
    const messages: PiChatMessage[] = [...shellMessages("first"), ...shellMessages("second")];
    const git = { ...summary("first", ["both.ts"]), endAnchor: "second" };
    const saved = normalizeTurnFileChangesHistory([{ sessionFile: "s.jsonl", summary: git }]);
    const entries = sessionEntriesReducer([], {
      type: "loadMessages",
      messages,
      fileChanges: saved.map((item) => item.summary),
    });
    expect(cards(entries)).toHaveLength(1);
    expect(files(cards(entries)[0]).map((file) => file.path)).toEqual(["both.ts"]);
    expect(entries.at(-1)?.kind).toBe("editsSummary");
    expect(latestTurnEditsSummaryId(entries)).toBe(cards(entries)[0].id);
  });

  it("old shell history without saved snapshots gets an explicit incomplete card with no invented files", () => {
    const entries = sessionEntriesReducer([], { type: "loadMessages", messages: shellMessages() });
    expect(cards(entries)).toHaveLength(1);
    expect(cards(entries)[0].files).toEqual([]);
    expect(cards(entries)[0].git).toBeUndefined();
  });

  it("delivered steering stays inside one captured turn", () => {
    let entries = replay(begin(), [...tool("first", "a.ts")]);
    entries = sessionEntriesReducer(entries, {
      type: "userMessage",
      text: "steer",
      continuesTurn: true,
    });
    entries = replay(entries, [...tool("second", "b.ts"), { type: "agent_settled" }]);
    const result = sessionEntriesReducer(entries, {
      type: "fileChanges",
      summary: { ...summary("first", ["a.ts", "b.ts"]), endAnchor: "second" },
    });
    expect(cards(result)).toHaveLength(1);
    expect(files(cards(result)[0]).map((file) => file.path)).toEqual(["a.ts", "b.ts"]);
  });

  it("ready-empty removes tool operation totals rather than falling back to them", () => {
    let entries = replay(begin(), [...tool("first", "a.ts"), { type: "agent_settled" }]);
    expect(cards(entries)).toHaveLength(1);
    entries = sessionEntriesReducer(entries, {
      type: "fileChanges",
      summary: summary("first", []),
    });
    expect(cards(entries)).toHaveLength(0);
  });

  it("late results target the correct old turn, while a new turn never uses the prior card for actions", () => {
    let entries = replay(begin(), [...tool("first", "a.ts"), { type: "agent_settled" }]);
    const oldId = cards(entries)[0].id;
    entries = sessionEntriesReducer(entries, { type: "userMessage", text: "next" });
    entries = replay(entries, [{ type: "agent_start" }]);
    expect(latestTurnEditsSummaryId(entries)).toBeNull();
    entries = replay(entries, [...tool("second", "b.ts"), { type: "agent_settled" }]);
    entries = sessionEntriesReducer(entries, {
      type: "fileChanges",
      summary: summary("first", ["old-only.ts"]),
    });
    expect(cards(entries).map((card) => files(card).map((file) => file.path))).toEqual([
      ["old-only.ts"],
      ["b.ts"],
    ]);
    expect(cards(entries)[0].id).toBe(oldId);
    expect(latestTurnEditsSummaryId(entries)).toBe(cards(entries)[1].id);
    const unchanged = sessionEntriesReducer(entries, {
      type: "fileChanges",
      summary: summary("unknown", ["other-session.ts"]),
    });
    expect(unchanged).toBe(entries);
  });

  it("ambiguous Git output never replaces successful tool facts with another session's files", () => {
    let entries = replay(begin(), [...tool("first", "own.ts"), { type: "agent_settled" }]);
    entries = sessionEntriesReducer(entries, {
      type: "fileChanges",
      summary: { ...summary("first"), status: "ambiguous", reason: "overlap", files: [] },
    });
    expect(files(cards(entries)[0]).map((file) => file.path)).toEqual(["own.ts"]);
    expect(cards(entries)[0].git?.reason).toBe("overlap");
  });

  it("routes asynchronous summaries to their own bucket through session switches", () => {
    let state = ensureBucket(ensureBucket(createBucketsState(), "A"), "B");
    for (const id of ["A", "B"]) {
      state = applyEntries(state, id, { type: "loadMessages", messages: shellMessages(id) });
    }
    const beforeB = state.buckets.get("B");
    state = applyEntries(state, "A", { type: "fileChanges", summary: summary("A", ["a-only.ts"]) });
    expect(state.buckets.get("B")).toBe(beforeB);
    expect(files(cards(state.buckets.get("A")?.entries ?? [])[0])[0].path).toBe("a-only.ts");
  });
});
