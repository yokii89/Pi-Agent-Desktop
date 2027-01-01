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
  const run = async (name: string, samples: Float32Array, expected: number, maximum = expected) => {
    await vad.start(model);
    const segments: Float32Array[] = [];
    for (let offset = 0; offset < samples.length; offset += limit.batchSamples) {
      const batch = new Float32Array(limit.batchSamples);
      batch.set(samples.subarray(offset, offset + batch.length));
      segments.push(...(await vad.accept(batch)).segments);
    }
    await vad.stop();
    assert.ok(
      segments.length >= expected && segments.length <= maximum,
      `${name}: expected ${expected}..${maximum} recognition segments, got ${segments.length}`,
    );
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
      2,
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
    const tail = await vad.flush();
    assert.equal(tail.segments.length, 1, "manual finish must retain unfinished speech");
    await vad.stop();
    results.push(
      "VAD explicit finish retains the final half sentence without a silence boundary: PASS",
    );
    // Native size splits schedule recognition without closing the microphone or authorizing sends.
    assert.ok(voiced.length > 1000);
    await vad.start(model);
    const long = join(
      ...Array.from({ length: Math.ceil((32 * limit.sampleRate) / voiced.length) }, () => voiced),
    );
    const longSegments: Float32Array[] = [];
    let covered = 0;
    let segmentSequence = 0;
    const collect = (result: Awaited<ReturnType<typeof vad.accept>>) => {
      for (let i = 0; i < result.segments.length; i++) {
        const range = result.ranges?.[i];
        assert.ok(range);
        assert.equal(range.sequence, ++segmentSequence);
        assert.equal(
          range.start,
          covered,
          "internal windows must have no missing or duplicated PCM",
        );
        assert.equal(range.end - range.start, result.segments[i].length);
        assert.deepEqual(result.segments[i], long.slice(range.start, range.end));
        covered = range.end;
      }
      longSegments.push(...result.segments);
    };
    for (let offset = 0; offset < long.length; offset += limit.batchSamples)
      collect(await vad.accept(long.slice(offset, offset + limit.batchSamples)));
    collect(await vad.flush());
    assert.equal(covered, long.length, "manual finish must include the final partial batch");
    assert.ok(longSegments.length >= 2, "long speech must produce bounded recognition segments");
    assert.ok(
      longSegments.every(
        (samples) => samples.length <= (limit.sampleRate * limit.sentenceMs) / 1000,
      ),
    );
    results.push(
      "VAD uninterrupted speech beyond 30 seconds: bounded segments, monotonic original sample ranges and exact raw PCM continuity through the last partial batch: PASS",
    );
    return results;
  } finally {
    await vad.stop();
  }
}
