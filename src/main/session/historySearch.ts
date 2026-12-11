import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  HISTORY_SEARCH_PAGE_SIZE,
  HISTORY_SEARCH_QUERY_LIMIT,
  type HistoryBodyMessage,
  type HistoryMessageLocation,
  type HistorySearchRequest,
  type HistorySearchResult,
  historySearchSnippet,
  isSessionMessageTarget,
  type SessionMessageTarget,
} from "../../shared/historySearch";
import type { SessionSummary } from "../../shared/ipc";
import { getSettings } from "../settings/settings";
import { HistoryFileCache, sameHistoryFile as sameStat } from "./historySearchCache";
import { getPiAgentDir } from "./piInfo";
import { scanSessionFile } from "./sessionMeta";

// A pathological record must fail visibly (skippedFiles), never consume unbounded memory.
const MAX_RECORD_BYTES = 64 * 1024 * 1024;
const BODY_CHARS = 8192;
const WINDOW_NEIGHBORS = 10;
const FILE_CHECK_CONCURRENCY = 8;
const METADATA_CACHE_LIMIT = 1024;
const METADATA_CACHE_BYTES = 4 * 1024 * 1024;
type FileIdentity = Pick<Stats, "dev" | "ino" | "size" | "mtimeMs" | "ctimeMs">;
interface DiscoveryMetadata {
  readonly stat: Readonly<FileIdentity>;
  readonly session: Readonly<SessionSummary>;
  readonly viewOwned: boolean;
}
const metadataCache = new HistoryFileCache<DiscoveryMetadata>(
  METADATA_CACHE_LIMIT,
  METADATA_CACHE_BYTES,
);

const MATCH_CACHE_BYTES = 8 * 1024 * 1024;
const MATCH_FILE_BYTES = 1024 * 1024;
type SavedBodyMatch = Omit<HistorySearchResult["hits"][number], "session" | "archived">;
const matchCache = new HistoryFileCache<readonly SavedBodyMatch[]>(512, MATCH_CACHE_BYTES);

