import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { VoiceAudioStore } from "./audioSpool";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "pidesk-voice-spool-test-"));
  roots.push(root);
  const directory = path.join(root, "pending");
  return { root, directory, store: new VoiceAudioStore(directory) };
}
it("stores PCM as local WAV and deletes recognized audio without touching another capture", async () => {
  const f = await fixture();
  const a = await f.store.create();
  const b = await f.store.create();
  const first = await a.write(Float32Array.from([0.5, -0.5]));
  const second = await b.write(new Float32Array(4000));
  const wav = await a.read(first);
  const view = new DataView(wav.bytes.buffer, wav.bytes.byteOffset, wav.bytes.byteLength);
  expect(view.getUint32(24, true)).toBe(16000);
  expect(view.getInt16(44, true)).toBeGreaterThan(16000);
  await a.remove(first);
  await expect(a.read(first)).rejects.toThrow("VOICE_CANCELLED");
  await a.dispose();
  expect((await b.read(second)).bytes.length).toBe(8044);
  await b.dispose();
  expect(await readdir(f.directory)).toEqual([]);
});
it("cleans abandoned audio from a previous process before creating the next capture", async () => {
  const f = await fixture();
  await mkdir(path.join(f.directory, "abandoned"), { recursive: true });
  await writeFile(path.join(f.directory, "abandoned", "audio.wav"), "private audio");
  const audio = await f.store.create();
  expect(await readdir(f.directory)).toHaveLength(1);
  expect(await readdir(f.directory)).not.toContain("abandoned");
  await expect(audio.read("../../outside")).rejects.toThrow("VOICE_CANCELLED");
  await audio.dispose();
});
it("cancellation during a write leaves no pending audio and cannot be reused", async () => {
  const f = await fixture();
  const audio = await f.store.create();
  const write = audio.write(new Float32Array(16000));
  const rejected = expect(write).rejects.toThrow("VOICE_");
  await audio.dispose();
  await rejected;
  expect(await readdir(f.directory)).toEqual([]);
  await expect(audio.write(new Float32Array(16))).rejects.toThrow("VOICE_CANCELLED");
});

it("low disk space or an unavailable cache reports the cause without accepting or retaining audio", async () => {
  const f = await fixture();
  const lowDisk = new VoiceAudioStore(f.directory, async () => 0);
  const audio = await lowDisk.create();
  await expect(audio.write(new Float32Array(16000))).rejects.toThrow("VOICE_DISK_SPACE");
  const [capture] = await readdir(f.directory);
  expect(await readdir(path.join(f.directory, capture))).toEqual([]);
  await audio.dispose();
  const unavailable = new VoiceAudioStore(f.directory, async () => {
    throw new Error("EACCES");
  });
  const blocked = await unavailable.create();
  await expect(blocked.write(new Float32Array(16000))).rejects.toThrow("VOICE_CACHE");
  await blocked.dispose();
  expect(await readdir(f.directory)).toEqual([]);
});
