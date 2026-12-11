import { describe, expect, it, vi } from "vitest";
import { ComposerSendPreparation } from "./composerSendPreparation";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("composer send preparation", () => {
  it.each(["draft edit", "session switch", "page switch", "new blocker", "unmount"])(
    "retains the draft when %s happens during decoding",
    async () => {
      const gate = new ComposerSendPreparation();
      const decoding = deferred<string>();
      let current = true;
      const commit = vi.fn();
      const pending = gate.run(
        () => current,
        () => decoding.promise,
        commit,
      );
      current = false;
      decoding.resolve("image");
      await pending;
      expect(commit).not.toHaveBeenCalled();
    },
  );

  it("serializes decoding and submission, then permits a fresh retry", async () => {
    const gate = new ComposerSendPreparation();
    const decoding = deferred<string>();
    const sending = deferred<void>();
    const commit = vi.fn(() => sending.promise);
    const duplicatePrepare = vi.fn(async () => "duplicate");
    const pending = gate.run(
      () => true,
      () => decoding.promise,
      commit,
    );
    await gate.run(() => true, duplicatePrepare, commit);
    decoding.resolve("image");
    await Promise.resolve();
    await gate.run(() => true, duplicatePrepare, commit);
    expect(duplicatePrepare).not.toHaveBeenCalled();
    sending.resolve();
    await pending;
    await gate.run(
      () => true,
      async () => "retry",
      async () => {},
    );
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("releases the lock when preparation throws without committing", async () => {
    const gate = new ComposerSendPreparation();
    const commit = vi.fn();
    await expect(
      gate.run(
        () => true,
        async () => {
          throw new Error("decode");
        },
        commit,
      ),
    ).rejects.toThrow("decode");
    expect(commit).not.toHaveBeenCalled();
    await gate.run(
      () => true,
      async () => "retry",
      commit,
    );
    expect(commit).toHaveBeenCalledWith("retry");
  });
});
