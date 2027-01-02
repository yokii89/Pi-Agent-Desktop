import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VOICE_LIMITS, type VoiceModelId } from "../../shared/voice";
import { encodeVoiceWav } from "../../shared/voiceWav";
import { cudaCompletionMarker } from "./cudaGuard";
import { OfflineVoiceRuntime, type SpeechProcess } from "./offlineRuntime";

class Process extends EventEmitter {
  stderr = new PassThrough();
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
function setup(
  model: VoiceModelId = "whisper:small",
  options: ConstructorParameters<typeof OfflineVoiceRuntime>[1] = { requireCuda: true },
  initialization: "ready" | "fallback" | "pending" = "ready",
) {
  const children: Process[] = [];
  const spawn = vi.fn((_model: VoiceModelId, _directory: string, _cpuFallback?: true) => {
    const child = new Process();
    children.push(child);
    child.postMessage.mockImplementation((value: unknown) => {
      const request = value as { id: string; initialize?: true };
      if (!request.initialize || initialization === "pending") return;
      queueMicrotask(() => {
        if (initialization === "fallback")
          child.stderr.write("Failed to enable CUDA. Fallback to cpu\n");
        child.emit("message", { id: request.id, ok: true, text: "" });
        child.stderr.write(`\n${cudaCompletionMarker(request.id)}\n`);
      });
    });
    queueMicrotask(() => child.emit("message", { ready: true }));
    return child as unknown as SpeechProcess;
  });
  const runtime = new OfflineVoiceRuntime(spawn, options);
  runtimes.push(runtime);
  const run = (signal = new AbortController().signal) =>
    runtime.transcribe(model, "zh", process.cwd(), audio, signal);
  return { children, runtime, spawn, run };
}
async function reply(child: Process, text: string) {
  await vi.waitFor(() => expect(child.postMessage.mock.calls.at(-1)?.[0]).toHaveProperty("audio"));
  const request = child.postMessage.mock.calls.at(-1);
  if (!request) throw new Error("No speech request");
  const { id } = request[0] as { id: string };
  child.emit("message", { id, ok: true, text });
  return id;
}
describe("isolated offline runtime", () => {
  it("waits for the GPU native log boundary before accepting a successful IPC reply", async () => {
    const { children, run, spawn } = setup("whisper:small-cuda");
    const first = run();
    let settled = false;
    void first.then(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalled());
    const id = await reply(children[0], "GPU text");
    await Promise.resolve();
    expect(settled).toBe(false);
    children[0].stderr.write(`\n${cudaCompletionMarker(id)}\n`);
    await expect(first).resolves.toBe("GPU text");
    expect(spawn).toHaveBeenCalledWith("whisper:small-cuda", process.cwd());
    const second = run();
    await vi.waitFor(() => expect(children[0].postMessage).toHaveBeenCalledTimes(3));
    const request = children[0].postMessage.mock.calls[2][0] as { id: string };
    children[0].stderr.write(`\n${cudaCompletionMarker(request.id)}\n`);
    await reply(children[0], "warm");
    await expect(second).resolves.toBe("warm");
    expect(spawn).toHaveBeenCalledOnce();
  });

  it("rejects silent CPU fallback even when its log arrives after the GPU IPC reply", async () => {
    const { children, run, spawn } = setup("whisper:small-cuda");
    const pending = run();
    const rejected = expect(pending).rejects.toThrow("VOICE_GPU");
    await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalled());
    const id = await reply(children[0], "a CPU result");
    children[0].stderr.write("Failed to enable CUDA: missing DLL. Fall");
    children[0].stderr.write(`back to cpu\n${cudaCompletionMarker(id)}\n`);
    await rejected;
    expect(children[0].kill).toHaveBeenCalledOnce();
    expect(spawn).toHaveBeenCalledOnce();
  });

  it("reports a GPU worker crash without retrying on the CPU", async () => {
    const { children, run, spawn } = setup("whisper:small-cuda");
    const pending = run();
    const rejected = expect(pending).rejects.toThrow("VOICE_GPU");
    await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalled());
    children[0].emit("exit", 1);
    await rejected;
    expect(spawn).toHaveBeenCalledOnce();
  });

