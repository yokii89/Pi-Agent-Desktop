import { createHash } from "node:crypto";
import { createWriteStream, lstatSync } from "node:fs";
import { lstat, mkdir, rename, rmdir, statfs, unlink } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  VOICE_MODEL_IDS,
  type VoiceModelId,
  type VoiceModelStatus,
  type VoiceSnapshot,
} from "../../shared/voice";
import { VoiceArtifactVerifier } from "./artifactIntegrity";
import { CUDA_RUNTIME_ARCHIVES } from "./cudaCatalog";
import { CUDA_EXPANDED_BYTES, CudaRuntimeFiles } from "./cudaRuntime";
import { VOICE_MODEL_CATALOG, type VoiceModelFile, type VoiceModelManifest } from "./modelCatalog";

interface DownloadJob {
  id: VoiceModelId;
  controller: AbortController;
  done: Promise<void>;
}
interface ModelStoreOptions {
  root: string;
  changed: (snapshot: VoiceSnapshot) => void;
  catalog?: Readonly<Record<VoiceModelId, VoiceModelManifest>>;
  fetch?: typeof fetch;
}

/** Managed artifacts only. No network access from ensure(), and no arbitrary paths from IPC. */
export class VoiceModelStore {
  private readonly catalog;
  private readonly fetcher;
  private readonly verifier = new VoiceArtifactVerifier();
  private readonly cuda = new CudaRuntimeFiles();
  private readonly states = new Map<VoiceModelId, VoiceModelStatus>();
  private job?: DownloadJob;

  constructor(private readonly options: ModelStoreOptions) {
    this.catalog = options.catalog ?? VOICE_MODEL_CATALOG;
    this.fetcher = options.fetch ?? fetch;
  }

  directory(id: VoiceModelId): string {
    if (!VOICE_MODEL_IDS.includes(id)) throw new Error("VOICE_MODEL");
    return path.join(this.options.root, id.replace(":", "-"));
  }

  private files(id: VoiceModelId): readonly VoiceModelFile[] {
    const manifest = this.catalog[id];
    return manifest.cuda ? [...manifest.files, ...CUDA_RUNTIME_ARCHIVES] : manifest.files;
  }

  private present(id: VoiceModelId, file: VoiceModelFile): boolean {
    try {
      if (
        !lstatSync(this.options.root).isDirectory() ||
        !lstatSync(this.directory(id)).isDirectory()
      )
        return false;
      return this.verifier.present(this.directory(id), file);
    } catch {
      return false;
    }
  }

  snapshot(): VoiceSnapshot {
    return {
      models: VOICE_MODEL_IDS.map((id) => {
        const current = this.states.get(id);
        if (current) return { ...current };
        const files = this.files(id);
        const total = files.reduce((n, f) => n + f.bytes, 0);
        const downloaded = files
          .filter((f) => this.present(id, f))
          .reduce((n, f) => n + f.bytes, 0);
        const ready =
          downloaded === total && (!this.catalog[id].cuda || this.cuda.present(this.directory(id)));
        return { id, state: ready ? "ready" : "missing", downloaded, total };
      }),
    };
  }

  private notify(): void {
    this.options.changed(this.snapshot());
  }
  private progress(
    id: VoiceModelId,
    state: VoiceModelStatus["state"],
    downloaded: number,
    error?: string,
  ): void {
    this.states.set(id, {
      id,
      state,
      downloaded,
      total: this.files(id).reduce((n, f) => n + f.bytes, 0),
      ...(error ? { error } : {}),
    });
    this.notify();
  }

  private async prepareDirectory(id: VoiceModelId): Promise<string> {
    await mkdir(this.options.root, { recursive: true });
    if (!(await lstat(this.options.root)).isDirectory()) throw new Error("VOICE_MODEL");
    const directory = this.directory(id);
    await mkdir(directory, { recursive: true });
    if (!(await lstat(directory)).isDirectory()) throw new Error("VOICE_MODEL");
    return directory;
  }

  private async verify(
    id: VoiceModelId,
    file: VoiceModelFile,
    signal: AbortSignal,
  ): Promise<boolean> {
    signal.throwIfAborted();
    return this.present(id, file) && this.verifier.verify(this.directory(id), file, signal);
  }

  async ensure(id: VoiceModelId, signal: AbortSignal): Promise<string> {
    if (this.job?.id === id) throw new Error("VOICE_DOWNLOAD_BUSY");
    for (const file of this.files(id)) {
      if (!(await this.verify(id, file, signal))) throw new Error("VOICE_MODEL_MISSING");
    }
    if (this.catalog[id].cuda) await this.cuda.ensure(this.directory(id), signal);
    signal.throwIfAborted();
    return this.directory(id);
  }

