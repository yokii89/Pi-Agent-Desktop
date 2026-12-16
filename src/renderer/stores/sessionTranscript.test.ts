import { describe, expect, it, vi } from "vitest";
import { t } from "../../shared/i18n";
import type { PiAgentEvent, PiChatMessage } from "../../shared/ipc";
import { findRetrySurfaceId, type SessionEntry, sessionEntriesReducer } from "./sessionTranscript";

/**
 * docs/design/13 P0-2：run 收口不变量——
 * run 一旦不是 running，其下不允许残留 streaming: true 的 text/thinking 块。
 * 正常路径由 message_end 复位；这里验证中断 / 进程错误等 message_end 缺失的路径。
 */

function streamEvents(): PiAgentEvent[] {
  return [
    { type: "agent_start" },
    { type: "message_start", message: { role: "assistant", content: [] } },
    { type: "message_update", assistantMessageEvent: { type: "thinking_start", contentIndex: 0 } },
    {
      type: "message_update",
      assistantMessageEvent: { type: "thinking_delta", delta: "思考中", contentIndex: 0 },
    },
    { type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 1 } },
    {
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", delta: "回答", contentIndex: 1 },
    },
  ];
}

function run(entries: SessionEntry[]): Extract<SessionEntry, { kind: "run" }> {
  const runEntry = entries.find((entry) => entry.kind === "run");
  if (runEntry?.kind !== "run") throw new Error("missing run entry");
  return runEntry;
}

describe("thinking tags embedded in streamed text", () => {
  it("turns a chunked <thinking>...</thinking> text response into a reasoning block", () => {
    let entries: SessionEntry[] = [];
    const events: PiAgentEvent[] = [
      { type: "message_start", message: { role: "assistant", content: [] } },
      { type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 0 } },
      {
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "<thi", contentIndex: 0 },
      },
      {
        type: "message_update",
        assistantMessageEvent: {
          type: "text_delta",
          delta: "nking>Outlining implementation steps</thinking>\r",
          contentIndex: 0,
        },
      },
    ];
    for (const event of events) {
      entries = sessionEntriesReducer(entries, { type: "event", event });
    }

    const assistant = entries.find((entry) => entry.kind === "assistant");
    expect(assistant).toMatchObject({
      blocks: [
        { kind: "thinking", text: "Outlining implementation steps", streaming: true },
        { kind: "text", text: "\r", streaming: true },
      ],
    });
  });

  it("also recognizes the tag when rebuilding the final message or history", () => {
    const entries = sessionEntriesReducer([], {
      type: "loadMessages",
      messages: [
        {
          role: "assistant",
          content: [
            {
              type: "text",
              text: "<thinking>Outlining implementation steps</thinking>\r",
            },
          ],
        },
      ],
    });
    const assistant = entries.find((entry) => entry.kind === "assistant");
    expect(assistant).toMatchObject({
      blocks: [
        { kind: "thinking", text: "Outlining implementation steps" },
        { kind: "text", text: "\r" },
      ],
    });
  });
});

function expectNoStreamingBlocks(entries: SessionEntry[]): void {
  const streaming = entries
    .flatMap((entry) => (entry.kind === "assistant" ? entry.blocks : []))
    .filter(
      (block) => (block.kind === "text" || block.kind === "thinking") && block.streaming === true,
    );
  expect(streaming).toHaveLength(0);
}

describe("run close resets streaming blocks (docs/design/13 P0-2)", () => {
  it("userStop closes streaming text/thinking without message_end", () => {
    let entries: SessionEntry[] = [];
    for (const event of streamEvents()) {
      entries = sessionEntriesReducer(entries, { type: "event", event });
    }
    // 前置：中断前确实存在 streaming 块
    const hadStreaming = entries.some((entry) =>
      entry.kind === "assistant"
        ? entry.blocks.some(
            (block) =>
              (block.kind === "text" || block.kind === "thinking") && block.streaming === true,
          )
        : false,
    );
    expect(hadStreaming).toBe(true);

    entries = sessionEntriesReducer(entries, { type: "userStop" });
    expect(run(entries).status).toBe("interrupted");
    expectNoStreamingBlocks(entries);
  });

  it("processError card keeps run open; later agent_settled closes and resets", () => {
    let entries: SessionEntry[] = [];
    for (const event of streamEvents()) {
      entries = sessionEntriesReducer(entries, { type: "event", event });
    }
    // stderr 错误卡是运行中插入，run 不收口（appendProcessError 语义）
    entries = sessionEntriesReducer(entries, { type: "processError", message: "进程崩溃" });
    expect(run(entries).status).toBe("running");

    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: { type: "agent_settled", aborted: false },
    });
    expect(run(entries).status).toBe("completed");
    expectNoStreamingBlocks(entries);
  });

  it("agent_end 不再收口（P1）：run 保持 running，streaming 块要等 agent_settled 才复位", () => {
    let entries: SessionEntry[] = [];
    for (const event of streamEvents()) {
      entries = sessionEntriesReducer(entries, { type: "event", event });
    }
    entries = sessionEntriesReducer(entries, { type: "event", event: { type: "agent_end" } });
    expect(run(entries).status).toBe("running");
    // agent_end 之后还可能自动重试／压缩恢复／before_settle 续跑，不能当终态
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: { type: "agent_settled", aborted: false },
    });
    expect(run(entries).status).toBe("completed");
    expectNoStreamingBlocks(entries);
  });
});

/**
 * pi abort 残留（docs 核查 2026-09-19）：abort 后 agent 循环用已 abort 的信号
 * 再发起一次模型调用，失败以 stop=error + AbortError 文案落盘/广播。
 * 这是用户中断的痕迹，必须按 interrupted 收口，不得渲染成「模型调用失败」。
 */