  it("does not decode audio until CUDA initialization logs and acknowledgement both arrive", async () => {
    const { children, run } = setup("whisper:small-cuda", { requireCuda: true }, "pending");
    const pending = run();
    await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalledOnce());
    const request = children[0].postMessage.mock.calls[0][0] as { id: string; initialize: true };
    expect(request).toHaveProperty("initialize", true);
    expect(request).not.toHaveProperty("audio");
    children[0].emit("message", { id: request.id, ok: true, text: "" });
    await Promise.resolve();
    expect(children[0].postMessage).toHaveBeenCalledOnce();
    children[0].stderr.write(`\n${cudaCompletionMarker(request.id)}\n`);
    const id = await reply(children[0], "GPU");
    children[0].stderr.write(`\n${cudaCompletionMarker(id)}\n`);
    await expect(pending).resolves.toBe("GPU");
  });

  it("falls back only after the failed GPU initialization process exits and reuses a CPU worker", async () => {
    const onCpuFallback = vi.fn();
    const { children, run, spawn, runtime } = setup(
      "whisper:small-cuda",
      { onCpuFallback },
      "pending",
    );
    const pending = run();
    await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalledOnce());
    // Keep the failed native process alive to check that retirement blocks CPU startup.
    children[0].kill.mockImplementation(() => true);
    const initialization = children[0].postMessage.mock.calls[0][0] as { id: string };
    children[0].emit("message", { id: initialization.id, ok: true, text: "" });
    children[0].stderr.write(
      `Failed to enable CUDA. Fallback to cpu\n${cudaCompletionMarker(initialization.id)}\n`,
    );
    await vi.waitFor(() => expect(children[0].kill).toHaveBeenCalledOnce());
    expect(spawn).toHaveBeenCalledOnce();
    expect(onCpuFallback).not.toHaveBeenCalled();
    children[0].emit("exit", 0);
    await vi.waitFor(() => expect(children[1]?.postMessage).toHaveBeenCalledOnce());
    expect(spawn).toHaveBeenLastCalledWith("whisper:small-cuda", process.cwd(), true);
    await reply(children[1], "CPU text");
    await expect(pending).resolves.toBe("CPU text");
    expect(onCpuFallback).toHaveBeenCalledOnce();
    expect(onCpuFallback.mock.calls[0][0]).toMatch(/^[a-f0-9-]{36}$/);
    const second = run();
    await vi.waitFor(() => expect(children[1].postMessage).toHaveBeenCalledTimes(2));
    await reply(children[1], "warm CPU");
    await expect(second).resolves.toBe("warm CPU");
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(onCpuFallback.mock.calls[1][0]).toBe(onCpuFallback.mock.calls[0][0]);
    await runtime.reset();
    const third = run();
    await vi.waitFor(() => expect(children[2]?.postMessage).toHaveBeenCalledOnce());
    expect(spawn).toHaveBeenLastCalledWith("whisper:small-cuda", process.cwd());
    const nextInitialization = children[2].postMessage.mock.calls[0][0] as { id: string };
    children[2].emit("message", { id: nextInitialization.id, ok: true, text: "" });
    children[2].stderr.write(`\n${cudaCompletionMarker(nextInitialization.id)}\n`);
    const id = await reply(children[2], "GPU restored");
    children[2].stderr.write(`\n${cudaCompletionMarker(id)}\n`);
    await expect(third).resolves.toBe("GPU restored");
    expect(onCpuFallback).toHaveBeenCalledTimes(2);
  });

  it("does not fall back when inference crashes after successful CUDA initialization", async () => {
    const onCpuFallback = vi.fn();
    const { children, run, spawn } = setup("whisper:small-cuda", { onCpuFallback });
    const pending = run();
    const rejected = expect(pending).rejects.toThrow("VOICE_GPU");
    await vi.waitFor(() =>
      expect(children[0]?.postMessage.mock.calls.at(-1)?.[0]).toHaveProperty("audio"),
    );
    children[0].emit("exit", 1);
    await rejected;
    expect(spawn).toHaveBeenCalledOnce();
    expect(onCpuFallback).not.toHaveBeenCalled();
  });

  it("does not start CPU inference after cancellation during CUDA initialization", async () => {
    const onCpuFallback = vi.fn();
    const { children, run, spawn } = setup("whisper:small-cuda", { onCpuFallback }, "pending");
    const controller = new AbortController();
    const pending = run(controller.signal);
    const rejected = expect(pending).rejects.toThrow("VOICE_CANCELLED");
    await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalledOnce());
    controller.abort();
    await rejected;
    expect(spawn).toHaveBeenCalledOnce();
    expect(onCpuFallback).not.toHaveBeenCalled();
  });

  it("does not start CPU inference when GPU process startup times out", async () => {
    vi.useFakeTimers();
    const child = new Process();
    const spawn = vi.fn(() => child as unknown as SpeechProcess);
    const onCpuFallback = vi.fn();
    const runtime = new OfflineVoiceRuntime(spawn, { onCpuFallback });
    runtimes.push(runtime);
    const pending = runtime.transcribe(
      "whisper:small-cuda",
      "zh",
      process.cwd(),
      audio,
      new AbortController().signal,
    );
    const rejected = expect(pending).rejects.toThrow("VOICE_TIMEOUT");
    await vi.advanceTimersByTimeAsync(15_000);
    await rejected;
    expect(spawn).toHaveBeenCalledOnce();
    expect(child.kill).toHaveBeenCalledOnce();
    expect(onCpuFallback).not.toHaveBeenCalled();
  });

  it("reports a CPU fallback failure without repeatedly starting either engine", async () => {
    const { children, run, spawn } = setup("whisper:small-cuda", {}, "fallback");
    const pending = run();
    const rejected = expect(pending).rejects.toThrow("VOICE_ENGINE");
    await vi.waitFor(() => expect(children[1]?.postMessage).toHaveBeenCalledOnce());
    children[1].emit("exit", 1);
    await rejected;
    expect(spawn).toHaveBeenCalledTimes(2);
  });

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
