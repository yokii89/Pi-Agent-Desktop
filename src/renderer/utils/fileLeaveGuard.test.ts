import { describe, expect, it, vi } from "vitest";
import { createFileLeaveGuard } from "./fileLeaveGuard";

function setup(dirty = true) {
  const state = { dirty };
  const prompt = vi.fn();
  const discard = vi.fn(() => {
    state.dirty = false;
  });
  const guard = createFileLeaveGuard({
    hasUnsavedDraft: () => state.dirty,
    discardDraft: discard,
    onPrompt: prompt,
  });
  return { state, prompt, discard, guard };
}

describe("file leave guard", () => {
  it("reads current editor dirtiness for every independent request", () => {
    const { guard, state, prompt } = setup(false);
    const first = vi.fn();
    const second = vi.fn();
    expect(guard.request(first)).toBe(true);
    state.dirty = true;
    expect(guard.request(second)).toBe(false);
    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
    expect(prompt).toHaveBeenLastCalledWith(true);
  });

  it("keeps the first pending action when commands are repeated", () => {
    const { guard, discard } = setup();
    const close = vi.fn();
    const search = vi.fn();
    guard.request(close);
    guard.request(search);
    guard.discard();
    guard.discard();
    expect(discard).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(search).not.toHaveBeenCalled();
  });

  it("cancel preserves the draft and does not replay an old action", () => {
    const { guard, discard, state } = setup();
    const action = vi.fn();
    guard.request(action);
    guard.cancel();
    guard.discard();
    expect(state.dirty).toBe(true);
    expect(discard).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
    expect(guard.request(action)).toBe(false);
  });

  it("waits for a successful save before continuing exactly once", async () => {
    const { guard, state } = setup();
    const action = vi.fn();
    const unexpected = vi.fn();
    let finish: (saved: boolean) => void = () => {};
    const save = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    guard.request(action);
    const saving = guard.save(save);
    expect(guard.request(unexpected)).toBe(false);
    await guard.save(save);
    expect(action).not.toHaveBeenCalled();
    state.dirty = false;
    finish(true);
    await saving;
    expect(save).toHaveBeenCalledOnce();
    expect(action).toHaveBeenCalledOnce();
    expect(unexpected).not.toHaveBeenCalled();
  });

  it("save failure cancels navigation", async () => {
    const { guard, state } = setup();
    const action = vi.fn();
    guard.request(action);
    await guard.save(async () => false);
    guard.discard();
    expect(action).not.toHaveBeenCalled();
    expect(state.dirty).toBe(true);
  });

  it("keeps the original leave action through conflict and continues once after overwrite", async () => {
    const { guard, state, prompt } = setup();
    const action = vi.fn();
    const repeatedNavigation = vi.fn();
    guard.request(action);

    await guard.save(async () => "conflict");
    expect(guard.isPending()).toBe(true);
    expect(guard.request(repeatedNavigation)).toBe(false);

    await guard.save(async () => {
      state.dirty = false;
      return true;
    });
    expect(action).toHaveBeenCalledOnce();
    expect(repeatedNavigation).not.toHaveBeenCalled();
    expect(guard.isPending()).toBe(false);
    expect(prompt).toHaveBeenLastCalledWith(false);
  });

  it.each(["cancel", "reload"] as const)(
    "cancelling conflict resolution by %s does not continue the leave action",
    async (resolution) => {
      const { guard, state } = setup();
      const action = vi.fn();
      guard.request(action);
      await guard.save(async () => "conflict");
      if (resolution === "reload") state.dirty = false;
      guard.cancel();
      // Neither a later save nor discard may replay the abandoned navigation.
      await guard.save(async () => true);
      guard.discard();
      expect(action).not.toHaveBeenCalled();
      expect(guard.isPending()).toBe(false);
    },
  );

  it("clears a rejected save and allows a fresh request to retry", async () => {
    const { guard, state } = setup();
    const abandoned = vi.fn();
    const retry = vi.fn();
    const error = new Error("disk unavailable");
    guard.request(abandoned);
    await expect(
      guard.save(async () => {
        throw error;
      }),
    ).rejects.toBe(error);
    expect(guard.request(retry)).toBe(false);
    await guard.save(async () => {
      state.dirty = false;
      return true;
    });
    expect(abandoned).not.toHaveBeenCalled();
    expect(retry).toHaveBeenCalledOnce();
  });

  it("requires another decision when the draft changes during saving", async () => {
    const { guard, prompt } = setup();
    const action = vi.fn();
    guard.request(action);
    await guard.save(async () => true);
    expect(action).not.toHaveBeenCalled();
    expect(prompt).toHaveBeenLastCalledWith(true);
    guard.discard();
    expect(action).toHaveBeenCalledOnce();
  });

  it("a cancelled or disposed request ignores late save completion", async () => {
    const { guard, state } = setup();
    const action = vi.fn();
    let finish: (saved: boolean) => void = () => {};
    guard.request(action);
    const saving = guard.save(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    guard.cancel();
    state.dirty = false;
    finish(true);
    await saving;
    expect(action).not.toHaveBeenCalled();
  });

  it("discard finishes editing before nested guarded navigation", () => {
    const { guard } = setup();
    const action = vi.fn();
    guard.request(() => guard.request(action));
    guard.discard();
    expect(action).toHaveBeenCalledOnce();
  });
});