describe("abort residue stop=error is an interruption, not a model failure", () => {
  const TOOL_CALL_ID = "call_abort_1";

  function abortedTurnMessages(): PiChatMessage[] {
    return [
      { role: "user", content: [{ type: "text", text: "问个问题" }] },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "思考" },
          { type: "toolCall", id: TOOL_CALL_ID, name: "ask_user_question", arguments: {} },
        ],
        stopReason: "toolUse",
      },
      {
        role: "toolResult",
        content: [{ type: "text", text: "User declined to answer questions" }],
        toolCallId: TOOL_CALL_ID,
        toolName: "ask_user_question",
        isError: false,
      },
      {
        role: "assistant",
        content: [],
        stopReason: "error",
        errorMessage: "This operation was aborted",
      },
    ];
  }

  function toolBlock(entries: SessionEntry[]) {
    const asst = entries.find((entry) => entry.kind === "assistant");
    if (asst?.kind !== "assistant") throw new Error("missing assistant entry");
    const tool = asst.blocks.find((block) => block.kind === "tool");
    if (tool?.kind !== "tool") throw new Error("missing tool block");
    return tool;
  }

  it("history load rebuilds interrupted run with tool result attached, no failure card", () => {
    const entries = sessionEntriesReducer([], {
      type: "loadMessages",
      messages: abortedTurnMessages(),
    });
    expect(entries.map((entry) => entry.kind)).toEqual(["user", "run", "assistant"]);
    expect(run(entries).status).toBe("interrupted");
    // attachToolResult 补丁必须真实写回：工具块拿到结果并落在 ok 态
    const tool = toolBlock(entries);
    expect(tool.status).toBe("ok");
    expect(tool.resultText).toContain("User declined to answer questions");
    expect(entries.some((entry) => entry.kind === "error")).toBe(false);
  });

  it("live path: abort residue closes running run as interrupted without card", () => {
    let entries: SessionEntry[] = [];
    entries = sessionEntriesReducer(entries, { type: "userMessage", text: "q" });
    for (const event of [
      { type: "agent_start" },
      {
        type: "message_start",
        message: { role: "assistant", content: [] },
      },
      {
        type: "message_end",
        message: {
          role: "assistant",
          content: [],
          stopReason: "error",
          errorMessage: "This operation was aborted",
        },
      },
      { type: "agent_end" },
      { type: "agent_settled", aborted: true },
    ] as PiAgentEvent[]) {
      entries = sessionEntriesReducer(entries, { type: "event", event });
    }
    expect(run(entries).status).toBe("interrupted");
    expect(entries.some((entry) => entry.kind === "error")).toBe(false);
  });

  it("real model failure keeps failed status and failure card", () => {
    let entries: SessionEntry[] = [];
    entries = sessionEntriesReducer(entries, { type: "userMessage", text: "q" });
    for (const event of [
      { type: "agent_start" },
      {
        type: "message_start",
        message: { role: "assistant", content: [] },
      },
      {
        type: "message_end",
        message: {
          role: "assistant",
          content: [],
          stopReason: "error",
          errorMessage: "fetch failed",
        },
      },
      { type: "agent_end" },
      { type: "agent_settled", aborted: false },
    ] as PiAgentEvent[]) {
      entries = sessionEntriesReducer(entries, { type: "event", event });
    }
    expect(run(entries).status).toBe("failed");
    const card = entries.find((entry) => entry.kind === "error");
    expect(card).toMatchObject({ title: "模型调用失败", message: "fetch failed" });
  });

  it("auto_retry_end aborted by user closes as interrupted without card", () => {
    let entries: SessionEntry[] = [];
    entries = sessionEntriesReducer(entries, { type: "userMessage", text: "q" });
    for (const event of [
      { type: "agent_start" },
      {
        type: "auto_retry_start",
        attempt: 1,
        maxAttempts: 3,
        errorMessage: "fetch failed",
      },
      {
        type: "auto_retry_end",
        success: false,
        attempt: 1,
        finalError: "Retry cancelled",
      },
      { type: "agent_end" },
      { type: "agent_settled", aborted: true },
    ] as PiAgentEvent[]) {
      entries = sessionEntriesReducer(entries, { type: "event", event });
    }
    expect(run(entries).status).toBe("interrupted");
    expect(entries.some((entry) => entry.kind === "error")).toBe(false);
  });
});

/** docs/design/21：用户附件图片——乐观插入与历史 content 拆块回读。 */
describe("user image attachments (docs/design/21)", () => {
  it("optimistic userMessage keeps display images", () => {
    const entries = sessionEntriesReducer([], {
      type: "userMessage",
      text: "看这张图",
      images: [{ src: "data:image/png;base64,AAAA", mimeType: "image/png", name: "a.png" }],
    });
    expect(entries).toHaveLength(1);
    const user = entries[0];
    expect(user).toMatchObject({
      kind: "user",
      text: "看这张图",
      images: [{ src: "data:image/png;base64,AAAA", mimeType: "image/png", name: "a.png" }],
    });
  });

  it("history load splits text + ImageContent and keeps image-only messages", () => {
    const entries = sessionEntriesReducer([], {
      type: "loadMessages",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "对比这两张" },
            { type: "image", data: "AAAA", mimeType: "image/png" },
            { type: "image", data: "BBBB", mimeType: "image/jpeg" },
          ],
        },
        {
          role: "user",
          content: [{ type: "image", data: "CCCC", mimeType: "image/webp" }],
        },
      ],
    });
    const users = entries.filter((entry) => entry.kind === "user");
    expect(users).toHaveLength(2);
    expect(users[0]).toMatchObject({
      text: "对比这两张",
      images: [
        { src: "data:image/png;base64,AAAA", mimeType: "image/png" },
        { src: "data:image/jpeg;base64,BBBB", mimeType: "image/jpeg" },
      ],
    });
    // 仅图无文也保留（「看这张图」合法）
    expect(users[1]).toMatchObject({
      text: "",
      images: [{ src: "data:image/webp;base64,CCCC", mimeType: "image/webp" }],
    });
  });
});

