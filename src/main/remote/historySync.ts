import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import { type FileHandle, open, stat } from "node:fs/promises";
import {
  type Binding,
  fail,
  HISTORY_PROJECTION_VERSION,
  HISTORY_TAIL_BYTES,
  type HistoryContentMode,
  type HistoryProjection,
  type HistoryQuery,
  type HistoryRecord,
  type HistoryReply,
  type HistoryTail,
} from "../../shared/remote";
import { MAX_FRAME_BYTES } from "../../shared/remote/business";
import {
  HISTORY_IMAGE_BYTES,
  IMAGE_CHUNK_CHARS,
  type RemoteImage,
} from "../../shared/remote/images";
import { containsDesktopContext, desktopStatusOnly } from "./desktopPrivacy";
import {
  projectRemoteMessages,
  REMOTE_HISTORY_BYTES,
  remoteSessionFile,
  remoteUserImages,
} from "./readAdapter";
import {
  readTranscriptLine,
  scanTranscript,
  type TranscriptLine,
  transcriptPrefix,
} from "./transcriptScan";

const digest = (...values: unknown[]) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");
const ENTRY_LIMIT = 100_000;
const PROJECTION_BYTES = 32 * 1024 * 1024;
const INDEX_LIMIT = 8;
export const EMPTY_TAIL: HistoryTail = { revision: "empty", messages: [] };

interface Entry {
  desktopPrivate: boolean;
  parent: string | null;
  toolCalls: string[];
  toolResult: string | null;
  closesTools: boolean;
  messages: Omit<HistoryRecord, "position">[];
  images: { image: RemoteImage; locator: TranscriptLine }[];
}

export interface HistoryView {
  identity: string;
  messages: HistoryRecord[];
  prefixes: string[];
  pendingToolStart?: number | null;
}

interface HistoryIndex extends HistoryView {
  desktopPrivate: boolean;
  entries: Map<string, Entry>;
  leaf: string | null;
  size: number;
  mtime: number;
  ctime: number;
  completeBytes: number;
  pendingTools: string[];
  completeHash: string;
  projectionBytes: number;
  visibleImages: Map<string, { image: RemoteImage; locator: TranscriptLine }>;
}

function privateSummarySource(index: HistoryIndex, fromId: unknown): boolean {
  // A summary can carry abandoned desktop context onto an otherwise public branch.
  // Forked/imported summaries may omit that source path, so an unknown source is local-only.
  if (typeof fromId !== "string") return true;
  const seen = new Set<string>();
  let key: string | null = fromId;
  while (key !== null && !seen.has(key)) {
    const entry = index.entries.get(key);
    if (!entry || entry.desktopPrivate) return true;
    seen.add(key);
    key = entry.parent;
  }
  return key !== null;
}

function indexLine(index: HistoryIndex, line: string, locator: TranscriptLine): void {
  if (!line.trim()) return;
  let entry: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(line);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
    entry = parsed as Record<string, unknown>;
  } catch {
    return;
  }
  if (entry.type === "session") return;
  // pi v1 transcripts were linear and had no entry IDs.
  const key =
    typeof entry.id === "string" ? entry.id : `legacy_${index.entries.size}_${digest(line)}`;
  const parent =
    entry.parentId === null || typeof entry.parentId === "string" ? entry.parentId : index.leaf;
  const messages =
    entry.type === "message" && entry.display !== false
      ? projectRemoteMessages([entry.message]).map((message, part) => ({
          ...message,
          id: digest(key, part),
          state: "done" as const,
        }))
      : [];
  const message =
    entry.message && typeof entry.message === "object"
      ? (entry.message as Record<string, unknown>)
      : {};
  const toolCalls =
    message.role === "assistant" && Array.isArray(message.content)
      ? message.content.flatMap((value: unknown) => {
          if (!value || typeof value !== "object" || Array.isArray(value)) return [];
          const part = value as Record<string, unknown>;
          return part.type === "toolCall" && typeof part.id === "string" ? [part.id] : [];
        })
      : [];
  const metadata = {
    toolCalls,
    toolResult:
      message.role === "toolResult" && typeof message.toolCallId === "string"
        ? message.toolCallId
        : null,
    closesTools: message.role === "assistant" || message.role === "user",
  };
  const extendsBranch = parent === index.leaf && !index.entries.has(key);
  const images = messages.flatMap((message) =>
    (message.images ?? []).map((image) => ({ image, locator })),
  );
  const indexed = {
    parent,
    messages,
    images,
    desktopPrivate:
      containsDesktopContext(entry.message) ||
      (entry.type === "branch_summary" && privateSummarySource(index, entry.fromId)),
    ...metadata,
  };
  index.projectionBytes += Buffer.byteLength(JSON.stringify(indexed));
  if (index.entries.size >= ENTRY_LIMIT || index.projectionBytes > PROJECTION_BYTES)
    fail("RESOURCE_UNAVAILABLE");
  index.entries.set(key, indexed);
  index.leaf = key;
  if (extendsBranch) appendEntry(index, indexed);
  else rebuildBranch(index);
}

