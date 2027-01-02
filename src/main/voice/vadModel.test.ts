import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { ensureVoiceVadModel } from "./vadModel";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    expect(path.dirname(root)).toBe(path.resolve(os.tmpdir()));
    expect(path.basename(root)).toMatch(/^pidesk-vad-model-/);
    await rm(root, { recursive: true, force: true });
  }
});
it("returns a real unpacked VAD file for packaged native inference", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pidesk-vad-model-"));
  roots.push(root);
  const app = path.join(root, "app.asar");
  const directory = path.join(`${app}.unpacked`, "assets/voice/vad");
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, "silero_vad.onnx");
  await writeFile(
    file,
    await readFile(new URL("../../../assets/voice/vad/silero_vad.onnx", import.meta.url)),
  );
  expect(await ensureVoiceVadModel(app)).toBe(file);
  await writeFile(file, Buffer.alloc(643854));
  await expect(ensureVoiceVadModel(app)).rejects.toThrow("VOICE_VAD");
});
it("keeps the verified development VAD asset path", async () => {
  const root = path.resolve(import.meta.dirname, "../../..");
  expect(await ensureVoiceVadModel(root)).toBe(path.join(root, "assets/voice/vad/silero_vad.onnx"));
});
