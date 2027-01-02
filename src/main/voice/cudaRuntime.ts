import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  rename,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { VoiceArtifactVerifier } from "./artifactIntegrity";
import { CUDA_ADAPTER, CUDA_RUNTIME_ARCHIVES, type CudaFile } from "./cudaCatalog";

export const CUDA_PROVIDER_CONFIG =
  "arena_extend_strategy=kSameAsRequested\ngpu_mem_limit=2147483648\ncudnn_conv_algo_search=HEURISTIC\n";
const config: CudaFile = {
  name: "cuda-provider.txt",
  bytes: Buffer.byteLength(CUDA_PROVIDER_CONFIG),
  sha256: createHash("sha256").update(CUDA_PROVIDER_CONFIG).digest("hex"),
};
export const CUDA_RUNTIME_FILES: readonly CudaFile[] = [
  ...CUDA_RUNTIME_ARCHIVES.flatMap((archive) => archive.members),
  CUDA_ADAPTER,
  config,
];
export const CUDA_EXPANDED_BYTES = CUDA_RUNTIME_FILES.reduce((sum, file) => sum + file.bytes, 0);
export const cudaRuntimeDirectory = (directory: string) => path.join(directory, "cuda-runtime");

async function extract(tar: string, args: string[], signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const child = execFile(tar, args, {
      windowsHide: true,
      timeout: 5 * 60_000,
      maxBuffer: 64 * 1024,
    });
    let failure: Error | undefined;
    const abort = () => {
      child.kill();
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    child.once("error", (error) => {
      failure = error;
    });
    // Do not remove partially extracted DLLs until the extractor has actually closed.
    child.once("close", (code) => {
      signal.removeEventListener("abort", abort);
      if (signal.aborted) reject(signal.reason);
      else if (failure || code !== 0) reject(failure ?? new Error("VOICE_GPU_INSTALL"));
      else resolve();
    });
  });
}

/** Official, verified runtime DLLs live beside a copy of the application's pinned N-API adapter. */
export class CudaRuntimeFiles {
  private readonly verifier = new VoiceArtifactVerifier();

  present(directory: string): boolean {
    return CUDA_RUNTIME_FILES.every((file) =>
      this.verifier.present(cudaRuntimeDirectory(directory), file),
    );
  }

  async ensure(directory: string, signal: AbortSignal): Promise<void> {
    const runtime = cudaRuntimeDirectory(directory);
    for (const file of CUDA_RUNTIME_FILES) {
      if (!(await this.verifier.verify(runtime, file, signal)))
        throw new Error("VOICE_GPU_MISSING");
    }
    const allowed = new Set(CUDA_RUNTIME_FILES.map((file) => file.name));
    if ((await readdir(runtime)).some((name) => !allowed.has(name)))
      throw new Error("VOICE_GPU_MISSING");
  }

  private async clear(directory: string): Promise<void> {
    try {
      if (!(await lstat(directory)).isDirectory()) throw new Error("VOICE_INTEGRITY");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    // Never recursively remove a directory which may contain unrelated user files.
    for (const file of CUDA_RUNTIME_FILES) {
      this.verifier.forget(directory, file);
      await unlink(path.join(directory, file.name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    await rmdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (!["ENOENT", "ENOTEMPTY"].includes(error.code ?? "")) throw error;
    });
  }

  async install(directory: string, signal: AbortSignal): Promise<void> {
    if (process.platform !== "win32" || process.arch !== "x64") throw new Error("VOICE_GPU");
    const runtime = cudaRuntimeDirectory(directory);
    if (this.present(directory)) {
      try {
        await this.ensure(directory, signal);
        return;
      } catch {
        signal.throwIfAborted();
      }
    }
    const staging = `${runtime}.part`;
    await this.clear(staging);
    await mkdir(staging);
    try {
      const tar = path.join(process.env.SystemRoot ?? "C:/Windows", "System32/tar.exe");
      for (const archive of CUDA_RUNTIME_ARCHIVES) {
        signal.throwIfAborted();
        // Callers have verified the fixed archive. Only these reviewed, flat DLL members are extracted.
        await extract(
          tar,
          [
            "-xf",
            path.join(directory, archive.name),
            "-C",
            staging,
            "--strip-components=2",
            ...archive.members.map((file) => file.member),
          ],
          signal,
        );
      }
      const speechRequire = createRequire(require.resolve("sherpa-onnx-node"));
      const addon = path.join(
        path.dirname(speechRequire.resolve("sherpa-onnx-win-x64/package.json")),
        CUDA_ADAPTER.name,
      );
      await copyFile(addon, path.join(staging, CUDA_ADAPTER.name));
      await writeFile(path.join(staging, config.name), CUDA_PROVIDER_CONFIG, {
        encoding: "ascii",
        flag: "wx",
      });
      for (const file of CUDA_RUNTIME_FILES) {
        if (!(await this.verifier.verify(staging, file, signal)))
          throw new Error("VOICE_INTEGRITY");
      }
      signal.throwIfAborted();
      await this.clear(runtime);
      await rename(staging, runtime);
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error(
        error instanceof Error && error.message === "VOICE_INTEGRITY"
          ? "VOICE_INTEGRITY"
          : "VOICE_GPU_INSTALL",
      );
    } finally {
      await this.clear(staging);
    }
  }

  async remove(directory: string): Promise<void> {
    await this.clear(cudaRuntimeDirectory(directory));
    await this.clear(`${cudaRuntimeDirectory(directory)}.part`);
  }
}
