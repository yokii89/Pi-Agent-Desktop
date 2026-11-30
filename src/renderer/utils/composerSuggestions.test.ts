import { describe, expect, it, vi } from "vitest";
import { ComposerSuggestions } from "./composerSuggestions";

function requestOf<T>(suggestions: ComposerSuggestions<T>) {
  const request = suggestions.getSnapshot().request;
  if (!request) throw new Error("Expected an active query");
  return request;
}

/** 与 TaskInput 的 Enter 契约一致：只有面板明确交还输入时才允许发送。 */
function pressEnter<T>(
  suggestions: ComposerSuggestions<T>,
  send: () => void,
  pick: (item: T) => void,
) {
  const result = suggestions.enter();
  if (!result.handled) send();
  else if (result.item !== undefined) pick(result.item);
}

describe("composer suggestion query lifecycle", () => {
  it("isolates the 16-row @ results while @a is loading and never sends on selection Enter", () => {
    const suggestions = new ComposerSuggestions<string>();
    const send = vi.fn();
    const pick = vi.fn();
    suggestions.open({ kind: "file", query: "" });
    const initial = requestOf(suggestions);
    suggestions.resolve(
      initial,
      Array.from({ length: 16 }, (_, i) => `old-${i}`),
    );
    suggestions.select(9);
    expect(suggestions.enter()).toEqual({ handled: true, item: "old-9" });

    suggestions.open({ kind: "file", query: "a" });
    const current = requestOf(suggestions);
    expect(suggestions.getSnapshot()).toMatchObject({ items: [], loading: true, index: 0 });
    expect(suggestions.contains("old-9")).toBe(false);
    for (let i = 0; i < 10; i += 1) expect(suggestions.move(1)).toBe(true);
    pressEnter(suggestions, send, pick);
    expect(send).not.toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();
    expect(suggestions.resolve(initial, ["late old result"])).toBe(false);
    expect(suggestions.getSnapshot().loading).toBe(true);
    suggestions.resolve(current, ["a-match"]);
    pressEnter(suggestions, send, pick);
    expect(pick).toHaveBeenCalledExactlyOnceWith("a-match");
    expect(send).not.toHaveBeenCalled();
  });

  it("clamps selection when the current result set shrinks before Enter", () => {
    const suggestions = new ComposerSuggestions<string>();
    suggestions.open({ kind: "slash", query: "a" });
    const request = requestOf(suggestions);
    suggestions.resolve(
      request,
      Array.from({ length: 16 }, (_, i) => `command-${i}`),
      true,
    );
    suggestions.select(10);
    suggestions.resolve(request, ["only-command"]);
    const send = vi.fn();
    const pick = vi.fn();
    pressEnter(suggestions, send, pick);
    expect(pick).toHaveBeenCalledExactlyOnceWith("only-command");
    expect(send).not.toHaveBeenCalled();
    expect(suggestions.getSnapshot()).toMatchObject({ index: 0, loading: false });
  });

  it.each(["file", "slash"] as const)(
    "consumes loading and empty-result Enter for %s until Escape closes the query",
    (kind) => {
      const suggestions = new ComposerSuggestions<string>();
      const send = vi.fn();
      const pick = vi.fn();
      suggestions.open({ kind, query: "no-match" });
      pressEnter(suggestions, send, pick);
      suggestions.resolve(requestOf(suggestions), []);
      pressEnter(suggestions, send, pick);
      expect(suggestions.move(-1)).toBe(true);
      expect(send).not.toHaveBeenCalled();
      expect(pick).not.toHaveBeenCalled();
      suggestions.close();
      pressEnter(suggestions, send, pick);
      expect(send).toHaveBeenCalledTimes(1);
      expect(suggestions.move(1)).toBe(false);
    },
  );

  it("invalidates delayed responses immediately on close while retaining display rows for exit", async () => {
    const suggestions = new ComposerSuggestions<string>();
    suggestions.open({ kind: "file", query: "a" });
    const request = requestOf(suggestions);
    suggestions.resolve(request, ["displayed"], true);
    let finish!: (items: string[]) => void;
    const delayed = new Promise<string[]>((resolve) => {
      finish = resolve;
    }).then((items) => suggestions.resolve(request, items));
    suggestions.close();
    expect(suggestions.getSnapshot()).toMatchObject({
      query: { kind: "file", query: "a" },
      request: null,
      items: ["displayed"],
      loading: false,
    });
    expect(suggestions.contains("displayed")).toBe(false);
    finish(["late"]);
    expect(await delayed).toBe(false);
    suggestions.clear();
    expect(suggestions.getSnapshot().query).toBeNull();
  });

  it("does not reuse a response when the same token is reopened or its kind changes", () => {
    const suggestions = new ComposerSuggestions<string>();
    suggestions.open({ kind: "file", query: "a" });
    const first = requestOf(suggestions);
    suggestions.close();
    suggestions.open({ kind: "file", query: "a" });
    const reopened = requestOf(suggestions);
    expect(reopened).not.toBe(first);
    expect(suggestions.resolve(first, ["stale"])).toBe(false);
    suggestions.open({ kind: "slash", query: "a" });
    const slash = requestOf(suggestions);
    expect(suggestions.resolve(reopened, ["file"])).toBe(false);
    suggestions.resolve(slash, ["slash"]);
    expect(suggestions.enter()).toEqual({ handled: true, item: "slash" });
  });

  it("isolates response identities across draft/workspace lifecycles and disposal", () => {
    const oldScope = new ComposerSuggestions<string>();
    oldScope.open({ kind: "file", query: "" });
    const previous = requestOf(oldScope);
    oldScope.clear();
    const nextScope = new ComposerSuggestions<string>();
    nextScope.open({ kind: "file", query: "" });
    expect(oldScope.resolve(previous, ["old workspace"])).toBe(false);
    expect(nextScope.resolve(previous, ["old workspace"])).toBe(false);
    expect(nextScope.getSnapshot()).toMatchObject({ items: [], loading: true });
    nextScope.resolve(requestOf(nextScope), ["current workspace"]);
    expect(nextScope.enter()).toEqual({ handled: true, item: "current workspace" });
  });

  it("preserves selection and request identity on repeated caret reports of the same token", () => {
    const suggestions = new ComposerSuggestions<string>();
    const listener = vi.fn();
    const unsubscribe = suggestions.subscribe(listener);
    suggestions.open({ kind: "file", query: "" });
    suggestions.resolve(requestOf(suggestions), ["first", "second", "third"]);
    suggestions.move(-1);
    const before = suggestions.getSnapshot();
    const notifications = listener.mock.calls.length;
    suggestions.open({ kind: "file", query: "" });
    expect(suggestions.getSnapshot()).toBe(before);
    expect(suggestions.enter()).toEqual({ handled: true, item: "third" });
    expect(listener).toHaveBeenCalledTimes(notifications);
    unsubscribe();
    suggestions.clear();
    expect(listener).toHaveBeenCalledTimes(notifications);
  });
});
