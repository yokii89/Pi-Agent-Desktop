import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { VoiceArtifactVerifier } from "./artifactIntegrity";
import { CUDA_RUNTIME_FILES, CudaRuntimeFiles, cudaRuntimeDirectory } from "./cudaRuntime";

const roots: string[] = [];
async function directory() {
  const root = await mkdtemp(path.join(os.tmpdir(), "pidesk-cuda-test-"));
  roots.push(root);
  return root;
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    expect(path.dirname(path.resolve(root))).toBe(path.resolve(os.tmpdir()));
    expect(path.basename(root)).toMatch(/^pidesk-cuda-test-/);
    await rm(root, { recursive: true, force: true });
  }
});
describe("managed NVIDIA runtime", () => {
  it("does not treat model weights or a partial runtime as ready", async () => {
    const root = await directory();
    const runtime = new CudaRuntimeFiles();
    expect(runtime.present(root)).toBe(false);
    await mkdir(cudaRuntimeDirectory(root));
    await writeFile(path.join(cudaRuntimeDirectory(root), "sherpa-onnx.node"), "incomplete");
    await expect(runtime.ensure(root, new AbortController().signal)).rejects.toThrow(
      "VOICE_GPU_MISSING",
    );
    await expect(runtime.ensure(root, AbortSignal.abort())).rejects.toThrow();
  });

  it("removes only managed files and keeps unrelated user files", async () => {
    const root = await directory();
    const managed = cudaRuntimeDirectory(root);
    await mkdir(managed);
    await writeFile(path.join(managed, CUDA_RUNTIME_FILES[0].name), "managed");
    await writeFile(path.join(managed, "my-file.txt"), "keep");
    await new CudaRuntimeFiles().remove(root);
    expect(await readFile(path.join(managed, "my-file.txt"), "utf8")).toBe("keep");
    await expect(readFile(path.join(managed, CUDA_RUNTIME_FILES[0].name))).rejects.toThrow();
  });

  it("refuses to follow a runtime directory junction when removing DLLs", async () => {
    const root = await directory();
    const outside = await directory();
    await writeFile(path.join(outside, CUDA_RUNTIME_FILES[0].name), "keep");
    await symlink(
      outside,
      cudaRuntimeDirectory(root),
      process.platform === "win32" ? "junction" : "dir",
    );
    const runtime = new CudaRuntimeFiles();
    expect(runtime.present(root)).toBe(false);
    await expect(runtime.remove(root)).rejects.toThrow("VOICE_INTEGRITY");
    expect(await readFile(path.join(outside, CUDA_RUNTIME_FILES[0].name), "utf8")).toBe("keep");
  });

  it("invalidates a cached DLL checksum after a same-size replacement", async () => {
    const root = await directory();
    const bytes = Buffer.from("valid dll fixture");
    const file = {
      name: "native.dll",
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
    const filename = path.join(root, file.name);
    await writeFile(filename, bytes);
    const verifier = new VoiceArtifactVerifier();
    expect(await verifier.verify(root, file, new AbortController().signal)).toBe(true);
    await writeFile(filename, Buffer.alloc(bytes.length));
    await utimes(filename, new Date(), new Date(Date.now() + 1000));
    expect(await verifier.verify(root, file, new AbortController().signal)).toBe(false);
  });
});