/** Windows ownership uses segment boundaries and ignores slash/case differences. */
export function normalizeHistoryCwd(cwd: string): string {
  return path.win32.normalize(cwd.replace(/\//g, "\\")).replace(/\\+$/, "").toLowerCase();
}

function owner(cwd: string, projects: readonly { dir: string }[]): string | null {
  const normalized = normalizeHistoryCwd(cwd);
  let deepest: string | null = null;
  for (const project of projects) {
    const dir = normalizeHistoryCwd(project.dir);
    if (
      (normalized === dir || normalized.startsWith(`${dir}\\`)) &&
      (!deepest || dir.length > deepest.length)
    )
      deepest = dir;
  }
  return deepest;
}

/** A configured nested project owns its own sessions; unowned cwd matches exactly. */
export function historyCwdMatches(
  requested: string,
  actual: string,
  projects: readonly { dir: string }[],
): boolean {
  const requestedOwner = owner(requested, projects);
  return requestedOwner !== null
    ? requestedOwner === owner(actual, projects)
    : normalizeHistoryCwd(requested) === normalizeHistoryCwd(actual);
}

/** Validate untrusted IPC input before starting any disk work. */
export function requireHistorySearchRequest(raw: unknown): HistorySearchRequest {
  if (!raw || typeof raw !== "object") throw new Error("Invalid history search request");
  const req = raw as Partial<HistorySearchRequest>;
  if (
    typeof req.cwd !== "string" ||
    !req.cwd.trim() ||
    req.cwd.length > 32768 ||
    [...req.cwd].some((character) => character.charCodeAt(0) < 32) ||
    typeof req.query !== "string" ||
    !req.query.trim() ||
    req.query.length > HISTORY_SEARCH_QUERY_LIMIT ||
    (req.includeArchived !== undefined && typeof req.includeArchived !== "boolean") ||
    (req.offset !== undefined && (!Number.isSafeInteger(req.offset) || req.offset < 0)) ||
    (req.snapshot !== undefined &&
      (typeof req.snapshot !== "string" || !/^[a-f0-9]{64}$/.test(req.snapshot)))
  )
    throw new Error("Invalid history search request");
  return {
    cwd: req.cwd,
    query: req.query.trim(),
    includeArchived: req.includeArchived === true,
    offset: req.offset ?? 0,
    ...(req.snapshot === undefined ? {} : { snapshot: req.snapshot }),
  };
}

/** Validate opaque saved identities; never accept a renderer-supplied path. */
export function requireHistoryMessageTarget(raw: unknown): SessionMessageTarget {
  if (!isSessionMessageTarget(raw)) throw new Error("Invalid history message target");
  return {
    sessionId: raw.sessionId,
    entryId: raw.entryId,
    ...(raw.textOffset === undefined ? {} : { textOffset: raw.textOffset }),
    ...(raw.branchId === undefined ? {} : { branchId: raw.branchId }),
  };
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("History search superseded");
}

function inside(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/** Cache only bounded snapshots from a complete, stable metadata scan. */
async function discoveryMetadata(
  file: string,
  stat: Stats,
  signal?: AbortSignal,
): Promise<DiscoveryMetadata> {
  const cached = metadataCache.get(file, stat);
  if (cached) return cached;
  if (stat.size === 0) throw new Error("Invalid session header");
  // Check record sizes in the metadata read itself. A separate preflight doubles
  // IO and cannot bound a file that grows between the two reads.
  const meta = await scanSessionFile(file, 0, signal, {
    end: stat.size - 1,
    maxRecordBytes: MAX_RECORD_BYTES,
    previewMaxLength: 256,
  });
  checkAbort(signal);
  if (!sameStat(stat, await fsp.stat(file)) || (await fsp.realpath(file)) !== file)
    throw new Error("Session changed during discovery");
  const header = meta.header;
  if (
    !header ||
    !isSessionMessageTarget({ sessionId: header.id, entryId: "probe" }) ||
    (typeof header.cwd === "string" && header.cwd.length > 32768)
  )
    throw new Error("Invalid session header");
  const startedAt = Date.parse(header.timestamp);
  const retainedText = (value: string | null | undefined, length: number): string | null =>
    value == null ? null : Buffer.from(value.slice(0, length), "utf16le").toString("utf16le");
  const result: DiscoveryMetadata = Object.freeze({
    stat: Object.freeze({
      dev: stat.dev,
      ino: stat.ino,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      ctimeMs: stat.ctimeMs,
    }),
    viewOwned: !!meta.viewOwner,
    session: Object.freeze({
      file,
      id: header.id,
      cwd: typeof header.cwd === "string" ? header.cwd : null,
      startedAt: Number.isFinite(startedAt) ? startedAt : 0,
      updatedAt: meta.lastActivityAt ?? stat.mtimeMs,
      firstUserMessage: retainedText(meta.firstUserMessage, 256),
      latestUserMessage: retainedText(meta.latestUserMessage.value, 256),
      sessionName: retainedText(meta.sessionName.value, 1024),
    }),
  });
  if (meta.scannedBytes === stat.size) {
    const { firstUserMessage, latestUserMessage, sessionName, cwd, id } = result.session;
    const bytes =
      512 +
      2 *
        (file.length +
          id.length +
          (cwd?.length ?? 0) +
          (firstUserMessage?.length ?? 0) +
          (latestUserMessage?.length ?? 0) +
          (sessionName?.length ?? 0));
    metadataCache.set(file, result.stat, result, bytes);
  }
  return result;
}

interface Candidate {
  session: SessionSummary;
  archived: boolean;
  stat: Stats;
  root: string;
}

async function verifyCachedCandidate(candidate: Candidate, signal?: AbortSignal): Promise<void> {
  checkAbort(signal);
  const real = await fsp.realpath(candidate.session.file);
  if (real !== candidate.session.file || !inside(candidate.root, real))
    throw new Error("Session path changed");
  // Cache hits still check readability and handle identity, even when no body bytes are needed.
  const handle = await fsp.open(real, "r");
  try {
    if (!sameStat(candidate.stat, await handle.stat()))
      throw new Error("Session changed during search");
  } finally {
    await handle.close();
  }
  checkAbort(signal);
}

/** A previously discovered opaque ID can be resolved without re-enumerating unrelated sessions. */
async function knownCandidate(sessionId: string, signal?: AbortSignal): Promise<Candidate | null> {
  const hints = [...metadataCache.entries()]
    .filter(([, meta]) => meta.session.id === sessionId && !meta.viewOwned)
    .sort((a, b) => b[1].session.updatedAt - a[1].session.updatedAt);
  if (!hints.length) return null;
  let root: string;
  try {
    root = await fsp.realpath(path.join(getPiAgentDir(), "sessions"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const archived = await archivedHistoryFiles(getSettings().archivedSessions, signal);
  for (const [file] of hints) {
    checkAbort(signal);
    try {
      const real = await fsp.realpath(file);
      if (file !== real || !inside(root, real)) continue;
      const stat = await fsp.stat(real);
      const meta = await discoveryMetadata(real, stat, signal);
      if (meta.session.id !== sessionId || meta.viewOwned) continue;
      return {
        root,
        stat,
        session: { ...meta.session },
        archived: archived.has(normalizeHistoryCwd(file)),
      };
    } catch {
      checkAbort(signal);
      metadataCache.delete(file);
    }
  }
  return null;
}

/** Parallelize small path/handle checks; JSONL readers stay serial to bound record memory. */
async function mapFileChecks<T, R>(
  values: readonly T[],
  check: (value: T) => Promise<R>,
): Promise<R[]> {
  let next = 0;
  const results = new Array<R>(values.length);
  const workers = await Promise.allSettled(
    Array.from({ length: Math.min(FILE_CHECK_CONCURRENCY, values.length) }, async () => {
      while (next < values.length) {
        const index = next++;
        results[index] = await check(values[index]);
      }
    }),
  );
  for (const worker of workers) {
    if (worker.status === "rejected") throw worker.reason;
  }
  return results;
}

/** Archive settings may retain logical paths whose ancestors are Windows junctions. */
async function archivedHistoryFiles(
  archivedSessions: Readonly<Record<string, number>>,
  signal?: AbortSignal,
): Promise<Set<string>> {
  const files = new Set<string>();
  await mapFileChecks(Object.keys(archivedSessions), async (file) => {
    checkAbort(signal);
    files.add(normalizeHistoryCwd(file));
    try {
      files.add(normalizeHistoryCwd(await fsp.realpath(file)));
    } catch {
      // A deleted archive key still belongs to settings; it cannot identify a live file.
      checkAbort(signal);
    }
  });
  return files;
}

/** Complete discovery independent of recent-session list limits, without following escapes. */
async function discover(
  signal?: AbortSignal,
): Promise<{ candidates: Candidate[]; skippedFiles: number }> {
  const settings = getSettings();
  const candidates: Candidate[] = [];
  let skippedFiles = 0;
  let root: string;
  try {
    root = await fsp.realpath(path.join(getPiAgentDir(), "sessions"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { candidates, skippedFiles };
    throw error;
  }
  const archives = await archivedHistoryFiles(settings.archivedSessions, signal);
  const visited = new Set<string>();
  async function walk(dir: string): Promise<void> {
    checkAbort(signal);
    let entries: string[];
    try {
      entries = await fsp.readdir(dir);
    } catch {
      skippedFiles++;
      return;
    }
    entries.sort();
    const files = await mapFileChecks(entries, async (name) => {
      checkAbort(signal);
      const named = path.join(dir, name);
      try {
        const file = await fsp.realpath(named);
        if (!inside(root, file) || visited.has(file)) return null;
        visited.add(file);
        const stat = await fsp.stat(file);
        return { file, named, name, stat, cached: metadataCache.get(file, stat) };
      } catch {
        checkAbort(signal);
        skippedFiles++;
        return null;
      }
    });
    for (const item of files) {
      checkAbort(signal);
      if (!item) continue;
      const { file, named, name, stat } = item;
      try {
        if (stat.isDirectory()) {
          await walk(file);
          continue;
        }
        if (!stat.isFile() || !name.toLowerCase().endsWith(".jsonl")) continue;
        // Preserve hits from the start of this discovery: inserting early misses
        // must not evict later hits when a library is larger than the LRU budget.
        const meta = item.cached ?? (await discoveryMetadata(file, stat, signal));
        if (meta.viewOwned) continue;
        candidates.push({
          root,
          stat,
          archived:
            archives.has(normalizeHistoryCwd(named)) || archives.has(normalizeHistoryCwd(file)),
          session: { ...meta.session },
        });
      } catch (error) {
        checkAbort(signal);
        if (error) skippedFiles++;
      }
    }
  }
  await walk(root);
  candidates.sort(
    (a, b) =>
      b.session.updatedAt - a.session.updatedAt || a.session.file.localeCompare(b.session.file),
  );
  return { candidates, skippedFiles };
}

/** Mirrors saved splitThinkingMarkup: closed pairs hide reasoning, unclosed pairs stay literal. */
export function historyAssistantText(source: string): string {
  const tags = /<(thinking|analysis)>/gi;
  let cursor = 0;
  let result = "";
  for (let match = tags.exec(source); match; match = tags.exec(source)) {
    result += source.slice(cursor, match.index);
    const closing = new RegExp(`</${match[1]}>`, "gi");
    closing.lastIndex = tags.lastIndex;
    const end = closing.exec(source);
    if (!end) return result + source.slice(match.index);
    cursor = closing.lastIndex;
    tags.lastIndex = cursor;
  }
  return result + source.slice(cursor);
}

function timestamp(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(new Date(raw).getTime()) ? raw : null;
  if (typeof raw !== "string") return null;
  const value = Date.parse(raw);
  return Number.isFinite(value) ? value : null;
}

function legacyFingerprint(record: Record<string, unknown>): string {
  // pi may add IDs and parent links during migration; neither belongs to this fingerprint.
  return createHash("sha256")
    .update(JSON.stringify([record.timestamp ?? null, record.message]))
    .digest("hex")
    .slice(0, 16);
}

function bodyFromRecord(
  record: Record<string, unknown>,
  sessionId: string,
  fallbackId: string,
): HistoryBodyMessage | null {
  if (record.type !== "message" || !record.message || typeof record.message !== "object")
    return null;
  const body = record.message as { role?: unknown; content?: unknown; timestamp?: unknown };
  if (body.role !== "user" && body.role !== "assistant") return null;
  const blocks =
    typeof body.content === "string"
      ? [body.content]
      : Array.isArray(body.content)
        ? body.content.flatMap((block: unknown) => {
            if (!block || typeof block !== "object") return [];
            const item = block as { type?: unknown; text?: unknown };
            return item.type === "text" && typeof item.text === "string" ? [item.text] : [];
          })
        : [];
  const text = blocks
    .map((block) => (body.role === "assistant" ? historyAssistantText(block) : block))
    .join("\n");
  if (!text) return null;
  const entryId = typeof record.id === "string" && record.id.length > 0 ? record.id : fallbackId;
  const target = { sessionId, entryId };
  if (!isSessionMessageTarget(target)) throw new Error("Unsupported saved message identity");
  return {
    target,
    role: body.role,
    text,
    textOffset: 0,
    textLength: text.length,
    earlierText: null,
    laterText: null,
    timestamp: timestamp(body.timestamp) ?? timestamp(record.timestamp),
    truncated: false,
  };
}

/** Read complete records only, verifying the real path, handle identity and header before use. */
async function scan(
  candidate: Candidate,
  consume: (
    body: HistoryBodyMessage | null,
    entryId: string | null,
    parentId: string | null | undefined,
    offset: number,
    length: number,
    legacyId: string | null,
  ) => void,
  signal?: AbortSignal,
  resolveLegacyAliases = false,
): Promise<boolean> {
  const { session, root, stat } = candidate;
  checkAbort(signal);
  const real = await fsp.realpath(session.file);
  if (!inside(root, real) || real !== session.file) throw new Error("Session path changed");
  const handle = await fsp.open(real, "r");
  try {
    if (!sameStat(stat, await handle.stat())) throw new Error("Session changed during search");
    // Fixed read blocks plus at most one bounded JSON record; no full-file materialization.
    const buffer = Buffer.alloc(64 * 1024);
    let position = 0;
    let lineStart = 0;
    let pieces: Buffer[] = [];
    let length = 0;
    let headerSeen = false;
    const legacyOccurrences = new Map<string, number>();
    while (position < stat.size) {
      checkAbort(signal);
      const { bytesRead } = await handle.read(
        buffer,
        0,
        Math.min(buffer.length, stat.size - position),
        position,
      );
      if (!bytesRead) throw new Error("Session truncated during search");
      let start = 0;
      for (;;) {
        const index = buffer.subarray(0, bytesRead).indexOf(10, start);
        if (index < 0) break;
        const piece = buffer.subarray(start, index);
        if (length + piece.length > MAX_RECORD_BYTES)
          throw new Error("History JSONL record exceeds read budget");
        const line = length ? Buffer.concat([...pieces, piece], length + piece.length) : piece;
        pieces = [];
        length = 0;
        let record: unknown;
        try {
          record = JSON.parse(line.toString("utf8"));
        } catch {
          record = null;
        }
        if (record && typeof record === "object" && !Array.isArray(record)) {
          const entry = record as Record<string, unknown>;
          if (!headerSeen) {
            if (entry.type !== "session" || entry.id !== session.id)
              throw new Error("Session header changed");
            headerSeen = true;
          } else {
            const entryId = typeof entry.id === "string" && entry.id.length > 0 ? entry.id : null;
            const parentId =
              typeof entry.parentId === "string"
                ? entry.parentId
                : entry.parentId === null
                  ? null
                  : undefined;
            let body = bodyFromRecord(entry, session.id, "legacy-pending");
            let legacyId: string | null = null;
            if (body && (!entryId || resolveLegacyAliases)) {
              const fingerprint = legacyFingerprint(entry);
              const occurrence = legacyOccurrences.get(fingerprint) ?? 0;
              legacyId = `legacy:${fingerprint}:${occurrence}`;
              legacyOccurrences.set(fingerprint, occurrence + 1);
              if (!entryId) body = { ...body, target: { ...body.target, entryId: legacyId } };
            }
            consume(body, entryId, parentId, lineStart, line.length, legacyId);
          }
        } else if (!headerSeen && line.toString("utf8").trim())
          throw new Error("Invalid session header");
        lineStart = position + index + 1;
        start = index + 1;
      }
      if (start < bytesRead) {
        const piece = Buffer.from(buffer.subarray(start, bytesRead));
        pieces.push(piece);
        length += piece.length;
        if (length > MAX_RECORD_BYTES) throw new Error("History JSONL record exceeds read budget");
      }
      position += bytesRead;
    }
    if (
      !headerSeen ||
      !sameStat(stat, await handle.stat()) ||
      !sameStat(stat, await fsp.stat(real)) ||
      (await fsp.realpath(real)) !== real
    )
      throw new Error("Session changed during search");
    return length === 0;
  } finally {
    await handle.close();
  }
}

async function readSelectedBodies(
  candidate: Candidate,
  nodes: readonly HistoryEntryNode[],
  target: SessionMessageTarget,
  targetNodeId: string,
  branchId: string | undefined,
  signal?: AbortSignal,
): Promise<Map<string, HistoryBodyMessage>> {
  const real = await fsp.realpath(candidate.session.file);
  if (!inside(candidate.root, real) || real !== candidate.session.file)
    throw new Error("Session path changed");
  const handle = await fsp.open(real, "r");
  try {
    if (!sameStat(candidate.stat, await handle.stat()))
      throw new Error("Session changed during lookup");
    const bodies = new Map<string, HistoryBodyMessage>();
    for (const node of nodes) {
      checkAbort(signal);
      const line = Buffer.alloc(node.length);
      let read = 0;
      while (read < line.length) {
        const result = await handle.read(line, read, line.length - read, node.offset + read);
        if (!result.bytesRead) throw new Error("Session truncated during lookup");
        read += result.bytesRead;
      }
      let record: unknown;
      try {
        record = JSON.parse(line.toString("utf8"));
      } catch {
        throw new Error("Session record changed during lookup");
      }
      if (!record || typeof record !== "object" || Array.isArray(record))
        throw new Error("Invalid session record during lookup");
      const body = bodyFromRecord(
        record as Record<string, unknown>,
        candidate.session.id,
        node.legacyId ?? node.id,
      );
      if (!body) throw new Error("Session body changed during lookup");
      const selected =
        node.id === targetNodeId
          ? {
              ...body,
              target: {
                sessionId: target.sessionId,
                entryId: target.entryId,
                ...(target.branchId === undefined ? {} : { branchId: target.branchId }),
              },
            }
          : {
              ...body,
              target: {
                ...body.target,
                ...(branchId === undefined ? {} : { branchId }),
              },
            };
      bodies.set(node.id, boundedBody(selected, node.id === targetNodeId ? target.textOffset : 0));
    }
    if (
      !sameStat(candidate.stat, await handle.stat()) ||
      !sameStat(candidate.stat, await fsp.stat(real)) ||
      (await fsp.realpath(real)) !== real
    )
      throw new Error("Session changed during lookup");
    return bodies;
  } finally {
    await handle.close();
  }
}

/** Searches all saved bodies in session recency order, then physical JSONL order. No model-context reconstruction. */
export async function searchHistory(
  raw: HistorySearchRequest,
  signal?: AbortSignal,
): Promise<HistorySearchResult> {
  const request = requireHistorySearchRequest(raw);
  const { projects } = getSettings();
  const discovered = await discover(signal);
  const result: HistorySearchResult = {
    hits: [],
    total: 0,
    nextOffset: null,
    skippedFiles: discovered.skippedFiles,
    snapshot: "",
    reset: false,
  };
  // Keep page one as well as the requested page so changing history can restart
  // pagination without another full scan or a persistent body cache.
  const firstPage: HistorySearchResult["hits"] = [];
  const signature = createHash("sha256").update(
    JSON.stringify([
      normalizeHistoryCwd(request.cwd),
      request.query.toLowerCase(),
      request.includeArchived,
      discovered.skippedFiles,
    ]),
  );
  const offset = request.offset ?? 0;
  const phrase = request.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const expression = new RegExp(phrase, "iu");
  const candidates = discovered.candidates.filter(
    (candidate) =>
      (request.includeArchived || !candidate.archived) &&
      candidate.session.cwd &&
      historyCwdMatches(request.cwd, candidate.session.cwd, projects),
  );
  const cachedFiles = await mapFileChecks(candidates, async (candidate) => {
    const key = JSON.stringify([candidate.session.file, request.query]);
    const matches = matchCache.get(key, candidate.stat);
    if (!matches) return null;
    try {
      await verifyCachedCandidate(candidate, signal);
      return { matches, failed: false };
    } catch {
      checkAbort(signal);
      return { matches, failed: true };
    }
  });
  for (const [candidateIndex, candidate] of candidates.entries()) {
    checkAbort(signal);
    const { dev, ino, size, mtimeMs, ctimeMs } = candidate.stat;
    signature.update(
      JSON.stringify([
        candidate.session.file,
        candidate.session.id,
        candidate.archived,
        dev,
        ino,
        size,
        mtimeMs,
        ctimeMs,
      ]),
    );
    let total = 0;
    const hits: HistorySearchResult["hits"] = [];
    const initialHits: HistorySearchResult["hits"] = [];
    const cacheKey = JSON.stringify([candidate.session.file, request.query]);
    let retained: SavedBodyMatch[] | null = [];
    let retainedBytes = 256 + cacheKey.length * 2;
    const accept = (match: SavedBodyMatch): void => {
      const index = result.total + total++;
      const onFirstPage = index < HISTORY_SEARCH_PAGE_SIZE;
      const onRequestedPage =
        index >= offset && result.hits.length + hits.length < HISTORY_SEARCH_PAGE_SIZE;
      if (!onFirstPage && !onRequestedPage) return;
      const hit = {
        ...match,
        target: { ...match.target },
        session: candidate.session,
        archived: candidate.archived,
      };
      if (onFirstPage) initialHits.push(hit);
      if (onRequestedPage) hits.push(hit);
    };
    try {
      const cached = cachedFiles[candidateIndex];
      if (cached) {
        if (cached.failed) throw new Error("Cached history file is no longer readable");
        for (const match of cached.matches) accept(match);
      } else {
        const complete = await scan(
          candidate,
          (body) => {
            if (!body) return;
            const found = expression.exec(body.text);
            if (!found) return;
            const match = { start: found.index, length: found[0].length };
            const index = result.total + total;
            if (
              !retained &&
              index >= HISTORY_SEARCH_PAGE_SIZE &&
              (index < offset || result.hits.length + hits.length >= HISTORY_SEARCH_PAGE_SIZE)
            ) {
              total++;
              return;
            }
            const snippet = historySearchSnippet(body.text, request.query, match);
            if (!snippet) return;
            const hit: SavedBodyMatch = {
              target: pageTarget(body.target, Math.max(0, match.start - 512)),
              role: body.role,
              timestamp: body.timestamp,
              ...snippet,
              // V8 slices may keep the whole original body alive for a small cached excerpt.
              snippet: Buffer.from(snippet.snippet, "utf16le").toString("utf16le"),
            };
            accept(hit);
            if (retained) {
              retainedBytes +=
                512 +
                2 * (hit.snippet.length + hit.target.entryId.length + hit.target.sessionId.length);
              if (retainedBytes > MATCH_FILE_BYTES) retained = null;
              else retained.push(hit);
            }
          },
          signal,
        );
        if (complete && retained) matchCache.set(cacheKey, candidate.stat, retained, retainedBytes);
      }
      result.total += total;
      result.hits.push(...hits);
      firstPage.push(...initialHits);
      signature.update("read");
    } catch {
      checkAbort(signal);
      result.skippedFiles++;
      signature.update("skipped");
    }
  }
  checkAbort(signal);
  result.snapshot = signature.digest("hex");
  result.reset = offset > 0 && request.snapshot !== result.snapshot;
  if (result.reset) result.hits = firstPage;
  const pageOffset = result.reset ? 0 : offset;
  result.nextOffset =
    pageOffset + result.hits.length < result.total ? pageOffset + result.hits.length : null;
  return result;
}

function pageTarget(target: SessionMessageTarget, start: number): SessionMessageTarget {
  return {
    sessionId: target.sessionId,
    entryId: target.entryId,
    ...(start === 0 ? {} : { textOffset: start }),
    ...(target.branchId === undefined ? {} : { branchId: target.branchId }),
  };
}

function boundedBody(body: HistoryBodyMessage, textOffset = 0): HistoryBodyMessage {
  // An older source link may point beyond a shortened body after a rewrite.
  const start =
    textOffset < body.text.length ? textOffset : Math.max(0, body.text.length - BODY_CHARS);
  const text = body.text.slice(start, start + BODY_CHARS);
  const end = start + text.length;
  return {
    ...body,
    target: pageTarget(body.target, start),
    text,
    textOffset: start,
    textLength: body.text.length,
    earlierText: start > 0 ? pageTarget(body.target, Math.max(0, start - BODY_CHARS)) : null,
    laterText: end < body.text.length ? pageTarget(body.target, end) : null,
    truncated: start > 0 || end < body.text.length,
  };
}

/** A lightweight saved-entry index used to keep historical context on one parent branch. */
interface HistoryEntryNode {
  id: string;
  parentId: string | null | undefined;
  offset: number;
  latestOffset: number;
  length: number;
  legacyId: string | null;
  body: boolean;
}

interface HistoryEntryIndex {
  entries: HistoryEntryNode[];
  byId: Map<string, HistoryEntryNode>;
  children: Map<string, HistoryEntryNode[]>;
  aliases: boolean;
}

const indexCache = new HistoryFileCache<HistoryEntryIndex>(8, 4 * 1024 * 1024);

async function historyEntryIndex(
  candidate: Candidate,
  aliases: boolean,
  signal?: AbortSignal,
): Promise<HistoryEntryIndex> {
  const cached = indexCache.get(candidate.session.file, candidate.stat);
  if (cached && (!aliases || cached.aliases)) return cached;
  const entries: HistoryEntryNode[] = [];
  const byId = new Map<string, HistoryEntryNode>();
  const children = new Map<string, HistoryEntryNode[]>();
  let bytes = 512 + candidate.session.file.length * 2;
  const complete = await scan(
    candidate,
    (body, entryId, parentId, offset, length, legacyId) => {
      const id = entryId ?? body?.target.entryId ?? null;
      if (!id) return;
      const node: HistoryEntryNode = {
        id,
        parentId,
        offset,
        latestOffset: offset,
        length,
        legacyId,
        body: body !== null,
      };
      entries.push(node);
      byId.set(id, node);
      if (legacyId) byId.set(legacyId, node);
      if (parentId) {
        const siblings = children.get(parentId);
        if (siblings) siblings.push(node);
        else children.set(parentId, [node]);
      }
      bytes += 384 + 2 * (id.length + (parentId?.length ?? 0) + (legacyId?.length ?? 0));
    },
    signal,
    aliases,
  );
  // Parents precede children in saved JSONL. Propagate each subtree's latest write once,
  // so returning to an older branch is reflected without repeatedly scanning its descendants.
  for (let index = entries.length - 1; index >= 0; index--) {
    const node = entries[index];
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent) parent.latestOffset = Math.max(parent.latestOffset, node.latestOffset);
  }
  const index = { entries, byId, children, aliases };
  // The selected bodies are read from their verified handle, never retained in this index.
  if (complete) indexCache.set(candidate.session.file, candidate.stat, index, bytes);
  return index;
}

/** Resolve the nearest later body on the most recently written descendant branch. */
function latestBodyDescendant(
  parentId: string,
  children: ReadonlyMap<string, HistoryEntryNode[]>,
): HistoryEntryNode | null {
  const seen = new Set<string>([parentId]);
  let cursor = parentId;
  for (;;) {
    let next: HistoryEntryNode | null = null;
    for (const child of children.get(cursor) ?? []) {
      if (seen.has(child.id)) continue;
      if (!next || child.latestOffset > next.latestOffset) next = child;
    }
    if (!next) return null;
    seen.add(next.id);
    if (next.body) return next;
    cursor = next.id;
  }
}

/** Resolve a saved identity, then return a bounded window along that message's branch. */
export async function locateHistoryMessage(
  raw: SessionMessageTarget,
  signal?: AbortSignal,
): Promise<HistoryMessageLocation | null> {
  const target = requireHistoryMessageTarget(raw);
  return locateSavedMessage(target, signal, true);
}

async function locateSavedMessage(
  target: SessionMessageTarget,
  signal: AbortSignal | undefined,
  useHint: boolean,
): Promise<HistoryMessageLocation | null> {
  const known = useHint ? await knownCandidate(target.sessionId, signal) : null;
  const discovered = known ? { candidates: [known], skippedFiles: 0 } : await discover(signal);
  for (const candidate of discovered.candidates) {
    checkAbort(signal);
    if (candidate.session.id !== target.sessionId) continue;

    const { entries, byId, children } = await historyEntryIndex(
      candidate,
      target.entryId.startsWith("legacy:") || target.branchId?.startsWith("legacy:") === true,
      signal,
    );

    const targetNode = byId.get(target.entryId);
    if (!targetNode?.body) continue;
    const ancestors: HistoryEntryNode[] = [];
    const ancestrySeen = new Set<string>([targetNode.id]);
    let parentId = targetNode.parentId;
    while (parentId) {
      const parent = byId.get(parentId);
      if (!parent || ancestrySeen.has(parent.id)) break;
      ancestrySeen.add(parent.id);
      if (parent.body) ancestors.push(parent);
      parentId = parent.parentId;
    }
    ancestors.reverse();

    const anchoredPath: HistoryEntryNode[] = [];
    if (target.branchId) {
      let anchor = byId.get(target.branchId);
      const seen = new Set<string>();
      while (anchor && anchor.id !== targetNode.id && !seen.has(anchor.id)) {
        seen.add(anchor.id);
        if (anchor.body) anchoredPath.push(anchor);
        anchor = anchor.parentId ? byId.get(anchor.parentId) : undefined;
      }
      if (anchor?.id !== targetNode.id) anchoredPath.length = 0;
      else anchoredPath.reverse();
    }
    const laterBranch: HistoryEntryNode[] = anchoredPath.slice(0, WINDOW_NEIGHBORS + 1);
    const branchSeen = new Set<string>([targetNode.id, ...laterBranch.map((node) => node.id)]);
    let branchCursor = laterBranch.at(-1)?.id ?? targetNode.id;
    while (laterBranch.length < WINDOW_NEIGHBORS + 1) {
      const next = latestBodyDescendant(branchCursor, children);
      if (!next || branchSeen.has(next.id)) break;
      branchSeen.add(next.id);
      laterBranch.push(next);
      branchCursor = next.id;
    }

    // V1 histories without parent links have no branch graph; preserve their saved order.
    const hasParentLinks = entries.some((entry) => entry.parentId !== undefined);
    const ordered = hasParentLinks
      ? null
      : entries.filter((entry) => entry.body).sort((a, b) => a.offset - b.offset);
    let prior: HistoryEntryNode[];
    let after: HistoryEntryNode[];
    if (ordered) {
      const index = ordered.findIndex((entry) => entry.id === targetNode.id);
      prior = ordered.slice(Math.max(0, index - WINDOW_NEIGHBORS - 1), index);
      after = ordered.slice(index + 1, index + WINDOW_NEIGHBORS + 2);
    } else {
      prior = ancestors.slice(-(WINDOW_NEIGHBORS + 1));
      after = laterBranch;
    }
    const visiblePrior = prior.slice(-WINDOW_NEIGHBORS);
    const visibleAfter = after.slice(0, WINDOW_NEIGHBORS);
    const selectedNodes = [...visiblePrior, targetNode, ...visibleAfter];
    const branchId = target.branchId ?? target.entryId;
    const selected = await readSelectedBodies(
      candidate,
      selectedNodes,
      target,
      targetNode.id,
      hasParentLinks ? branchId : undefined,
      signal,
    );
    const messages: HistoryBodyMessage[] = [];
    for (const node of visiblePrior) {
      const body = selected.get(node.id);
      if (body) messages.push(body);
    }
    const located = selected.get(targetNode.id);
    if (!located) continue;
    messages.push(located);
    for (const node of visibleAfter) {
      const body = selected.get(node.id);
      if (body) messages.push(body);
    }
    const earlier = prior.length > WINDOW_NEIGHBORS ? prior[0] : null;
    const later = after.length > WINDOW_NEIGHBORS ? after[WINDOW_NEIGHBORS] : null;
    const neighborTarget = (node: HistoryEntryNode): SessionMessageTarget => ({
      sessionId: target.sessionId,
      entryId: node.id,
      ...(hasParentLinks ? { branchId } : {}),
    });
    return {
      session: candidate.session,
      archived: candidate.archived,
      messages,
      target,
      earlier: earlier ? neighborTarget(earlier) : null,
      later: later ? neighborTarget(later) : null,
    };
  }
  if (known) return locateSavedMessage(target, signal, false);
  if (discovered.skippedFiles)
    throw new Error("Some history files could not be read; retry message lookup");
  return null;
}