/**
 * 终态失败只保留一个「重试」落点：中间 attempt 的 run 头不带按钮，
 * 有错误卡时按钮挂在错误卡上（findRetrySurfaceId）。
 */
describe("findRetrySurfaceId keeps a single retry surface", () => {
  function failedRun(id: string): SessionEntry {
    return {
      kind: "run",
      id,
      status: "failed",
      startedAt: 1,
      endedAt: 2,
      retry: null,
      retryCount: 1,
      usage: null,
      lastStopReason: "error",
      lastErrorMessage: "boom",
      errorEntryId: null,
    };
  }

  it("prefers the trailing error card over intermediate failed run heads", () => {
    const entries: SessionEntry[] = [
      { kind: "user", id: "u1", text: "hi" },
      failedRun("r1"),
      failedRun("r2"),
      failedRun("r3"),
      { kind: "error", id: "e1", title: "模型调用失败", message: "boom", at: 3 },
    ];
    expect(findRetrySurfaceId(entries)).toBe("e1");
  });

  it("uses the last failed run when there is no error card", () => {
    const entries: SessionEntry[] = [
      { kind: "user", id: "u1", text: "hi" },
      failedRun("r1"),
      {
        kind: "run",
        id: "r2",
        status: "interrupted",
        startedAt: 1,
        endedAt: 2,
        retry: null,
        retryCount: 0,
        usage: null,
        lastStopReason: "aborted",
        lastErrorMessage: null,
        errorEntryId: null,
      },
    ];
    expect(findRetrySurfaceId(entries)).toBe("r2");
  });

  it("returns null for a successful turn even with leftover error cards", () => {
    const entries: SessionEntry[] = [
      { kind: "user", id: "u1", text: "first" },
      failedRun("r1"),
      { kind: "error", id: "e1", title: "模型调用失败", message: "boom", at: 1 },
      { kind: "user", id: "u2", text: "second" },
      {
        kind: "run",
        id: "r2",
        status: "completed",
        startedAt: 2,
        endedAt: 3,
        retry: null,
        retryCount: 0,
        usage: null,
        lastStopReason: "stop",
        lastErrorMessage: null,
        errorEntryId: null,
      },
    ];
    expect(findRetrySurfaceId(entries)).toBeNull();
  });

  it("returns null while the current run is still open", () => {
    const entries: SessionEntry[] = [
      failedRun("r0"),
      { kind: "user", id: "u1", text: "hi" },
      {
        kind: "run",
        id: "r1",
        status: "running",
        startedAt: 1,
        endedAt: null,
        retry: null,
        retryCount: 0,
        usage: null,
        lastStopReason: null,
        lastErrorMessage: null,
        errorEntryId: null,
      },
    ];
    expect(findRetrySurfaceId(entries)).toBeNull();
  });
});

/**
 * run 用量累加（message_end 权威值求和）：
 * pi 的流式 usage 嵌在 message_update.message 内（事件顶层不存在），
 * 因此 live 路径只在 message_end 累加；历史装载按同口径合成。
 */
describe("run usage accumulation on message_end", () => {
  const usage1 = {
    input: 100,
    output: 10,
    cacheRead: 50,
    cacheWrite: 0,
    totalTokens: 160,
    cost: { input: 0.01, output: 0.02, cacheRead: 0, cacheWrite: 0, total: 0.03 },
  };
  const usage2 = {
    input: 200,
    output: 20,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 220,
    cost: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0, total: 0.3 },
  };

  it("accumulates usage across assistant messages within one run", () => {
    let entries: SessionEntry[] = [];
    entries = sessionEntriesReducer(entries, { type: "userMessage", text: "q" });
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: { type: "agent_start" },
    });
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "message_end",
        message: { role: "assistant", content: [{ type: "text", text: "a" }], usage: usage1 },
      },
    });
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "message_end",
        message: { role: "assistant", content: [{ type: "text", text: "b" }], usage: usage2 },
      },
    });
    const runEntry = run(entries);
    expect(runEntry.usage).not.toBeNull();
    expect(runEntry.usage?.input).toBe(300);
    expect(runEntry.usage?.totalTokens).toBe(380);
    expect(runEntry.usage?.cost?.total).toBeCloseTo(0.33);
  });

  it("ignores all-zero usage from aborted/error messages", () => {
    let entries: SessionEntry[] = [];
    entries = sessionEntriesReducer(entries, { type: "userMessage", text: "q" });
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: { type: "agent_start" },
    });
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "message_end",
        message: {
          role: "assistant",
          content: [],
          stopReason: "error",
          errorMessage: "aborted",
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
        },
      },
    });
    expect(run(entries).usage).toBeNull();
  });

  it("history load sums assistant usage into the synthetic run", () => {
    const entries = sessionEntriesReducer([], {
      type: "loadMessages",
      messages: [
        { role: "user", content: [{ type: "text", text: "问" }] },
        {
          role: "assistant",
          content: [{ type: "text", text: "答" }],
          usage: usage1,
        },
        { role: "user", content: [{ type: "text", text: "再问" }] },
        {
          role: "assistant",
          content: [{ type: "text", text: "再答" }],
          usage: usage2,
        },
      ],
    });
    const runs = entries.filter(
      (item): item is Extract<SessionEntry, { kind: "run" }> => item.kind === "run",
    );
    expect(runs).toHaveLength(2);
    expect(runs[0].usage?.totalTokens).toBe(160);
    expect(runs[1].usage?.totalTokens).toBe(220);
    expect(runs[1].usage?.input).toBe(200);
  });

  it("history load closes the last synthetic run with a real endedAt", () => {
    const entries = sessionEntriesReducer([], {
      type: "loadMessages",
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: "问" }],
          timestamp: 1_000,
        },
        {
          role: "assistant",
          content: [{ type: "text", text: "答" }],
          usage: usage1,
          timestamp: 4_000,
        },
      ],
    });
    const last = run(entries);
    expect(last.status).toBe("completed");
    expect(last.startedAt).toBe(1_000);
    // 终态必须落真实 endedAt：null 会让 run 头用时随组件重挂载一直变大
    expect(last.endedAt).toBe(4_000);
    expect(last.usage?.totalTokens).toBe(160);
  });
});

