import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { utilityProcess } from "electron";

/** Real bundled detector, isolated native process and self-authored synthesized speech only. */
export async function checkContinuousVad(root: string, fixtureRoot: string): Promise<string[]> {
  const load = (name: string) => require(path.join(root, "dist", name));
  const { VoiceVadRuntime }: typeof import("../../src/main/voice/vadRuntime") = load(
    "main/voice/vadRuntime.js",
  );
  const { ensureVoiceVadModel }: typeof import("../../src/main/voice/vadModel") =
    load("main/voice/vadModel.js");
  const { CONTINUOUS_VOICE_LIMITS: limit }: typeof import("../../src/shared/continuousVoice") =
    load("shared/continuousVoice.js");
  const model = await ensureVoiceVadModel(root);
  const vad = new VoiceVadRuntime(() =>
    utilityProcess.fork(path.join(root, "dist/main/voice/vadWorker.js"), [], {
      stdio: "ignore",
      serviceName: "Continuous speech verification",
    }),
  );
  const wav = async (name: string) => {
    const bytes = await readFile(path.join(fixtureRoot, name));
    let samples: Float32Array | undefined;
    for (let offset = 12; offset + 8 <= bytes.length; ) {
      const size = bytes.readUInt32LE(offset + 4);
      if (bytes.toString("ascii", offset, offset + 4) === "data")
        samples = Float32Array.from(
          { length: size / 2 },
          (_, i) => bytes.readInt16LE(offset + 8 + i * 2) / 32768,
        );
      offset += 8 + size + (size % 2);
    }
    assert.ok(samples);
    return samples;
  };
  const silence = (seconds: number) => new Float32Array(Math.round(seconds * limit.sampleRate));
  const join = (...parts: Float32Array[]) => {
    const output = new Float32Array(parts.reduce((count, part) => count + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      output.set(part, offset);
      offset += part.length;
    }
    return output;
  };
  const results: string[] = [];
  const run = async (name: string, samples: Float32Array, expected: number) => {
    await vad.start(model);
    const segments: Float32Array[] = [];
    for (let offset = 0; offset < samples.length; offset += limit.batchSamples) {
      const batch = new Float32Array(limit.batchSamples);
      batch.set(samples.subarray(offset, offset + batch.length));
      segments.push(...(await vad.accept(batch)).segments);
    }
    await vad.stop();
    assert.equal(segments.length, expected, `${name}: expected ${expected} finalized segments`);
    results.push(
      `${name}: ${segments.length} finalized segments, lengths=${segments.map((s) => (s.length / limit.sampleRate).toFixed(2)).join(",")} s: PASS`,
    );
    return segments;
  };
  try {
    const short = await wav("short.wav");
    let last = short.length - 1;
    while (last > 0 && Math.abs(short[last]) <= 0.015) last--;
    const voiced = short.subarray(
      short.findIndex((v) => Math.abs(v) > 0.015),
      last + 1,
    );
    await run("VAD digital silence", silence(5), 0);
    await run("VAD short utterance", join(silence(0.5), short, silence(1.5)), 1);
    await run(
      "VAD 350ms mid-sentence pause",
      join(silence(0.5), await wav("pause.wav"), silence(1.5)),
      1,
    );
    await run(
      "VAD two successive utterances",
      join(silence(0.5), short, silence(1.5), short, silence(1.5)),
      2,
    );
    let seed = 7;
    const noise = Float32Array.from({ length: limit.sampleRate * 6 }, (_, i) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      return (
        ((seed >>> 0) / 0xffffffff - 0.5) * 0.08 +
        Math.sin((i * 2 * Math.PI * 120) / limit.sampleRate) * 0.025
      );
    });
    await run("VAD deterministic broadband/fan noise", join(noise, silence(1.5)), 0);
    await vad.start(model);
    for (let offset = 0; offset < voiced.length; offset += limit.batchSamples) {
      const batch = new Float32Array(limit.batchSamples);
      batch.set(voiced.subarray(offset, offset + batch.length));
      assert.equal(
        (await vad.accept(batch)).segments.length,
        0,
        "unfinished speech must not flush",
      );
    }
    await vad.stop();
    results.push("VAD stop without a finalized pause discards unfinished speech: PASS");
    // Repeat speech without a sentence-ending pause to exercise the fail-closed duration budget.
    assert.ok(voiced.length > 1000);
    await vad.start(model);
    const long = join(
      ...Array.from({ length: Math.ceil((32 * limit.sampleRate) / voiced.length) }, () => voiced),
    );
    await assert.rejects(async () => {
      for (let offset = 0; offset + limit.batchSamples <= long.length; offset += limit.batchSamples)
        await vad.accept(long.slice(offset, offset + limit.batchSamples));
    }, /VOICE_SENTENCE_LIMIT/);
    results.push(
      "VAD uninterrupted speech exceeding 25 seconds pauses rather than forced sentence submission: PASS",
    );
    return results;
  } finally {
    await vad.stop();
  }
}
