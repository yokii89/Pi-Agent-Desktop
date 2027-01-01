import assert from "node:assert/strict";
import { createHook } from "node:async_hooks";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { ContinuousVoiceController } from "../../src/main/voice/continuousVoice";
import { DictationController } from "../../src/main/voice/dictation";
import type { VoiceVadResult } from "../../src/main/voice/vadRuntime";
import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../src/shared/continuousVoice";

const instrument = process.env.PIDESK_VOICE_BENCH_ALLOCATIONS === "1";
const pcm = Array.from({ length: 32 }, (_, frame) =>
  Float32Array.from({ length: LIMIT.batchSamples }, (_, i) => Math.sin((frame * 31 + i) * 0.013)),
);
const noSpeech: VoiceVadResult = { speech: false, segments: [] };
const speech: VoiceVadResult = { speech: true, segments: [] };
const segment: VoiceVadResult = {
  speech: false,
  segments: [new Float32Array(16 * LIMIT.batchSamples)],
};
const wav = { mimeType: "audio/wav" as const, bytes: new Uint8Array(44) };

async function scenario(mode: "dictation" | "continuous", segmented: boolean, batches: number) {
  let vadCalls = 0;
  let written = 0;
  let removed = 0;
  let recognized = 0;
  let delivered = 0;
  let pending = 0;
  let timers = 0;
  let promises = 0;
  let updates = 0;
  const transcript = createHash("sha256");
  const audio = {
    write: async () => `part-${++written}`,
    read: async () => wav,
    remove: async () => {
      removed++;
    },
    dispose: async () => {},
  };
  const service = {
    reserveContinuous: () => ({ id: "capture" }),
    releaseContinuous: async () => {},
    begin: () => ({ id: "recognition" }),
    transcribe: async () => {
      recognized++;
      return "one complete expression";
    },
  };
  const vad = {
    start: async () => {},
    accept: async () => {
      const position = vadCalls++ % 32;
      return !segmented ? noSpeech : position < 16 ? speech : position === 16 ? segment : noSpeech;
    },
    flush: async () => noSpeech,
    stop: async () => {},
  };
  const common = { service, vad, audio: async () => audio, model: async () => "fixture.onnx" };
  const controller =
    mode === "dictation"
      ? new DictationController({
          ...common,
          changed: (_owner, update) => {
            updates++;
            pending = update.pending ?? 0;
            if (update.text) transcript.update(update.text);
          },
        })
      : new ContinuousVoiceController({
          ...common,
          bind: (sessionId) => ({ sessionId, token: {} }),
          current: () => true,
          context: () => ({ kind: "idle" }),
          submit: async (_binding, text) => {
            delivered++;
            transcript.update(text);
          },
          feedback: async () => {},
          interrupt: async () => {},
          changed: (snapshot) => {
            updates++;
            pending = snapshot.listening?.pending ?? 0;
          },
        });
  if (controller instanceof DictationController) await controller.start(17);
  else await controller.start(17, "benchmark-session");
  const hook = createHook({
    init(_id, type) {
      if (type === "Timeout") timers++;
      if (type === "PROMISE") promises++;
    },
  });
  global.gc?.();
  if (instrument) hook.enable();
  const cpu = process.cpuUsage();
  const started = performance.now();
  for (let sequence = 1; sequence <= batches; sequence++)
    await controller.batch(17, { id: "capture", sequence, samples: pcm[sequence % pcm.length] });
  if (controller instanceof DictationController) await controller.finish(17, "capture");
  else {
    controller.close();
    await controller.finishFor(17, "capture");
    await controller.dispose();
  }
  const elapsedMs = performance.now() - started;
  const consumed = process.cpuUsage(cpu);
  hook.disable();
  assert.equal(vadCalls, batches);
  assert.equal(written, removed);
  assert.equal(written, recognized);
  assert.equal(pending, 0);
  if (!segmented) assert.equal(recognized, 0);
  return {
    scenario: `${mode}-${segmented ? "segmented" : "silence"}`,
    audioSeconds: (batches * LIMIT.batchSamples) / LIMIT.sampleRate,
    batches,
    elapsedMs,
    cpuMs: (consumed.user + consumed.system) / 1000,
    timers,
    promises,
    outcome: {
      vadCalls,
      written,
      removed,
      recognized,
      delivered,
      pending,
      updates,
      transcript: transcript.digest("hex"),
    },
  };
}
const samples = [];
for (const [mode, segmented, batches] of [
  ["dictation", false, 22_500],
  ["continuous", false, 22_500],
  ["continuous", true, 3_744],
] as const) {
  await scenario(mode, segmented, 1024);
  samples.push(await scenario(mode, segmented, batches));
}
console.log(JSON.stringify({ samples }));
