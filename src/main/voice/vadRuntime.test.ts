import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import type { SpeechProcess } from "./offlineRuntime";
import { VoiceVadRuntime } from "./vadRuntime";

class Process extends EventEmitter {
  postMessage = vi.fn<(value: unknown) => void>();
  kill = vi.fn(() => {
    queueMicrotask(() => this.emit("exit", 0));
    return true;
  });
}
const runtimes: VoiceVadRuntime[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const runtime of runtimes.splice(0)) await runtime.stop();
});
async function fixture() {
  const children: Process[] = [];
  const spawn = vi.fn(() => {
    const child = new Process();
    children.push(child);
    return child as unknown as SpeechProcess;
  });
  const runtime = new VoiceVadRuntime(spawn);
  runtimes.push(runtime);
  const ready = runtime.start("pinned.onnx");
  await vi.waitFor(() => expect(children[0]?.postMessage).toHaveBeenCalled());
  const reply = (child: Process, extra = {}) => {
    const call = child.postMessage.mock.calls.at(-1);
    if (!call) throw new Error("Missing VAD request");
    const { sequence } = call[0] as { sequence: number };
    child.emit("message", {
      sequence,
      ok: true,
      speech: false,
      segments: [],
      ranges: [],
      ...extra,
    });
  };
  reply(children[0]);
  await ready;
  return { runtime, children, spawn, reply };
}
it("correlates VAD replies and rejects malformed native segments without retry", async () => {
  const f = await fixture();
  const batch = f.runtime.accept(new Float32Array(2560));
  f.children[0].emit("message", { sequence: -1, ok: true, speech: true, segments: [] });
  await expect(f.runtime.accept(new Float32Array(2560))).rejects.toThrow("VOICE_VAD");
  f.reply(f.children[0], { segments: [new Float32Array(400001)] });
  await expect(batch).rejects.toThrow("VOICE_VAD");
  expect(f.spawn).toHaveBeenCalledOnce();
});
it("cancels pending VAD and waits for its process exit before starting a new detector", async () => {
  const f = await fixture();
  const pending = f.runtime.accept(new Float32Array(2560));
  const rejected = expect(pending).rejects.toThrow("VOICE_CANCELLED");
  f.children[0].kill.mockImplementation(() => true);
  const stopping = f.runtime.stop();
  const starting = f.runtime.start("next.onnx");
  await Promise.resolve();
  expect(f.spawn).toHaveBeenCalledOnce();
  f.reply(f.children[0], { segments: [new Float32Array(8000)] });
  f.children[0].emit("exit", 0);
  await stopping;
  await rejected;
  await vi.waitFor(() => expect(f.children[1]?.postMessage).toHaveBeenCalled());
  f.reply(f.children[1]);
  await starting;
});
it("does not spawn a native detector after its startup has been cancelled", async () => {
  const spawn = vi.fn();
  const runtime = new VoiceVadRuntime(spawn);
  runtimes.push(runtime);
  const abort = new AbortController();
  const starting = runtime.start("pinned.onnx", abort.signal);
  abort.abort();
  await expect(starting).rejects.toThrow();
  expect(spawn).not.toHaveBeenCalled();
});
