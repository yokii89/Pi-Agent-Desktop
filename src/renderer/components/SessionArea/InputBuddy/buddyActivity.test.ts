import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PiAgentEvent, SessionPushMessage } from "../../../../shared/ipc";
import { createBuddyActivityTracker } from "./buddyActivity";
import { BUDDY_FEEDBACK_MS, type BuddyFeedback, resolveBuddyFeedback } from "./buddyFeedback";

const SESSION = "sess_a";

function harness() {
  const emit = vi.fn<(feedback: BuddyFeedback | null) => void>();
  const tracker = createBuddyActivityTracker(SESSION, emit);
  const events = (...payload: PiAgentEvent[]): void =>
    tracker.handle({ sessionId: SESSION, type: "eventBatch", payload });
  return {
    ...tracker,
    emit,
    events,
    current: () => emit.mock.calls.at(-1)?.[0] ?? null,
  };
}

const start = { type: "agent_start" } as const;
const end = { type: "agent_end" } as const;
const tool = (toolCallId: string, toolName: string, parentToolCallId?: string): PiAgentEvent => ({
  type: "tool_execution_start",
  toolCallId,
  toolName,
  parentToolCallId,
});
const toolEnd = (toolCallId: string, isError = false): PiAgentEvent => ({
  type: "tool_execution_end",
  toolCallId,
  isError,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("伙伴运行反馈", () => {
  it.each([true, false])("投喂与开始事件的先后顺序不影响进食反馈（先开始=%s）", (startFirst) => {
    const buddy = harness();
    const prompt: PiAgentEvent = {
      type: "message_start",
      message: { role: "user", content: [{ type: "text", text: "hello" }] },
    };
    buddy.events(...(startFirst ? [start, prompt] : [prompt, start]));
    expect(buddy.current()).toEqual({ pose: "eating", status: "feeding" });
    vi.advanceTimersByTime(BUDDY_FEEDBACK_MS.feeding);
    expect(buddy.current()).toBeNull();
    buddy.dispose();
  });

  it("并行工具按调用身份结算，较早的工具结束不清掉后来的工具", () => {
    const buddy = harness();
    buddy.events(start, tool("read", "read"), tool("edit", "edit"));
    expect(buddy.current()).toEqual({ pose: "happy", status: "editing" });
    buddy.events(toolEnd("read"));
    expect(buddy.current()).toEqual({ pose: "happy", status: "editing" });
    buddy.events(toolEnd("edit"));
    expect(buddy.current()).toBeNull();
    buddy.dispose();
  });

  it("嵌套读取结束后回到父工具，父工具结束后再回到生成状态", () => {
    const buddy = harness();
    buddy.events(start, tool("script", "codemode"));
    expect(buddy.current()).toEqual({ pose: "thinking", status: "working" });
    buddy.events(tool("child", "read", "script"));
    expect(buddy.current()).toEqual({ pose: "eating", status: "reading" });
    buddy.events(toolEnd("child"));
    expect(buddy.current()).toEqual({ pose: "thinking", status: "working" });
    buddy.events(toolEnd("script"));
    expect(buddy.current()).toBeNull();
    buddy.dispose();
  });

  it.each(["grep", "git_diff", "web_search", "web_fetch"])("%s 使用查阅反馈", (name) => {
    const buddy = harness();
    buddy.events(tool("call", name));
    expect(buddy.current()).toEqual({ pose: "eating", status: "reading" });
    buddy.dispose();
  });

  it("单个工具失败短暂生气，计时结束回到尚在运行的工具", () => {
    const buddy = harness();
    buddy.events(start, tool("one", "bash"), tool("two", "read"), toolEnd("two", true));
    expect(buddy.current()).toEqual({ pose: "angry", status: "toolError" });
    vi.advanceTimersByTime(BUDDY_FEEDBACK_MS.toolError);
    expect(buddy.current()).toEqual({ pose: "thinking", status: "working" });
    buddy.events(toolEnd("one"), end);
    expect(buddy.current()).toEqual({ pose: "celebration", status: "success" });
    buddy.dispose();
  });

  it("开始新工具立即结束上一个工具的失败情绪", () => {
    const buddy = harness();
    buddy.events(start, tool("one", "read"), toolEnd("one", true));
    buddy.events(tool("two", "write"));
    expect(buddy.current()).toEqual({ pose: "happy", status: "editing" });
    vi.advanceTimersByTime(BUDDY_FEEDBACK_MS.toolError);
    expect(buddy.current()).toEqual({ pose: "happy", status: "editing" });
    buddy.dispose();
  });

  it("未知工具的结束不会制造失败表情", () => {
    const buddy = harness();
    buddy.events(toolEnd("missed-start", true));
    expect(buddy.emit).not.toHaveBeenCalled();
    buddy.dispose();
  });

  it("重试退避不庆祝，下一次开始清除等待表情和上一轮工具", () => {
    const buddy = harness();
    buddy.events(start, tool("old", "bash"), { type: "agent_end", willRetry: true });
    expect(buddy.current()).toBeNull();
    buddy.events({ type: "auto_retry_start", attempt: 1, maxAttempts: 3 });
    expect(buddy.current()).toEqual({ pose: "tilt", status: "retrying" });
    vi.advanceTimersByTime(60_000);
    expect(buddy.current()).toEqual({ pose: "tilt", status: "retrying" });
    buddy.events(start, { type: "auto_retry_end", success: true }, end);
    expect(buddy.current()).toEqual({ pose: "celebration", status: "success" });
    vi.advanceTimersByTime(BUDDY_FEEDBACK_MS.celebration);
    expect(buddy.current()).toBeNull();
    buddy.dispose();
  });

  it("重试等待中被中断只显示中断，残留失败原因不抢先报错", () => {
    const buddy = harness();
    buddy.events(
      start,
      { type: "message_end", message: { role: "assistant", content: [], stopReason: "error" } },
      { type: "agent_end", willRetry: true },
      { type: "auto_retry_start", attempt: 1, maxAttempts: 3 },
      { type: "auto_retry_end", success: false, finalError: "Retry cancelled" },
      { type: "agent_settled", aborted: true },
    );
    expect(buddy.current()).toEqual({ pose: "sad", status: "interrupted" });
    buddy.dispose();
  });

  it("同一批次只发布最终表情，settled 不重放已显示的完成反馈", () => {
    const buddy = harness();
    buddy.events(start, tool("one", "read"), toolEnd("one"), end);
    expect(buddy.emit).toHaveBeenCalledTimes(1);
    expect(buddy.current()).toEqual({ pose: "celebration", status: "success" });
    vi.advanceTimersByTime(1000);
    buddy.events({ type: "agent_settled" });
    expect(buddy.emit).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(BUDDY_FEEDBACK_MS.celebration - 1000);
    expect(buddy.current()).toBeNull();
    buddy.dispose();
  });

  it("流式文本和工具增量不重复发布，后台会话的启动/退出不影响当前表情", () => {
    const buddy = harness();
    buddy.events(start, tool("one", "read"));
    const count = buddy.emit.mock.calls.length;
    for (let index = 0; index < 100; index += 1) {
      buddy.events(
        {
          type: "message_update",
          assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "hello" },
        },
        { type: "tool_execution_update", toolCallId: "one", partialResult: "output" },
      );
    }
    const background: SessionPushMessage[] = [
      { sessionId: "sess_b", type: "event", payload: start },
      { sessionId: "sess_b", type: "exit", payload: 1 },
    ];
    for (const message of background) buddy.handle(message);
    expect(buddy.emit).toHaveBeenCalledTimes(count);
    expect(buddy.current()).toEqual({ pose: "eating", status: "reading" });
    buddy.dispose();
  });

  it("空闲退出静默，运行中退出清掉工具并显示头晕", () => {
    const buddy = harness();
    buddy.handle({ sessionId: SESSION, type: "exit", payload: 0 });
    expect(buddy.emit).not.toHaveBeenCalled();
    buddy.events(start, tool("one", "read"));
    buddy.handle({ sessionId: SESSION, type: "exit", payload: 1 });
    expect(buddy.current()).toEqual({ pose: "dizzy", status: "error" });
    vi.advanceTimersByTime(BUDDY_FEEDBACK_MS.error);
    expect(buddy.current()).toBeNull();
    buddy.dispose();
  });

  it("下一轮开始和压缩开始都清除过期终态反馈", () => {
    const buddy = harness();
    buddy.events(start, end, start);
    expect(buddy.current()).toBeNull();
    buddy.events(end, { type: "compaction_start" });
    expect(buddy.current()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    buddy.dispose();
  });

  it("切回会话恢复在途工具与重试，不补播后台发生的完成情绪", () => {
    const buddy = harness();
    buddy.events(start, tool("one", "read"));
    buddy.setActive(false);
    buddy.events(tool("two", "edit"));
    expect(buddy.emit).toHaveBeenCalledTimes(1);
    expect(buddy.setActive(true)).toEqual({ pose: "happy", status: "editing" });
    buddy.events({ type: "tool_execution_update", toolCallId: "two" });
    expect(buddy.emit).toHaveBeenCalledTimes(1);
    buddy.setActive(false);
    buddy.events(toolEnd("one"), toolEnd("two"), end);
    expect(buddy.isIdle()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(buddy.setActive(true)).toBeNull();
    buddy.events(start, { type: "auto_retry_start", attempt: 1, maxAttempts: 3 });
    buddy.setActive(false);
    expect(buddy.isIdle()).toBe(false);
    expect(buddy.setActive(true)).toEqual({ pose: "tilt", status: "retrying" });
    buddy.dispose();
  });

  it("切离会话立即清除一次性表情及计时器，回到会话时保留运行身份", () => {
    const buddy = harness();
    buddy.events(start, tool("one", "read"), toolEnd("one", true));
    expect(vi.getTimerCount()).toBe(1);
    buddy.setActive(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(buddy.setActive(true)).toBeNull();
    buddy.events(end);
    expect(buddy.current()).toEqual({ pose: "celebration", status: "success" });
    buddy.dispose();
  });

  it("切换或卸载清除定时器，旧 tracker 的迟到事件不得再次发布", () => {
    const previous = harness();
    previous.events(start, end);
    previous.dispose();
    const next = harness();
    next.events(start, tool("new", "write"));
    previous.events(start, end);
    vi.runAllTimers();
    expect(previous.emit).toHaveBeenCalledTimes(1);
    expect(next.current()).toEqual({ pose: "happy", status: "editing" });
    expect(vi.getTimerCount()).toBe(0);
    next.dispose();
  });
});

const idleContext = {
  running: false,
  switching: false,
  alert: false,
  compacting: false,
  preparing: false,
  mood: null,
  interaction: { pose: "happy", status: null },
  poke: null,
  rest: "awake",
} as const;

describe("伙伴反馈优先级", () => {
  it("待作答高于切换和压缩，点击彩蛋不能替换这些状态", () => {
    const context = {
      ...idleContext,
      alert: true,
      switching: true,
      compacting: true,
      poke: "wave",
    } as const;
    expect(resolveBuddyFeedback(context)).toEqual({ pose: "alert", status: "alert" });
    expect(resolveBuddyFeedback({ ...context, alert: false })).toEqual({
      pose: "tilt",
      status: "switching",
    });
    expect(resolveBuddyFeedback({ ...context, alert: false, switching: false })).toEqual({
      pose: "eating",
      status: "compacting",
    });
  });

  it("写草稿和空闲计时不能掩盖生成、工具或准备附件", () => {
    expect(resolveBuddyFeedback({ ...idleContext, running: true, rest: "asleep" })).toEqual({
      pose: "thinking",
      status: "running",
    });
    expect(
      resolveBuddyFeedback({
        ...idleContext,
        running: true,
        mood: { pose: "eating", status: "reading" },
      }),
    ).toEqual({ pose: "eating", status: "reading" });
    expect(resolveBuddyFeedback({ ...idleContext, preparing: true })).toEqual({
      pose: "eating",
      status: "preparing",
    });
    expect(resolveBuddyFeedback(idleContext)).toEqual({ pose: "happy", status: null });
  });

  it("空闲从委屈到睡眠；显式点击只替换姿态，运行状态标签仍然准确", () => {
    const context = { ...idleContext, interaction: null };
    expect(resolveBuddyFeedback({ ...context, rest: "lonely" })).toEqual({
      pose: "sad",
      status: null,
    });
    expect(resolveBuddyFeedback({ ...context, rest: "asleep" })).toEqual({
      pose: "sleep",
      status: null,
    });
    expect(resolveBuddyFeedback({ ...context, running: true, poke: "wave" })).toEqual({
      pose: "wave",
      status: "running",
    });
  });
});