describe("compaction outcomes", () => {
  it.each(["manual", "overflow", "threshold"] as const)(
    "settles a cancelled %s compaction without claiming success",
    (reason) => {
      let entries = sessionEntriesReducer([], {
        type: "event",
        event: { type: "compaction_start", reason },
      });
      entries = sessionEntriesReducer(entries, {
        type: "event",
        event: { type: "compaction_end", reason, aborted: true },
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        kind: "notice",
        pending: false,
        text: t("session.compact.cancelled"),
      });
    },
  );

  it("renders cancellation even if the start event was missed", () => {
    const entries = sessionEntriesReducer([], {
      type: "event",
      event: { type: "compaction_end", reason: "manual", aborted: true },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "notice", text: t("session.compact.cancelled") });
  });

  it("keeps an actual compaction failure distinct from cancellation", () => {
    let entries = sessionEntriesReducer([], {
      type: "event",
      event: { type: "compaction_start", reason: "manual" },
    });
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "compaction_end",
        reason: "manual",
        aborted: false,
        errorMessage: "Compaction failed: unavailable",
      },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "error", message: "Compaction failed: unavailable" });
  });
});

describe("noop compaction notice (docs/design/47/48 F2)", () => {
  it("renders the skipped copy without token numbers when the extension marks a degenerate response", () => {
    let entries: SessionEntry[] = [];
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: { type: "compaction_start", reason: "overflow" },
    });
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "compaction_end",
        reason: "overflow",
        result: {
          tokensBefore: 73397,
          estimatedTokensAfter: 73390,
          details: { kind: "pidesk.noop-compaction" },
        },
      },
    });
    const notice = entries.at(-1);
    if (notice?.kind !== "notice") throw new Error("expected notice entry");
    expect(notice.text).toBe(t("session.compact.skipped"));
    expect(notice.text).not.toContain("73.4k");
    expect(notice.pending).toBe(false);
  });

  it("keeps the usual done notice with numbers for regular compactions", () => {
    let entries: SessionEntry[] = [];
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: { type: "compaction_start", reason: "overflow" },
    });
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "compaction_end",
        reason: "overflow",
        result: { tokensBefore: 73397, estimatedTokensAfter: 30100 },
      },
    });
    const notice = entries.at(-1);
    if (notice?.kind !== "notice") throw new Error("expected notice entry");
    expect(notice.text).toContain("73.4k");
    expect(notice.text).not.toBe(t("session.compact.skipped"));
  });
});

describe("tool row duration (pi durationMs + wall-clock fallback)", () => {
  const TOOL_CALL_ID = "call_duration_1";

  function toolOf(entries: SessionEntry[]) {
    for (const entry of entries) {
      if (entry.kind !== "assistant") continue;
      const tool = entry.blocks.find((block) => block.kind === "tool");
      if (tool?.kind === "tool") return tool;
    }
    throw new Error("missing tool block");
  }

  function startTool(entries: SessionEntry[]): SessionEntry[] {
    let next = entries;
    next = sessionEntriesReducer(next, { type: "event", event: { type: "agent_start" } });
    next = sessionEntriesReducer(next, {
      type: "event",
      event: { type: "message_start", message: { role: "assistant", content: [] } },
    });
    next = sessionEntriesReducer(next, {
      type: "event",
      event: {
        type: "tool_execution_start",
        toolCallId: TOOL_CALL_ID,
        toolName: "bash",
        args: { command: "sleep 5" },
      },
    });
    return next;
  }

  it("stores the pi durationMs from tool_execution_end", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      let entries = startTool([]);
      // 墙钟推进 5s，但 pi 实测值优先
      vi.advanceTimersByTime(5000);
      entries = sessionEntriesReducer(entries, {
        type: "event",
        event: {
          type: "tool_execution_end",
          toolCallId: TOOL_CALL_ID,
          toolName: "bash",
          result: { content: [{ type: "text", text: "ok" }] },
          isError: false,
          durationMs: 1234,
        },
      });
      expect(toolOf(entries).durationMs).toBe(1234);
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to wall clock when durationMs is missing", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      let entries = startTool([]);
      vi.advanceTimersByTime(5000);
      entries = sessionEntriesReducer(entries, {
        type: "event",
        event: {
          type: "tool_execution_end",
          toolCallId: TOOL_CALL_ID,
          toolName: "bash",
          result: undefined,
          isError: false,
        },
      });
      expect(toolOf(entries).durationMs).toBe(5000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps duration null for tools cancelled by run close", () => {
    const entries = sessionEntriesReducer(startTool([]), { type: "userStop" });
    expect(toolOf(entries).status).toBe("cancelled");
    expect(toolOf(entries).durationMs).toBeNull();
  });
});

