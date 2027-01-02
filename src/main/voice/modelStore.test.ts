import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VoiceModelId } from "../../shared/voice";
import type { VoiceModelManifest } from "./modelCatalog";
import { VoiceModelStore } from "./modelStore";

const payload = Buffer.from("verified-model-data");
const roots: string[] = [];
const stores: VoiceModelStore[] = [];
const manifest: VoiceModelManifest = {
  repository: "test/model",
  revision: "pinned",
  files: ["encoder.onnx", "tokens.txt"].map((name) => ({
    name,
    bytes: payload.length,
    sha256: createHash("sha256").update(payload).digest("hex"),
    url: `https://models.invalid/${name}`,
  })),
};
const catalog: Record<VoiceModelId, VoiceModelManifest> = {
  "whisper:small": manifest,
  "whisper:small-cuda": manifest,
  "whisper:turbo": manifest,
  "parakeet:v3": manifest,
  "canary:180m-flash": manifest,
};
async function setup(fetcher: typeof fetch = async () => new Response(payload)) {
  const root = await mkdtemp(path.join(os.tmpdir(), "pidesk-voice-store-"));
  roots.push(root);
  const store = new VoiceModelStore({
    root: path.join(root, "models"),
    changed: vi.fn(),
    catalog,
    fetch: fetcher,
  });
  stores.push(store);
  return { store, root, directory: store.directory("whisper:small") };
}
async function install(store: VoiceModelStore) {
  store.startInstall("whisper:small");
  await vi.waitFor(() => expect(["ready", "error"]).toContain(store.snapshot().models[0].state));
}
afterEach(async () => {
  for (const store of stores.splice(0)) await store.cancelDownload();
  for (const root of roots.splice(0)) {
    expect(path.dirname(path.resolve(root))).toBe(path.resolve(os.tmpdir()));
    expect(path.basename(root)).toMatch(/^pidesk-voice-store-/);
    await rm(root, { recursive: true, force: true });
  }
});

describe("speech model artifacts", () => {
  it("downloads and verifies once, reuses complete files, and never fetches during transcription", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(payload));
    const { store, directory } = await setup(fetcher);
    await expect(store.ensure("whisper:small", new AbortController().signal)).rejects.toThrow(
      "VOICE_MODEL_MISSING",
    );
    expect(fetcher).not.toHaveBeenCalled();
    await install(store);
    expect(store.snapshot().models[0].state).toBe("ready");
    await expect(store.ensure("whisper:small", new AbortController().signal)).resolves.toBe(
      directory,
    );
    await install(store);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await readFile(path.join(directory, "encoder.onnx"))).toEqual(payload);
    expect(await readdir(directory)).toEqual(
      expect.arrayContaining(["encoder.onnx", "tokens.txt"]),
    );
  });

  it("rejects corrupt and oversized downloads without promoting partial files", async () => {
    for (const bytes of [Buffer.alloc(payload.length), Buffer.alloc(payload.length + 1)]) {
      const { store, directory } = await setup(async () => new Response(bytes));
      await install(store);
      expect(store.snapshot().models[0]).toMatchObject({
        state: "error",
        error: "VOICE_INTEGRITY",
      });
      expect(await readdir(directory)).toEqual([]);
    }
  });

  it("detects changed installed files and redownloads only the invalid artifact", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(payload));
    const { store, directory } = await setup(fetcher);
    await install(store);
    await store.ensure("whisper:small", new AbortController().signal);
    await writeFile(path.join(directory, "encoder.onnx"), Buffer.alloc(payload.length));
    await utimes(path.join(directory, "encoder.onnx"), new Date(), new Date(Date.now() + 1000));
    await expect(store.ensure("whisper:small", new AbortController().signal)).rejects.toThrow(
      "VOICE_MODEL_MISSING",
    );
    await install(store);
    expect(fetcher).toHaveBeenCalledTimes(3);
    await expect(store.ensure("whisper:small", new AbortController().signal)).resolves.toBe(
      directory,
    );
  });

  it("cancels a stalled body, cleans its partial and serializes installs", async () => {
    const cancelled = vi.fn();
    const { store, directory } = await setup(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([1]));
            },
            cancel: cancelled,
          }),
        ),
    );
    store.startInstall("whisper:small");
    expect(() => store.startInstall("whisper:turbo")).toThrow("VOICE_DOWNLOAD_BUSY");
    await vi.waitFor(() => expect(store.snapshot().models[0].state).toBe("downloading"));
    await store.cancelDownload();
    expect(cancelled).toHaveBeenCalled();
    expect(store.snapshot().models[0].state).toBe("missing");
    expect(await readdir(directory)).toEqual([]);
  });

  it("removes managed files while preserving unknown files and refuses junctions", async () => {
    const { store, root, directory } = await setup();
    await install(store);
    await writeFile(path.join(directory, "keep.txt"), "user data");
    await store.remove("whisper:small");
    expect(await readdir(directory)).toEqual(["keep.txt"]);
    const outside = path.join(root, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "encoder.onnx"), payload);
    await symlink(
      outside,
      store.directory("whisper:turbo"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await expect(store.remove("whisper:turbo")).rejects.toThrow("VOICE_MODEL");
    expect(await readFile(path.join(outside, "encoder.onnx"))).toEqual(payload);
  });
});