function appendEntry(index: HistoryIndex, entry: Entry): void {
  index.desktopPrivate ||= entry.desktopPrivate;
  for (const image of entry.images) index.visibleImages.set(image.image.id, image);
  if (entry.closesTools) {
    index.pendingTools = [...entry.toolCalls];
    index.pendingToolStart = null;
  }
  if (entry.toolResult && index.pendingTools.includes(entry.toolResult)) {
    index.pendingToolStart ??= index.messages.length;
    index.pendingTools = index.pendingTools.filter((id) => id !== entry.toolResult);
    if (!index.pendingTools.length) index.pendingToolStart = null;
  }
  append(index, index.desktopPrivate ? entry.messages.map(desktopStatusOnly) : entry.messages);
}

function append(index: HistoryIndex, messages: Entry["messages"]): void {
  for (const item of messages) {
    const message = { ...item, position: index.messages.length };
    index.prefixes.push(digest(index.prefixes.at(-1), message));
    index.messages.push(message);
  }
}

function rebuildBranch(index: HistoryIndex): void {
  const branch: Entry[] = [];
  const seen = new Set<string>();
  let key = index.leaf;
  while (key !== null && !seen.has(key)) {
    const entry = index.entries.get(key);
    if (!entry) break;
    seen.add(key);
    branch.push(entry);
    key = entry.parent;
  }
  index.messages = [];
  index.desktopPrivate = false;
  index.visibleImages = new Map();
  index.prefixes = [];
  index.pendingTools = [];
  index.pendingToolStart = null;
  for (const entry of branch.reverse()) appendEntry(index, entry);
}

/** Cache projections by file identity and verify the previous prefix before appending. */
export class RemoteHistoryReader {
  private readonly indexes = new Map<string, HistoryIndex>();
  private readonly pending = new Map<string, Promise<HistoryIndex>>();
  private readonly imageCache = new Map<
    string,
    { index: HistoryIndex; image: RemoteImage; bytes: Buffer }
  >();

  read(file: string, directory: string, root: string): Promise<HistoryIndex> {
    const key = JSON.stringify([file, directory, root]);
    const active = this.pending.get(key);
    if (active) return active;
    const pending = this.load(file, directory, root).finally(() => this.pending.delete(key));
    this.pending.set(key, pending);
    return pending;
  }

  /** Read only a visible user image, with offsets expressed as aligned base64 characters. */
  async readImage(
    file: string,
    directory: string,
    root: string,
    imageId: string,
    offset: number,
  ): Promise<{ image: RemoteImage; offset: number; data: string; nextOffset: number | null }> {
    if (
      !/^[0-9a-f]{64}$/.test(imageId) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset % 4 !== 0
    )
      return fail("INVALID_FRAME");
    const index = await this.read(file, directory, root);
    const visible = index.visibleImages.get(imageId);
    if (!visible) return fail("RESOURCE_UNAVAILABLE");
    const length = Math.ceil(visible.image.bytes / 3) * 4;
    if (offset >= length) return fail("INVALID_FRAME");
    const resolved = await remoteSessionFile(file, directory, root);
    const handle = await open(resolved, "r");
    try {
      const info = await handle.stat();
      if (digest("images-v1", resolved, info.dev, info.ino, info.birthtimeMs) !== index.identity)
        return fail("RESOURCE_UNAVAILABLE");
      if (info.size !== index.size || info.mtimeMs !== index.mtime || info.ctimeMs !== index.ctime)
        return fail("STATE_UNAVAILABLE");
      const key = JSON.stringify([resolved, imageId]);
      let cached = this.imageCache.get(key);
      if (cached?.index !== index) {
        const line = await readTranscriptLine(handle, visible.locator);
        let entry: Record<string, unknown>;
        try {
          entry = JSON.parse(line);
        } catch {
          return fail("STATE_UNAVAILABLE");
        }
        if (entry?.type !== "message" || entry.display === false)
          return fail("RESOURCE_UNAVAILABLE");
        const found = remoteUserImages(entry.message).find(
          ({ image }) =>
            image.id === imageId &&
            image.mimeType === visible.image.mimeType &&
            image.bytes === visible.image.bytes,
        );
        if (!found) return fail("RESOURCE_UNAVAILABLE");
        cached = { index, image: found.image, bytes: Buffer.from(found.data, "base64") };
      }
      await verifyTranscript(handle, info, file, directory, root, resolved);
      this.imageCache.delete(key);
      this.imageCache.set(key, cached);
      while (
        this.imageCache.size > 2 ||
        [...this.imageCache.values()].reduce((sum, item) => sum + item.bytes.length, 0) >
          2 * HISTORY_IMAGE_BYTES
      ) {
        const oldest = this.imageCache.keys().next().value;
        if (oldest !== undefined) this.imageCache.delete(oldest);
      }
      const end = Math.min(length, offset + IMAGE_CHUNK_CHARS);
      return {
        image: cached.image,
        offset,
        data: cached.bytes
          .subarray((offset / 4) * 3, Math.min(cached.bytes.length, (end / 4) * 3))
          .toString("base64"),
        nextOffset: end < length ? end : null,
      };
    } finally {
      await handle.close();
    }
  }

