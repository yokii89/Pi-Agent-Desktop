import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ComputerFinishTarget } from "../../shared/computer/actions";
import type { ComputerCompletionStage } from "../../shared/computer/completion";
import type { ComputerObservation } from "../../shared/computer/protocol";

/** Called before the host accepts work; crash leftovers contain private captures, never resumable tasks. */
export function cleanupComputerTaskEvidence(root: string): void {
  if (!existsSync(root)) return;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.isSymbolicLink() && /^task-[A-Za-z0-9]{6}$/.test(entry.name))
      rmSync(join(root, entry.name), { recursive: true, force: true });
  }
}

interface EvidenceEntry {
  file: string;
  written: boolean;
  checkpoint?: { conditions: ComputerFinishTarget; stage: ComputerCompletionStage };
}

/** Images live in a private, task-lifetime directory, never in an ever-growing live snapshot. */
export class ComputerTaskEvidence {
  private directory?: string;
  private entries = new Map<string, EvidenceEntry>();
  constructor(private root = join(tmpdir(), "pidesk-computer-evidence")) {}

  observe(windowId: string, observation: ComputerObservation): void {
    let entry = this.entries.get(windowId);
    if (!entry) {
      mkdirSync(this.root, { recursive: true });
      this.directory ??= mkdtempSync(join(this.root, "task-"));
      entry = { file: join(this.directory, randomUUID()), written: false };
      this.entries.set(windowId, entry);
      writeFileSync(entry.file, JSON.stringify({ baseline: observation, latest: observation }));
    } else {
      const previous = this.read(windowId);
      writeFileSync(entry.file, JSON.stringify({ ...previous, latest: observation }));
    }
  }
  read(windowId: string): {
    baseline: ComputerObservation;
    latest: ComputerObservation;
    checkpoint?: ComputerObservation;
  } {
    const entry = this.entries.get(windowId);
    if (!entry) throw new Error("COMPUTER_EVIDENCE");
    return JSON.parse(readFileSync(entry.file, "utf8"));
  }
  action(windowId: string): void {
    const entry = this.entries.get(windowId);
    if (!entry) throw new Error("COMPUTER_EVIDENCE");
    entry.written = true;
    entry.checkpoint = undefined;
  }
  save(
    conditions: ComputerFinishTarget,
    stage: ComputerCompletionStage,
    observation: ComputerObservation,
  ): void {
    const entry = this.entries.get(conditions.windowId);
    if (!entry) throw new Error("COMPUTER_EVIDENCE");
    entry.checkpoint = { conditions: structuredClone(conditions), stage: structuredClone(stage) };
    writeFileSync(
      entry.file,
      JSON.stringify({ ...this.read(conditions.windowId), checkpoint: observation }),
    );
  }
  checkpoints(): ComputerFinishTarget[] {
    return [...this.entries.values()].flatMap((entry) =>
      entry.checkpoint ? [structuredClone(entry.checkpoint.conditions)] : [],
    );
  }
  written(): string[] {
    return [...this.entries].filter(([, entry]) => entry.written).map(([id]) => id);
  }
  clearCheckpoints(): void {
    for (const entry of this.entries.values()) entry.checkpoint = undefined;
  }
  close(): void {
    this.entries.clear();
    try {
      if (this.directory) rmSync(this.directory, { recursive: true, force: true });
    } catch {
      // Do not delay stopping native input for filesystem cleanup; startup retries owned directories.
      console.warn("[computer] Temporary evidence cleanup deferred");
    }
    this.directory = undefined;
  }
}