  startInstall(id: VoiceModelId): VoiceSnapshot {
    if (this.job) throw new Error("VOICE_DOWNLOAD_BUSY");
    const job: DownloadJob = { id, controller: new AbortController(), done: Promise.resolve() };
    this.job = job;
    this.progress(id, "verifying", 0);
    job.done = this.install(job)
      .catch((error: unknown) => {
        if (job.controller.signal.aborted) this.states.delete(id);
        else
          this.progress(
            id,
            "error",
            0,
            error instanceof Error && /^VOICE_/.test(error.message)
              ? error.message
              : "VOICE_DOWNLOAD",
          );
      })
      .finally(() => {
        if (this.job === job) this.job = undefined;
        this.notify();
      });
    return this.snapshot();
  }

  private async install(job: DownloadJob): Promise<void> {
    const { id } = job;
    const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(30 * 60_000)]);
    const directory = await this.prepareDirectory(id);
    const files = this.files(id);
    const missing: VoiceModelFile[] = [];
    let completed = 0;
    for (const file of files) {
      if (await this.verify(id, file, signal)) completed += file.bytes;
      else missing.push(file);
    }
    const disk = await statfs(directory);
    const expanded = this.catalog[id].cuda ? CUDA_EXPANDED_BYTES : 0;
    if (
      disk.bavail * disk.bsize <
      missing.reduce((n, f) => n + f.bytes, 0) + expanded + 16 * 1024 * 1024
    )
      throw new Error("VOICE_DISK_SPACE");
    for (const file of missing) {
      signal.throwIfAborted();
      const partial = path.join(directory, `${file.name}.part`);
      const target = path.join(directory, file.name);
      this.verifier.forget(directory, file);
      await unlink(partial).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
      try {
        const response = await this.fetcher(file.url, {
          signal,
          redirect: "follow",
          credentials: "omit",
        });
        if (
          !response.ok ||
          !response.body ||
          (response.url && new URL(response.url).protocol !== "https:")
        )
          throw new Error("VOICE_DOWNLOAD");
        const hash = createHash("sha256");
        let length = 0;
        let lastUpdate = 0;
        this.progress(id, "downloading", completed);
        const meter = new Transform({
          transform: (chunk: Buffer, _encoding, callback) => {
            length += chunk.length;
            if (length > file.bytes) {
              callback(new Error("VOICE_INTEGRITY"));
              return;
            }
            hash.update(chunk);
            if (Date.now() - lastUpdate >= 150) {
              lastUpdate = Date.now();
              this.progress(id, "downloading", completed + length);
            }
            callback(null, chunk);
          },
        });
        const reader = response.body.getReader();
        const abortRead = () => {
          void reader.cancel().catch(() => {});
        };
        signal.addEventListener("abort", abortRead, { once: true });
        const source = Readable.from(
          (async function* () {
            try {
              for (;;) {
                signal.throwIfAborted();
                const next = await reader.read();
                if (next.done) break;
                yield next.value;
              }
            } finally {
              signal.removeEventListener("abort", abortRead);
              await reader.cancel().catch(() => {});
              reader.releaseLock();
            }
          })(),
        );
        await pipeline(source, meter, createWriteStream(partial, { flags: "wx" }), { signal });
        signal.throwIfAborted();
        this.progress(id, "verifying", completed + length);
        if (length !== file.bytes || hash.digest("hex") !== file.sha256)
          throw new Error("VOICE_INTEGRITY");
        await rename(partial, target);
        completed += file.bytes;
      } finally {
        await unlink(partial).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
    }
    signal.throwIfAborted();
    if (this.catalog[id].cuda) {
      this.progress(id, "verifying", completed);
      await this.cuda.install(directory, signal);
    }
    this.states.delete(id);
  }

  async cancelDownload(): Promise<void> {
    const job = this.job;
    if (!job) return;
    job.controller.abort();
    await job.done;
  }

  async remove(id: VoiceModelId): Promise<VoiceSnapshot> {
    if (this.job) throw new Error("VOICE_DOWNLOAD_BUSY");
    const directory = this.directory(id);
    // Never recurse: remove only names in this model manifest, leaving unknown user files alone.
    try {
      if (
        !(await lstat(this.options.root)).isDirectory() ||
        !(await lstat(directory)).isDirectory()
      )
        throw new Error("VOICE_MODEL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.states.delete(id);
      this.notify();
      return this.snapshot();
    }
    if (this.catalog[id].cuda) await this.cuda.remove(directory);
    for (const file of this.files(id)) {
      const filename = path.join(directory, file.name);
      this.verifier.forget(directory, file);
      await unlink(filename).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    await rmdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (!["ENOENT", "ENOTEMPTY"].includes(error.code ?? "")) throw error;
    });
    this.states.delete(id);
    this.notify();
    return this.snapshot();
  }
}