  private async load(file: string, directory: string, root: string): Promise<HistoryIndex> {
    const resolved = await remoteSessionFile(file, directory, root);
    const handle = await open(resolved, "r");
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > REMOTE_HISTORY_BYTES) return fail("RESOURCE_UNAVAILABLE");
      const identity = digest("images-v1", resolved, info.dev, info.ino, info.birthtimeMs);
      const cached = this.indexes.get(resolved);
      let index: HistoryIndex;
      if (
        cached?.identity === identity &&
        cached.size === info.size &&
        cached.mtime === info.mtimeMs &&
        cached.ctime === info.ctimeMs
      ) {
        index = cached;
      } else {
        const previous =
          cached?.identity === identity && info.size >= cached.size
            ? await transcriptPrefix(handle, cached.completeBytes)
            : undefined;
        const matchingPrefix =
          previous !== undefined && previous.copy().digest("hex") === cached?.completeHash;
        const base = matchingPrefix ? cached : undefined;
        index = {
          identity,
          desktopPrivate: base?.desktopPrivate ?? false,
          size: info.size,
          mtime: info.mtimeMs,
          ctime: info.ctimeMs,
          completeBytes: base?.completeBytes ?? 0,
          completeHash: "",
          entries: new Map(base?.entries),
          leaf: base?.leaf ?? null,
          messages: base ? [...base.messages] : [],
          prefixes: base ? [...base.prefixes] : [],
          pendingTools: base ? [...base.pendingTools] : [],
          pendingToolStart: base?.pendingToolStart ?? null,
          projectionBytes: base?.projectionBytes ?? 0,
          visibleImages: new Map(base?.visibleImages),
        };
        const scanned = await scanTranscript(
          handle,
          info.size,
          (line, locator) => indexLine(index, line, locator),
          index.completeBytes,
          matchingPrefix ? previous : undefined,
        );
        Object.assign(index, scanned);
      }
      await verifyTranscript(handle, info, file, directory, root, resolved);
      for (const [key, cachedImage] of this.imageCache) {
        if (cachedImage.index === cached && cached !== index) this.imageCache.delete(key);
      }
      this.indexes.delete(resolved);
      this.indexes.set(resolved, index);
      if (this.indexes.size > INDEX_LIMIT) {
        const oldest = this.indexes.keys().next().value;
        if (oldest !== undefined) {
          const evicted = this.indexes.get(oldest);
          this.indexes.delete(oldest);
          for (const [key, image] of this.imageCache)
            if (image.index === evicted) this.imageCache.delete(key);
        }
      }
      return index;
    } finally {
      await handle.close();
    }
  }
}

async function verifyTranscript(
  handle: FileHandle,
  info: Stats,
  file: string,
  directory: string,
  root: string,
  resolved: string,
): Promise<void> {
  if ((await remoteSessionFile(file, directory, root)) !== resolved)
    return fail("RESOURCE_UNAVAILABLE");
  for (const current of [await handle.stat(), await stat(resolved)]) {
    if (
      current.dev !== info.dev ||
      current.ino !== info.ino ||
      current.birthtimeMs !== info.birthtimeMs
    )
      return fail("RESOURCE_UNAVAILABLE");
    if (
      current.size !== info.size ||
      current.mtimeMs !== info.mtimeMs ||
      current.ctimeMs !== info.ctimeMs
    )
      return fail("STATE_UNAVAILABLE");
  }
}

