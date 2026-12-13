import type {
  PiImageContent,
  PiQueuedMessages,
  PromptDisposition,
  QueueIntent,
} from "../../shared/ipc";

type QueueKey = "steering" | "followUp";
type QueueItems<T> = { steering: T[]; followUp: T[] };
const KEYS: QueueKey[] = ["steering", "followUp"];
const empty = <T>(): QueueItems<T> => ({ steering: [], followUp: [] });

interface Entry {
  text: string;
  images?: PiImageContent[];
}

interface PendingPrompt {
  key: QueueKey;
  entry: Entry;
}

interface ClearOperation {
  removed: QueueItems<Entry>;
  emptied: boolean;
}

/** Per-process image shadow for pi's text-only queue; never infers external attachments. */
export class QueuedImages {
  private current = empty<Entry>();
  private readonly pending = empty<PendingPrompt>();
  private readonly inflight = new Set<PendingPrompt>();
  private readonly clears = new Set<ClearOperation>();

  /** Register before writing prompt: pi may publish queue_update before acknowledging it. */
  beginPrompt(text: string, intent: QueueIntent, images?: PiImageContent[]): PendingPrompt {
    const key = intent === "steer" ? "steering" : "followUp";
    const entry: Entry = { text };
    if (images?.length) entry.images = images.map((image) => ({ ...image }));
    const prompt: PendingPrompt = { key, entry };
    this.pending[key].push(prompt);
    this.inflight.add(prompt);
    return prompt;
  }

  /** Nonqueued/failed prompts cannot lend their images to a later identical queue item. */
  finishPrompt(prompt: PendingPrompt, disposition?: PromptDisposition): void {
    this.inflight.delete(prompt);
    if (disposition === "queued") return;
    const pending = this.pending[prompt.key];
    const index = pending.indexOf(prompt);
    if (index >= 0) pending.splice(index, 1);
    delete prompt.entry.images;
  }

  /** Align queue contraction with delivery and claim new entries by intent and text FIFO. */
  update(snapshot: PiQueuedMessages): PiQueuedMessages {
    for (const key of KEYS) {
      const before = this.current[key];
      const texts = snapshot[key];
      let overlap = Math.min(before.length, texts.length);
      while (
        overlap > 0 &&
        !before.slice(before.length - overlap).every((entry, index) => entry.text === texts[index])
      ) {
        overlap -= 1;
      }
      for (const clear of this.clears) {
        if (!clear.emptied) clear.removed[key].push(...before.slice(0, before.length - overlap));
      }
      this.current[key] = [
        ...before.slice(before.length - overlap),
        ...texts.slice(overlap).map((text) => this.claim(key, text)),
      ];
    }
    if (snapshot.steering.length + snapshot.followUp.length === 0) {
      for (const clear of this.clears) clear.emptied = true;
    }
    return this.snapshot(snapshot, this.current);
  }

  private claim(key: QueueKey, text: string): Entry {
    const pending = this.pending[key];
    let index = pending.findIndex((prompt) => prompt.entry.text === text);
    // pi expands slash skills/templates before enqueueing; preserve the sole pending input.
    if (index < 0 && pending.length === 1 && pending[0].entry.text.startsWith("/")) index = 0;
    if (index < 0) return { text };
    const entry = pending.splice(index, 1)[0].entry;
    entry.text = text;
    return entry;
  }

  /** Archive contractions until clear_queue returns the actual, possibly shorter suffix. */
  beginClear(): ClearOperation {
    const clear = { removed: empty<Entry>(), emptied: false };
    this.clears.add(clear);
    return clear;
  }

  /** Take images from the actual returned suffix, excluding delivery and later enqueues. */
  finishClear(clear: ClearOperation, snapshot: PiQueuedMessages): PiQueuedMessages {
    if (!this.clears.delete(clear)) return this.snapshot(snapshot, empty());
    const result = empty<Entry>();
    for (const key of KEYS) {
      const candidates = clear.emptied
        ? clear.removed[key]
        : [...clear.removed[key], ...this.current[key]];
      let end = candidates.length;
      const taken = new Set<Entry>();
      for (let index = snapshot[key].length - 1; index >= 0; index -= 1) {
        const text = snapshot[key][index];
        let found = end - 1;
        while (found >= 0 && candidates[found].text !== text) found -= 1;
        const entry = found >= 0 ? candidates[found] : { text };
        if (found >= 0) {
          end = found;
          taken.add(entry);
        }
        result[key].unshift(entry);
      }
      this.current[key] = this.current[key].filter((entry) => !taken.has(entry));
    }
    return this.snapshot(snapshot, result);
  }

  cancelClear(clear: ClearOperation): void {
    this.clears.delete(clear);
  }

  /** Release image bytes on process exit/dispose, including in-flight prompt references. */
  reset(): void {
    for (const prompt of this.inflight) delete prompt.entry.images;
    this.inflight.clear();
    for (const key of KEYS) {
      for (const prompt of this.pending[key]) delete prompt.entry.images;
      for (const entry of this.current[key]) delete entry.images;
      for (const clear of this.clears) {
        for (const entry of clear.removed[key]) delete entry.images;
        clear.removed[key] = [];
      }
      this.pending[key] = [];
    }
    this.current = empty();
    this.clears.clear();
  }

  private snapshot(texts: PiQueuedMessages, entries: QueueItems<Entry>): PiQueuedMessages {
    const result: PiQueuedMessages = { steering: texts.steering, followUp: texts.followUp };
    if (KEYS.some((key) => entries[key].some((entry) => entry.images?.length))) {
      result.imagePayloads = {
        steering: entries.steering.map((entry) => entry.images ?? null),
        followUp: entries.followUp.map((entry) => entry.images ?? null),
      };
    }
    return result;
  }
}
