import { createHash } from "node:crypto";
import { createReadStream, lstatSync } from "node:fs";
import { lstat } from "node:fs/promises";
import path from "node:path";

interface Artifact {
  name: string;
  bytes: number;
  sha256: string;
}

/** Cache only unchanged, regular files. Inference never trusts an installation marker alone. */
export class VoiceArtifactVerifier {
  private readonly verified = new Map<string, string>();

  present(directory: string, file: Artifact): boolean {
    try {
      if (!lstatSync(directory).isDirectory()) return false;
      const stat = lstatSync(path.join(directory, file.name));
      return stat.isFile() && stat.size === file.bytes;
    } catch {
      return false;
    }
  }

  forget(directory: string, file: Artifact): void {
    this.verified.delete(path.join(directory, file.name));
  }

  async verify(directory: string, file: Artifact, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted();
    if (!this.present(directory, file)) return false;
    const filename = path.join(directory, file.name);
    const before = await lstat(filename);
    const fingerprint = `${before.size}:${before.mtimeMs}:${before.ctimeMs}`;
    if (this.verified.get(filename) === fingerprint) return true;
    const hash = createHash("sha256");
    let length = 0;
    for await (const chunk of createReadStream(filename, { signal })) {
      signal.throwIfAborted();
      length += chunk.length;
      if (length > file.bytes) return false;
      hash.update(chunk);
    }
    const after = await lstat(filename);
    if (
      length !== file.bytes ||
      hash.digest("hex") !== file.sha256 ||
      !after.isFile() ||
      `${after.size}:${after.mtimeMs}:${after.ctimeMs}` !== fingerprint
    )
      return false;
    this.verified.set(filename, fingerprint);
    return true;
  }
}