describe("discardOptimisticUser reconciles optimistic sends (docs/design/73)", () => {
  it("rolls back a cancelled request without deleting a later optimistic send", () => {
    let entries = sessionEntriesReducer([], {
      type: "userMessage",
      id: "old-request",
      text: "cancel this",
      optimistic: true,
    });
    entries = sessionEntriesReducer(entries, {
      type: "userMessage",
      id: "new-request",
      text: "keep this",
      optimistic: true,
    });
    const newer = entries[1];
    entries = sessionEntriesReducer(entries, {
      type: "discardOptimisticUser",
      id: "old-request",
    });
    expect(entries).toEqual([newer]);
    expect(
      sessionEntriesReducer(entries, { type: "discardOptimisticUser", id: "old-request" }),
    ).toBe(entries);
  });

  it("never discards a delivered message even when its id is supplied", () => {
    const entries = sessionEntriesReducer([], {
      type: "userMessage",
      id: "delivered",
      text: "already delivered",
    });
    expect(sessionEntriesReducer(entries, { type: "discardOptimisticUser", id: "delivered" })).toBe(
      entries,
    );
  });

  it("removes only the optimistic entry, keeping a delivered user entry after it", () => {
    let entries: SessionEntry[] = [];
    entries = sessionEntriesReducer(entries, { type: "userMessage", text: "first" });
    entries = sessionEntriesReducer(entries, { type: "event", event: { type: "agent_start" } });
    entries = sessionEntriesReducer(entries, {
      type: "userMessage",
      text: "optimistic",
      optimistic: true,
    });
    // 同一窗口内交付的排队消息（非乐观）排在后面
    entries = sessionEntriesReducer(entries, { type: "userMessage", text: "delivered" });
    entries = sessionEntriesReducer(entries, { type: "discardOptimisticUser" });
    expect(entries.flatMap((entry) => (entry.kind === "user" ? [entry.text] : []))).toEqual([
      "first",
      "delivered",
    ]);
    expect(entries.some((entry) => entry.kind === "run")).toBe(true);
  });

  it("is a no-op when no optimistic user entry exists", () => {
    let entries = sessionEntriesReducer([], { type: "userMessage", text: "loaded" });
    entries = sessionEntriesReducer(entries, { type: "discardOptimisticUser" });
    expect(entries).toHaveLength(1);
  });
});

/**
 * 会话收口统一到 agent_settled（docs/design/76 P0+P1）：
 * P0 修「中断被误判」——退避期停止没有终态 agent_end、首条 assistant 前的合成消息没有错误卡；
 * P1 把终态收口点整个搬到 settled，agent_end 之后的一切自动工作（重试／压缩恢复／
 * before_settle 续跑）都落在同一个 run 头上，aborted 为中断的权威真值。
 */
