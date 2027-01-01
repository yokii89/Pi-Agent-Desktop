import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VOICE_LIMITS } from "../../shared/voice";
import { encodeVoiceWav } from "../../shared/voiceWav";
import { OfflineVoiceRuntime, type SpeechProcess } from "./offlineRuntime";

class Process extends EventEmitter {
  postMessage = vi.fn<(value: unknown) => void>();
  kill = vi.fn(() => {
    queueMicrotask(() => this.emit("exit", 0));
    return true;
  });
}
const audio = encodeVoiceWav(new Float32Array(160));
const runtimes: OfflineVoiceRuntime[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const runtime of runtimes.splice(0)) await runtime.reset();
});
function setup() {
  const children: Process[] = [];
  const spawn = vi.fn(() => {
    const child = new Process();
    children.push(child);
    queueMicrotask(() => child.emit("message", { ready: true }));
    return child as unknown as SpeechProcess;
  });
  const runtime = new OfflineVoiceRuntime(spawn);
  runtimes.push(runtime);
  const run = (signal = new AbortController().signal) =>
    runtime.transcribe("whisper:small", "zh", process.cwd(), audio, signal);
  return { children, runtime, spawn, run };
}
async function reply(child: Process, text: string) {
  await vi.waitFor(() => expect(child.postMessage).toHaveBeenCalled());
  const request = child.postMessage.mock.calls.at(-1);
  if (!request) throw new Error("No speech request");
  const { id } = request[0] as { id: string };
  child.emit("message", { id, ok: true, text });
}
describe("isolated offline runtime", () => {
  it("starts lazily, reuses the warm worker and ignores unrelated replies", async () => {
    const { children, spawn, run } = setup();
    expect(spawn).not.toHaveBeenCalled();
    const first = run();
    await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalled());
    children[0].emit("message", { id: "stale", ok: true, text: "wrong" });
    await reply(children[0], "first");
    await expect(first).resolves.toBe("first");
    const second = run();
    await vi.waitFor(() => expect(children[0].postMessage).toHaveBeenCalledTimes(2));
    await reply(children[0], "second");
    await expect(second).resolves.toBe("second");
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("kills cancelled inference and waits for actual exit before another request", async () => {
    const { children, run } = setup();
    const controller = new AbortController();
    const first = run(controller.signal);
    const rejected = expect(first).rejects.toThrow("VOICE_CANCELLED");
    await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalled());
    children[0].kill.mockImplementation(() => true);
    controller.abort();
    await expect(run()).rejects.toThrow("VOICE_BUSY");
    const { id } = children[0].postMessage.mock.calls[0][0] as { id: string };
    children[0].emit("message", { id, ok: true, text: "late" });
    children[0].emit("exit", 0);
    await rejected;
    const next = run();
    await vi.waitFor(() => expect(children.length).toBe(2));
    await reply(children[1], "fresh");
    await expect(next).resolves.toBe("fresh");
  });

  it("reports crashes without retrying the recording", async () => {
    const { children, spawn, run } = setup();
    const pending = run();
    const rejected = expect(pending).rejects.toThrow("VOICE_ENGINE");
    await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalled());
    children[0].emit("exit", 1);
    await rejected;
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("releases an idle model", async () => {
    const { children, run } = setup();
    const pending = run();
    await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalled());
    vi.useFakeTimers();
    await reply(children[0], "done");
    await pending;
    await vi.advanceTimersByTimeAsync(VOICE_LIMITS.modelIdleMs);
    expect(children[0].kill).toHaveBeenCalledOnce();
  });

  it("releases the previous model process before switching architectures", async () => {
    const { children, run, runtime } = setup();
    const first = run();
    await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalled());
    await reply(children[0], "first");
    await first;
    const second = runtime.transcribe(
      "parakeet:v3",
      "en",
      process.cwd(),
      audio,
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(children[1]?.postMessage).toHaveBeenCalled());
    expect(children[0].kill).toHaveBeenCalledOnce();
    await reply(children[1], "second");
    await expect(second).resolves.toBe("second");
  });
});