export function completedHistory(view: HistoryView, settled: boolean): HistoryView {
  const boundary = settled ? null : view.pendingToolStart;
  return boundary === null || boundary === undefined
    ? view
    : {
        ...view,
        messages: view.messages.slice(0, boundary),
        prefixes: view.prefixes.slice(0, boundary),
      };
}

const simplifiedViews = new WeakMap<HistoryView, HistoryView>();
const projectionSources = new WeakMap<HistoryView, HistoryView>();

/** Apply after completedHistory: filtering must never settle an unfinished tool group. */
export function projectHistory(view: HistoryView, mode: HistoryContentMode = "full"): HistoryView {
  const source = projectionSources.get(view) ?? view;
  if (mode === "full") return source;
  const cached = simplifiedViews.get(source);
  if (cached) return cached;
  const projected: HistoryView = {
    identity: digest(source.identity, mode, HISTORY_PROJECTION_VERSION),
    messages: [],
    prefixes: [],
  };
  for (const item of source.messages) {
    if (item.role === "tool") continue;
    const message = { ...item, position: projected.messages.length };
    projected.prefixes.push(digest(projected.prefixes.at(-1), message));
    projected.messages.push(message);
  }
  simplifiedViews.set(source, projected);
  projectionSources.set(projected, source);
  return projected;
}

export function historyRevision(view: HistoryView): string {
  return digest(view.identity, view.prefixes.at(-1));
}

type CursorDirection = "after" | "before";

function issue(
  view: HistoryView,
  binding: Binding,
  query: HistoryQuery,
  direction: CursorDirection,
  position: number,
): string {
  const scope = [
    binding.relayInstanceId,
    binding.desktopId,
    binding.deviceId,
    binding.grantId,
    binding.grantVersion,
  ];
  return `1.${position}.${digest(scope, query.sessionId, view.identity, direction, position, view.prefixes[position])}`;
}

export function historyPage(
  view: HistoryView,
  binding: Binding,
  query: HistoryQuery,
  tail: HistoryTail,
): HistoryReply {
  view = projectHistory(view, query.contentMode);
  const projection: Partial<HistoryProjection> =
    query.contentMode === undefined
      ? {}
      : {
          contentMode: query.contentMode,
          projectionVersion: HISTORY_PROJECTION_VERSION,
        };
  // Completed text is the only simplified body; never expose a generating preview.
  if (query.contentMode === "simplified") tail = EMPTY_TAIL;
  const { messages } = view;
  const { direction } = query;
  let start = direction === "latest" ? messages.length : 0;
  let end = start;
  if (direction !== "latest") {
    const match = /^1\.(-1|0|[1-9]\d{0,8})\.[0-9a-f]{64}$/.exec(query.cursor ?? "");
    const position = match ? Number(match[1]) : Number.NaN;
    if (
      !Number.isInteger(position) ||
      position >= messages.length ||
      (direction === "before" && position <= 0) ||
      issue(view, binding, query, direction, position) !== query.cursor
    )
      return { status: "reset_required", ...projection };
    start = end = direction === "after" ? position + 1 : position;
  }
  const extra = direction !== "before" && query.tailRevision !== tail.revision ? { tail } : {};
  if (direction === "after" && start === messages.length)
    return { status: "unchanged", ...projection, ...extra };
  let bytes = 0;
  // Leave room for the relay envelope, page metadata, and the optional live tail.
  const budget = MAX_FRAME_BYTES - HISTORY_TAIL_BYTES - 2_048;
  for (let count = 0; count < query.limit; count++) {
    const candidate = messages[direction === "after" ? end : start - 1];
    if (!candidate) break;
    bytes += Buffer.byteLength(JSON.stringify(candidate)) + 1;
    if (bytes > budget) break;
    if (direction === "after") end++;
    else start--;
  }
  if (start === end && messages.length > 0) return fail("FRAME_TOO_LARGE");
  return {
    status: "page",
    ...projection,
    messages: messages.slice(start, end),
    checkpoint: direction === "before" ? null : issue(view, binding, query, "after", end - 1),
    beforeCursor: start > 0 ? issue(view, binding, query, "before", start) : null,
    more: direction === "after" && end < messages.length,
    ...extra,
  };
}