describe("agent_settled 收口 (docs/design/76)", () => {
  function replay(events: PiAgentEvent[]): SessionEntry[] {
    let entries: SessionEntry[] = [];
    for (const event of events) {
      entries = sessionEntriesReducer(entries, { type: "event", event });
    }
    return entries;
  }

  const assistantEnd = (
    stopReason: string,
    errorMessage?: string,
    content: PiChatMessage["content"] = [],
  ): PiAgentEvent => ({
    type: "message_end",
    message: { role: "assistant", content, stopReason, errorMessage },
  });

  const errorCards = (entries: SessionEntry[]): SessionEntry[] =>
    entries.filter((entry) => entry.kind === "error");

  it("缺少 message_start 时保留先前的回复和本次失败前的正文", () => {
    const entries = replay([
      { type: "agent_start" },
      assistantEnd("stop", undefined, [{ type: "text", text: "before" }]),
      assistantEnd("error", "503", [{ type: "text", text: "partial" }]),
      { type: "agent_settled" },
    ]);
    expect(entries).toMatchObject([
      { kind: "run", status: "failed" },
      { kind: "assistant", blocks: [{ text: "before" }] },
      { kind: "assistant", blocks: [{ text: "partial" }] },
      { kind: "error", errorKey: "llm", message: "503" },
    ]);
  });

  it.each([" Request aborted. ", "请求已中断", "Retry canceled"])(
    "缺少开始和中断字段时识别 %s",
    (detail) => {
      const entries = replay([
        { type: "agent_start" },
        assistantEnd("error", detail),
        { type: "agent_settled" },
      ]);
      expect(run(entries).status).toBe("interrupted");
      expect(errorCards(entries)).toHaveLength(0);
    },
  );

  it.each([
    ["quota exceeded", "quota exceeded"],
    [undefined, "未知错误"],
  ])("空重试详情沿用 %s 或显示本地化兜底", (message, expected) => {
    const entries = replay([
      { type: "agent_start" },
      { type: "auto_retry_start", attempt: 1, maxAttempts: 1, errorMessage: message },
      { type: "auto_retry_end", success: false, finalError: "  " },
      { type: "agent_settled" },
    ]);
    expect(run(entries).status).toBe("failed");
    expect(errorCards(entries)).toMatchObject([{ errorKey: "llm", message: expected }]);
  });

  it.each([
    ["stop", "completed"],
    ["aborted", "interrupted"],
    ["error", "failed"],
  ])("历史中的重试以最后一次 %s 收口，错误卡在对应的正文之后", (stopReason, expected) => {
    const entries = sessionEntriesReducer([], {
      type: "loadMessages",
      messages: [
        { role: "user", content: [{ type: "text", text: "question" }] },
        { role: "assistant", content: [], stopReason: "error", errorMessage: "first" },
        {
          role: "assistant",
          content: [{ type: "text", text: "last output" }],
          stopReason,
          errorMessage: stopReason === "error" ? "final" : undefined,
        },
        {
          role: "assistant",
          display: false,
          content: [],
          stopReason: "error",
          errorMessage: "hidden",
        },
      ],
    });
    expect(run(entries).status).toBe(expected);
    expect(errorCards(entries)).toHaveLength(stopReason === "error" ? 1 : 0);
    if (stopReason === "error")
      expect(entries.at(-1)).toMatchObject({ kind: "error", message: "final" });
  });

  it("保留流中收到的部分正文并在空错误消息结束时撤销光标", () => {
    const entries = replay([
      { type: "agent_start" },
      { type: "message_start", message: { role: "assistant", content: [] } },
      {
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "partial" },
      },
      assistantEnd("error", "503"),
    ]);
    expect(entries.at(-1)).toMatchObject({
      kind: "assistant",
      blocks: [{ text: "partial", streaming: false }],
    });
    expect(errorCards(entries)).toHaveLength(0);
  });

  it("重试取消后缺失最终详情时仍按中断收口，忽略迟到的重试事件", () => {
    const entries = replay([
      { type: "agent_start" },
      assistantEnd("error", "Request aborted"),
      { type: "auto_retry_end", success: false },
      { type: "agent_settled" },
      { type: "auto_retry_end", success: false, finalError: "stale" },
    ]);
    expect(run(entries).status).toBe("interrupted");
    expect(errorCards(entries)).toHaveLength(0);
  });

  it("重试退避期被中断（无终态 agent_end）：settled(aborted) 落成 interrupted，无错误卡", () => {
    const entries = replay([
      { type: "agent_start" },
      assistantEnd("error", "overloaded_error"),
      { type: "agent_end", willRetry: true },
      { type: "auto_retry_start", attempt: 1, maxAttempts: 3, errorMessage: "overloaded_error" },
      { type: "auto_retry_end", success: false, finalError: "Retry cancelled" },
      { type: "agent_settled", aborted: true },
    ]);
    expect(run(entries).status).toBe("interrupted");
    expect(errorCards(entries)).toHaveLength(0);
  });

  it("settled(aborted) 清掉重试链路留下的模型失败卡", () => {
    const retryFailed: PiAgentEvent[] = [
      { type: "agent_start" },
      assistantEnd("error", "overloaded_error"),
      { type: "agent_end", willRetry: true },
      { type: "auto_retry_end", success: false, finalError: "overloaded_error" },
    ];
    // 前置：这一串把 run 收成「等待重试」，模型失败卡已落、run 仍开着
    expect(errorCards(replay(retryFailed))).toHaveLength(1);

    const entries = replay([...retryFailed, { type: "agent_settled", aborted: true }]);
    expect(run(entries).status).toBe("interrupted");
    expect(errorCards(entries)).toHaveLength(0);
  });

  it("首条 assistant 前的合成中断消息：补录 stopReason 后收口为 interrupted", () => {
    const entries = replay([
      { type: "agent_start" },
      { type: "message_start", message: { role: "assistant", content: [] } },
      assistantEnd("aborted", "This operation was aborted"),
      { type: "agent_end" },
      { type: "agent_settled", aborted: true },
    ]);
    expect(run(entries).status).toBe("interrupted");
    expect(errorCards(entries)).toHaveLength(0);
    // 空 assistant 壳仍然不入流
    expect(entries.some((entry) => entry.kind === "assistant")).toBe(false);
  });

  it("正常完成：settled(aborted=false) 按最近 stopReason 收口为 completed", () => {
    const entries = replay([
      { type: "agent_start" },
      assistantEnd("stop", undefined, [{ type: "text", text: "答" }]),
      { type: "agent_end" },
      { type: "agent_settled", aborted: false },
    ]);
    expect(run(entries).status).toBe("completed");
  });

  it("P1 #9340 边界：失败 attempt 后 agent_end、settled(aborted) 判 interrupted 且不挂失败卡", () => {
    const entries = replay([
      { type: "agent_start" },
      assistantEnd("error", "overloaded_error"),
      // 终态 agent_end 不再收口（P1），本轮由 settled 落定
      { type: "agent_end" },
      { type: "auto_retry_end", success: false, finalError: "overloaded_error" },
      { type: "agent_settled", aborted: true },
    ]);
    expect(run(entries).status).toBe("interrupted");
    // 卡片与 run 头要么都在、要么都不在：中断不留「模型调用失败」
    expect(errorCards(entries)).toHaveLength(0);
  });

  it("P1 before_settle 续跑中被停止：agent_end 已给出但仍按 aborted 判 interrupted", () => {
    const entries = replay([
      { type: "agent_start" },
      assistantEnd("stop", undefined, [{ type: "text", text: "答" }]),
      { type: "agent_end" },
      { type: "agent_settled", aborted: true },
    ]);
    expect(run(entries).status).toBe("interrupted");
  });

  it("P1 settled 重复到达不重复收口", () => {
    const entries = replay([
      { type: "agent_start" },
      assistantEnd("stop", undefined, [{ type: "text", text: "答" }]),
      { type: "agent_end" },
      { type: "agent_settled", aborted: false },
      { type: "agent_settled", aborted: true },
    ]);
    // 已经收口的 run 不被后到的 settled 改写
    expect(run(entries).status).toBe("completed");
  });

  it("旧 pi 无 aborted 字段：沿用 statusFromLastError 的既有判定", () => {
    const entries = replay([
      { type: "agent_start" },
      assistantEnd("error", "overloaded_error"),
      { type: "agent_end", willRetry: true },
      { type: "auto_retry_end", success: false, finalError: "overloaded_error" },
      { type: "agent_settled" },
    ]);
    expect(run(entries).status).toBe("failed");
    expect(errorCards(entries)).toHaveLength(1);

    const ok = replay([
      { type: "agent_start" },
      assistantEnd("stop", undefined, [{ type: "text", text: "答" }]),
      { type: "agent_end", willRetry: true },
      { type: "agent_settled" },
    ]);
    expect(run(ok).status).toBe("completed");
  });
});

/**
 * 本轮文件编辑汇总卡：同轮唯一一张（docs/design/97）。
 * 自动重试会跨多个 run（agent_end{willRetry} 之后由 agent_start 给旧 run 补收口），
 * 按 run 落卡会把一整轮拆成几张「已编辑 1 个文件」的误导卡。
 * 口径：中间 attempt 不落卡，本轮真收口（settled / 中断）落一张、按整轮合并。
 */
