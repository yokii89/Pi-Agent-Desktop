import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import { CONTINUOUS_VOICE_LIMITS as LIMIT } from "../../shared/continuousVoice";
import type { VoiceAudio } from "../../shared/voice";
import { encodeVoiceWav } from "../../shared/voiceWav";

export interface VoiceAudioBuffer {
  write(samples: Float32Array): Promise<string>;
  read(id: string): Promise<VoiceAudio>;
  remove(id: string): Promise<void>;
  dispose(): Promise<void>;
}

/** One profile owns this temporary directory. No audio paths cross the private IPC bridge. */
export class VoiceAudioStore {
  private ready?: Promise<void>;
  constructor(
    private readonly root: string,
    private readonly available = async (directory: string) => {
      const disk = await statfs(directory);
      return disk.bavail * disk.bsize;
    },
  ) {}
  initialize(): Promise<void> {
    // Also removes unfinished audio left by an earlier application crash.
    this.ready ??= rm(this.root, { recursive: true, force: true })
      .then(() => mkdir(this.root, { recursive: true }).then(() => undefined))
      .catch(() => {
        this.ready = undefined;
        throw new Error("VOICE_CACHE");
      });
    return this.ready;
  }
  async create(): Promise<VoiceAudioBuffer> {
    await this.initialize();
    const directory = path.join(this.root, randomUUID());
    await mkdir(directory).catch(() => {
      throw new Error("VOICE_CACHE");
    });
    const files = new Set<string>();
    const pending = new Set<Promise<unknown>>();
    const track = <T>(action: () => Promise<T>): Promise<T> => {
      const operation = action();
      pending.add(operation);
      void operation.then(
        () => pending.delete(operation),
        () => pending.delete(operation),
      );
      return operation;
    };
    let disposed = false;
    let disposing: Promise<void> | undefined;
    return {
      write: (samples) =>
        track(async () => {
          if (disposed) throw new Error("VOICE_CANCELLED");
          if (!samples.length || samples.length > (LIMIT.sampleRate * LIMIT.sentenceMs) / 1000)
            throw new Error("VOICE_AUDIO");
          const id = randomUUID();
          try {
            if ((await this.available(directory)) < LIMIT.minimumFreeBytes + samples.length * 2)
              throw new Error("VOICE_DISK_SPACE");
            if (disposed) throw new Error("VOICE_CANCELLED");
            await writeFile(
              path.join(directory, id),
              encodeVoiceWav(samples, LIMIT.sampleRate).bytes,
              { flag: "wx" },
            );
            if (disposed) {
              await rm(path.join(directory, id), { force: true });
              throw new Error("VOICE_CANCELLED");
            }
            files.add(id);
            return id;
          } catch (error) {
            if (error instanceof Error && error.message.startsWith("VOICE_")) throw error;
            throw new Error("VOICE_CACHE");
          }
        }),
      read: (id) =>
        track(async () => {
          if (disposed || !files.has(id)) throw new Error("VOICE_CANCELLED");
          return {
            mimeType: "audio/wav" as const,
            bytes: await readFile(path.join(directory, id)).catch(() => {
              throw new Error("VOICE_CACHE");
            }),
          };
        }),
      remove: (id) =>
        track(async () => {
          if (disposed || !files.delete(id)) return;
          await rm(path.join(directory, id), { force: true }).catch(() => {
            throw new Error("VOICE_CACHE");
          });
        }),
      dispose: () => {
        disposed = true;
        disposing ??= Promise.allSettled([...pending]).then(async () => {
          files.clear();
          await rm(directory, { recursive: true, force: true });
        });
        return disposing;
      },
    };
  }
}
