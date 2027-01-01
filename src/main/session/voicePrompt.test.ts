import { expect, it, vi } from "vitest";
import { runCommand } from "../../runtime/sessionCommands";

it.each([
  { isStreaming: true },
  { isCompacting: true },
  { isRetrying: true },
  { pendingMessageCount: 1 },
])("refuses a bound voice prompt when Runtime state became busy: %o", async (change) => {
  const prompt = vi.fn();
  const session = {
    isStreaming: false,
    isCompacting: false,
    isRetrying: false,
    pendingMessageCount: 0,
    prompt,
    ...change,
  };
  await expect(
    runCommand(
      session as unknown as Parameters<typeof runCommand>[0],
      { op: "prompt", message: "hello", requireIdle: true },
      vi.fn(),
    ),
  ).rejects.toThrow("VOICE_SESSION_BUSY");
  expect(prompt).not.toHaveBeenCalled();
});
it("sends an idle voice prompt without a streaming behavior, so SDK preflight races cannot enqueue it", async () => {
  const prompt = vi.fn(async () => {});
  const session = {
    isStreaming: false,
    isCompacting: false,
    isRetrying: false,
    pendingMessageCount: 0,
    prompt,
  };
  await runCommand(
    session as unknown as Parameters<typeof runCommand>[0],
    { op: "prompt", message: "hello", requireIdle: true },
    vi.fn(),
  );
  expect(prompt).toHaveBeenCalledWith(
    "hello",
    expect.objectContaining({ streamingBehavior: undefined }),
  );
});
