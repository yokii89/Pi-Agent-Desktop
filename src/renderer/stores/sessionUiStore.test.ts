import { expect, it, vi } from "vitest";
import { sessionUiStore } from "./sessionUiStore";

it("后台会话的配置警告只返回提示，不置等待标记，也不清除同会话的待答请求", () => {
  const sessionId = "background";
  const notice = {
    sessionId,
    type: "notice",
    id: "warning",
    payload: { level: "warning", message: "Warning: No models available." },
  } as const;
  const changed = vi.fn();
  const unsubscribe = sessionUiStore.subscribe(changed);
  try {
    expect(sessionUiStore.applyPush(notice)).toBe("notice");
    expect(sessionUiStore.hasPending(sessionId)).toBe(false);
    expect(changed).not.toHaveBeenCalled();
    sessionUiStore.applyPush({
      sessionId,
      type: "request",
      id: "confirm",
      payload: { method: "confirm", title: "Continue?" },
    });
    expect(sessionUiStore.applyPush(notice)).toBe("notice");
    expect(sessionUiStore.hasPending(sessionId)).toBe(true);
    expect(changed).toHaveBeenCalledOnce();
  } finally {
    unsubscribe();
    sessionUiStore.applyPush({
      sessionId,
      type: "settled",
      id: "confirm",
      payload: { reason: "session" },
    });
  }
});