describe("本轮编辑汇总卡同轮唯一 (docs/design/97)", () => {
  type EditsEntry = Extract<SessionEntry, { kind: "editsSummary" }>;

  function summaries(entries: SessionEntry[]): EditsEntry[] {
    return entries.filter((entry): entry is EditsEntry => entry.kind === "editsSummary");
  }

  function writeEvents(toolCallId: string, path: string): PiAgentEvent[] {
    return [
      { type: "message_start", message: { role: "assistant", content: [] } },
      {
        type: "tool_execution_start",
        toolCallId,
        toolName: "write",
        args: { path, content: "line1\nline2\nline3\n" },
      },
      {
        type: "tool_execution_end",
        toolCallId,
        toolName: "write",
        result: { content: [{ type: "text", text: `Successfully wrote to ${path}` }] },
      },
    ];
  }

  function assistantEnd(stopReason: string, errorMessage?: string): PiAgentEvent {
    return {
      type: "message_end",
      message: { role: "assistant", content: [], stopReason, errorMessage },
    };
  }

  function replayTurn(events: PiAgentEvent[]): SessionEntry[] {
    let entries = sessionEntriesReducer([], { type: "userMessage", text: "改点东西" });
    for (const event of events) {
      entries = sessionEntriesReducer(entries, { type: "event", event });
    }
    return entries;
  }

  it("重试续跑：旧 run 被 agent_start 补收口时不落卡（本轮还没结束）", () => {
    const midRetry = replayTurn([
      { type: "agent_start" },
      ...writeEvents("w1", "src/a.ts"),
      { type: "agent_end", willRetry: true },
      // 重开 run：旧 run 在这里收口，但它不是本轮终点，此刻不该出现汇总卡
      { type: "agent_start" },
    ]);
    const runs = midRetry.filter((entry) => entry.kind === "run");
    expect(runs).toHaveLength(2);
    expect(summaries(midRetry)).toHaveLength(0);
  });

  it("重试续跑：本轮 settled 落一张跨 run 合并卡", () => {
    const entries = replayTurn([
      { type: "agent_start" },
      ...writeEvents("w1", "src/a.ts"),
      { type: "agent_end", willRetry: true },
      { type: "agent_start" },
      ...writeEvents("w2", "src/b.ts"),
      { type: "agent_end" },
      { type: "agent_settled", aborted: false },
    ]);
    const cards = summaries(entries);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.files.map((file) => file.path)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(entries.at(-1)?.kind).toBe("editsSummary");
  });

  it("本轮以失败终止：照样落卡，且是整轮那一张而不是半轮", () => {
    const entries = replayTurn([
      { type: "agent_start" },
      ...writeEvents("w1", "src/a.ts"),
      { type: "agent_end", willRetry: true },
      { type: "agent_start" },
      assistantEnd("error", "Connection error."),
      { type: "agent_end" },
      { type: "agent_settled", aborted: false },
    ]);
    const cards = summaries(entries);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.files.map((file) => file.path)).toEqual(["src/a.ts"]);
  });

  it("同轮再次 settled：卡不叠加，原地刷新并复用条目 id", () => {
    const first = replayTurn([
      { type: "agent_start" },
      ...writeEvents("w1", "src/a.ts"),
      { type: "agent_end" },
      { type: "agent_settled", aborted: false },
    ]);
    const firstId = summaries(first)[0]?.id;
    expect(firstId).toBeTruthy();

    const again = replayTurnFor(first, [
      { type: "agent_start" },
      ...writeEvents("w2", "src/b.ts"),
      { type: "agent_end" },
      { type: "agent_settled", aborted: false },
    ]);
    const cards = summaries(again);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.id).toBe(firstId);
    expect(cards[0]?.files.map((file) => file.path)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("用户中断算本轮终点：落卡", () => {
    let entries = sessionEntriesReducer([], { type: "userMessage", text: "改点东西" });
    for (const event of [
      { type: "agent_start" } as PiAgentEvent,
      ...writeEvents("w1", "src/a.ts"),
    ]) {
      entries = sessionEntriesReducer(entries, { type: "event", event });
    }
    entries = sessionEntriesReducer(entries, { type: "userStop" });
    expect(summaries(entries)).toHaveLength(1);
  });

  it("本轮没有成功的 edit/write：不落卡", () => {
    const entries = replayTurn([
      { type: "agent_start" },
      { type: "message_start", message: { role: "assistant", content: [] } },
      {
        type: "tool_execution_start",
        toolCallId: "c1",
        toolName: "bash",
        args: { command: "ls" },
      },
      {
        type: "tool_execution_end",
        toolCallId: "c1",
        toolName: "bash",
        result: { content: [{ type: "text", text: "a.ts" }] },
      },
      { type: "agent_end" },
      { type: "agent_settled", aborted: false },
    ]);
    expect(summaries(entries)).toHaveLength(0);
  });

  it("历史装载与实时同口径：跨失败 attempt 合并成一张", () => {
    const messages: PiChatMessage[] = [
      { role: "user", content: [{ type: "text", text: "改点东西" }] },
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "w1",
            name: "write",
            arguments: { path: "src/a.ts", content: "line1\nline2\nline3\n" },
          },
        ],
        stopReason: "toolUse",
      },
      {
        role: "toolResult",
        content: [{ type: "text", text: "Successfully wrote to src/a.ts" }],
        toolCallId: "w1",
        toolName: "write",
        isError: false,
      },
      { role: "assistant", content: [], stopReason: "error", errorMessage: "Request timed out." },
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "w2",
            name: "write",
            arguments: { path: "src/b.ts", content: "line1\nline2\nline3\n" },
          },
        ],
        stopReason: "toolUse",
      },
      {
        role: "toolResult",
        content: [{ type: "text", text: "Successfully wrote to src/b.ts" }],
        toolCallId: "w2",
        toolName: "write",
        isError: false,
      },
      { role: "assistant", content: [], stopReason: "error", errorMessage: "Connection error." },
    ];
    const entries = sessionEntriesReducer([], { type: "loadMessages", messages });
    const cards = summaries(entries);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.files.map((file) => file.path)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  function replayTurnFor(entries: SessionEntry[], events: PiAgentEvent[]): SessionEntry[] {
    let next = entries;
    for (const event of events) {
      next = sessionEntriesReducer(next, { type: "event", event });
    }
    return next;
  }
});

describe("nested tool calls (codemode MCP, docs/design/105)", () => {
  const CODEMODE_CALL = {
    type: "toolCall",
    id: "call-code",
    name: "codemode",
    arguments: { code: "await mcp.filesystem.list_directory({ path: '.' })" },
  };
  const NESTED = {
    name: "mcp__filesystem__list_directory",
    status: "ok" as const,
    // 真实 JSONL 里还有 arguments / durationMs；收窄后只留 name/status
    arguments: { path: "." },
    durationMs: 4,
  };

  function assistantWithCodemode(): PiChatMessage {
    return { role: "assistant", content: [CODEMODE_CALL], stopReason: "toolUse" };
  }

  function findTool(entries: SessionEntry[], toolCallId: string) {
    for (const entry of entries) {
      if (entry.kind !== "assistant") continue;
      for (const block of entry.blocks) {
        if (block.kind === "tool" && block.toolCallId === toolCallId) return block;
      }
    }
    throw new Error("missing tool block");
  }

  it("嵌套 tool_execution_* 不进文档流，nestedCalls 回填到父工具块并扛住 message_end 重建", () => {
    let entries: SessionEntry[] = [];
    entries = sessionEntriesReducer(entries, { type: "event", event: { type: "agent_start" } });
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: { type: "message_start", message: assistantWithCodemode() },
    });
    // codemode 执行期间发起的嵌套 MCP 调用
    for (const event of [
      {
        type: "tool_execution_start",
        toolCallId: "nested-1",
        toolName: "mcp__filesystem__list_directory",
        parentToolCallId: "call-code",
        args: { path: "." },
      },
      {
        type: "tool_execution_end",
        toolCallId: "nested-1",
        toolName: "mcp__filesystem__list_directory",
        parentToolCallId: "call-code",
        result: { content: [] },
      },
    ] as PiAgentEvent[]) {
      entries = sessionEntriesReducer(entries, { type: "event", event });
    }
    const toolBlocks = () =>
      entries.flatMap((entry) =>
        entry.kind === "assistant" ? entry.blocks.filter((block) => block.kind === "tool") : [],
      );
    expect(toolBlocks().map((block) => block.name)).toEqual(["codemode"]);

    // 工具结果消息到达：嵌套调用记录挂在父工具上
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: {
        type: "message_end",
        message: {
          role: "toolResult",
          toolCallId: "call-code",
          toolName: "codemode",
          content: [{ type: "text", text: "ok" }],
          nestedCalls: { calls: [NESTED] },
        } as unknown as PiChatMessage,
      },
    });
    expect(findTool(entries, "call-code").nestedCalls).toEqual([
      { name: "mcp__filesystem__list_directory", status: "ok" },
    ]);

    // 后续 assistant message_end 按 content 重建块：nestedCalls 不能被冲掉
    entries = sessionEntriesReducer(entries, {
      type: "event",
      event: { type: "message_end", message: assistantWithCodemode() },
    });
    expect(findTool(entries, "call-code").nestedCalls).toEqual([
      { name: "mcp__filesystem__list_directory", status: "ok" },
    ]);
  });

  it("历史装载从 toolResult 消息的 nestedCalls 回填", () => {
    const entries = sessionEntriesReducer([], {
      type: "loadMessages",
      messages: [
        { role: "user", content: [{ type: "text", text: "看下目录" }] },
        assistantWithCodemode(),
        {
          role: "toolResult",
          toolCallId: "call-code",
          toolName: "codemode",
          content: [{ type: "text", text: "ok" }],
          nestedCalls: { calls: [NESTED] },
        } as unknown as PiChatMessage,
      ],
    });
    expect(findTool(entries, "call-code").nestedCalls).toEqual([
      { name: "mcp__filesystem__list_directory", status: "ok" },
    ]);
  });
});

/**
 * 扩展通知（docs/design/129 §8.4 D7）：`pi.sendMessage({customType:"bash-job"})` 产生
 * `role: "custom"` 的消息。它必须变成文档流里一条可回看的通知条目——
 * 否则用户只看到模型突然"自己"继续下一步，历史里查不到是哪个作业结束了。
 */
describe("extension custom messages (docs/design/129 D7)", () => {
  function apply(entries: SessionEntry[], event: PiAgentEvent): SessionEntry[] {
    return sessionEntriesReducer(entries, { type: "event", event });
  }

  const customMessage = {
    role: "custom",
    customType: "bash-job",
    display: true,
    content: [
      {
        type: "text",
        text: 'Bash job J-7 finished: exit 0 after 2h03m.\nCommand: curl -o isubs.tar.zst https://x\n\nRead the rest: tool_execution_inspect_output({ job: "J-7" }).',
      },
    ],
  } as unknown as PiChatMessage;

  it("live: message_start of a custom message becomes a custom entry, not an assistant one", () => {
    const entries = apply([], { type: "message_start", message: customMessage });
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry?.kind).toBe("custom");
    if (entry?.kind !== "custom") throw new Error("expected custom entry");
    expect(entry.customType).toBe("bash-job");
    expect(entry.text).toContain("Bash job J-7 finished");
  });

  it("live: message_end does not duplicate the entry message_start created", () => {
    let entries = apply([], { type: "message_start", message: customMessage });
    entries = apply(entries, { type: "message_end", message: customMessage });
    expect(entries.filter((entry) => entry.kind === "custom")).toHaveLength(1);
  });

  it("live: display:false messages stay out of the transcript", () => {
    const hidden = { ...customMessage, display: false } as unknown as PiChatMessage;
    expect(apply([], { type: "message_start", message: hidden })).toHaveLength(0);
  });

  it("history: a reopened session still shows past job notices", () => {
    const entries = sessionEntriesReducer([], {
      type: "loadMessages",
      messages: [
        { role: "user", content: [{ type: "text", text: "下载" }] },
        customMessage,
        { role: "assistant", content: [{ type: "text", text: "下载完成，继续下一步。" }] },
      ],
    });
    expect(entries.map((entry) => entry.kind)).toEqual(["user", "run", "custom", "assistant"]);
  });
});
