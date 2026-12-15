import { byteLength, exact, fail, id, record } from "./contract";
import { HISTORY_IMAGE_BYTES, type RemoteImage } from "./images";
import { isRemoteToolKind, type RemoteToolKind } from "./toolKind";

export const HISTORY_PAGE_LIMIT = 50;
export const HISTORY_CURSOR_LIMIT = 160;
export const HISTORY_TAIL_BYTES = 8 * 1024;
export const HISTORY_TEXT_LIMIT = 6_000;
export const HISTORY_PROJECTION_VERSION = 1;
export type HistoryContentMode = "full" | "simplified";

export interface HistoryProjection {
  contentMode: HistoryContentMode;
  projectionVersion: typeof HISTORY_PROJECTION_VERSION;
}

/** Omitted projection fields preserve the original full-history contract and checkpoints. */
export function parseHistoryProjection(
  value: Record<string, unknown>,
): HistoryProjection | undefined {
  const mode = Object.hasOwn(value, "contentMode");
  const version = Object.hasOwn(value, "projectionVersion");
  if (!mode && !version) return undefined;
  if (
    !mode ||
    !version ||
    (value.contentMode !== "full" && value.contentMode !== "simplified") ||
    value.projectionVersion !== HISTORY_PROJECTION_VERSION
  )
    return fail("VERSION_MISMATCH");
  return { contentMode: value.contentMode, projectionVersion: HISTORY_PROJECTION_VERSION };
}

export interface HistoryMessage {
  id: string;
  role: "user" | "assistant" | "tool";
  text: string;
  images?: RemoteImage[];
  state: "done" | "running";
  toolKind?: RemoteToolKind;
  /** Legacy label accepted from older desktop versions. */
  toolName?: string;
  isError?: boolean;
  /** Committed assistant failure. Empty text means only the localized label is available. */
  modelError?: true;
}

export interface HistoryRecord extends HistoryMessage {
  position: number;
  state: "done";
}

export interface HistoryTail {
  revision: string;
  messages: HistoryMessage[];
}

export interface HistoryQuery extends Partial<HistoryProjection> {
  sessionId: string;
  direction: "latest" | "after" | "before";
  cursor: string | null;
  limit: number;
  tailRevision: string | null;
}

export interface HistoryPage extends Partial<HistoryProjection> {
  status: "page";
  messages: HistoryRecord[];
  checkpoint: string | null;
  beforeCursor: string | null;
  more: boolean;
  tail?: HistoryTail;
}

export type HistoryReply =
  | HistoryPage
  | ({ status: "unchanged"; tail?: HistoryTail } & Partial<HistoryProjection>)
  | ({ status: "reset_required" } & Partial<HistoryProjection>);

function cursor(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.length === 0 || value.length > HISTORY_CURSOR_LIMIT)
    return fail("INVALID_CURSOR");
  return value;
}

export function parseHistoryQuery(value: unknown): HistoryQuery {
  const raw = record(value);
  const projection = parseHistoryProjection(raw);
  const r = exact(raw, [
    "sessionId",
    "direction",
    "cursor",
    "limit",
    "tailRevision",
    ...(projection ? ["contentMode", "projectionVersion"] : []),
  ]);
  const direction = r.direction;
  const limit = r.limit;
  if (
    (direction !== "latest" && direction !== "after" && direction !== "before") ||
    typeof limit !== "number" ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > HISTORY_PAGE_LIMIT
  )
    return fail("INVALID_FRAME");
  const anchor = cursor(r.cursor);
  if ((direction === "latest") !== (anchor === null)) return fail("INVALID_CURSOR");
  return {
    sessionId: id(r.sessionId),
    direction,
    limit,
    cursor: anchor,
    tailRevision: r.tailRevision === null ? null : id(r.tailRevision),
    ...projection,
  };
}

function message(value: unknown, committed = false): HistoryMessage {
  const r = record(value);
  const { role, state, text, toolKind, toolName, isError } = r;
  let images: RemoteImage[] | undefined;
  if (Object.hasOwn(r, "images")) {
    if (role !== "user" || !Array.isArray(r.images) || r.images.length > 8)
      return fail("INVALID_FRAME");
    images = r.images.map((value) => {
      const image = exact(value, ["id", "mimeType", "bytes"]);
      if (
        typeof image.id !== "string" ||
        !/^[0-9a-f]{64}$/.test(image.id) ||
        (image.mimeType !== "image/jpeg" &&
          image.mimeType !== "image/png" &&
          image.mimeType !== "image/gif" &&
          image.mimeType !== "image/webp") ||
        typeof image.bytes !== "number" ||
        !Number.isSafeInteger(image.bytes) ||
        image.bytes < 1 ||
        image.bytes > HISTORY_IMAGE_BYTES
      )
        return fail("INVALID_FRAME");
      return { id: image.id, mimeType: image.mimeType, bytes: image.bytes };
    });
  }
  if (
    (role !== "user" && role !== "assistant" && role !== "tool") ||
    (state !== "done" && state !== "running") ||
    typeof text !== "string" ||
    text.length > HISTORY_TEXT_LIMIT ||
    (toolKind !== undefined && !isRemoteToolKind(toolKind)) ||
    (toolName !== undefined && (typeof toolName !== "string" || toolName.length > 120)) ||
    (Object.hasOwn(r, "modelError") &&
      (!committed ||
        role !== "assistant" ||
        state !== "done" ||
        r.modelError !== true ||
        toolKind !== undefined ||
        toolName !== undefined ||
        isError !== undefined)) ||
    (isError !== undefined && typeof isError !== "boolean")
  )
    return fail("INVALID_FRAME");
  return {
    id: id(r.id),
    role,
    state,
    text,
    ...(images ? { images } : {}),
    ...(toolKind !== undefined ? { toolKind } : {}),
    ...(toolName !== undefined ? { toolName } : {}),
    ...(r.modelError === true ? { modelError: true } : {}),
    ...(isError === true ? { isError } : {}),
  };
}

export function parseHistoryRecord(value: unknown): HistoryRecord {
  const r = record(value);
  const item = message(r, true);
  if (
    item.state !== "done" ||
    typeof r.position !== "number" ||
    !Number.isSafeInteger(r.position) ||
    r.position < 0
  )
    return fail("INVALID_FRAME");
  return { ...item, state: "done", position: r.position };
}

export function parseHistoryReply(value: unknown, query: HistoryQuery): HistoryReply {
  const r = record(value);
  const requested = parseHistoryProjection({ ...query });
  const projection = parseHistoryProjection(r);
  if (requested && (!projection || requested.contentMode !== projection.contentMode))
    return fail("VERSION_MISMATCH");
  if (!requested && projection) return fail("INVALID_FRAME");
  const projectionKeys = projection ? ["contentMode", "projectionVersion"] : [];
  if (r.status === "reset_required") {
    exact(r, ["status", ...projectionKeys]);
    return query.direction === "latest"
      ? fail("INVALID_FRAME")
      : { status: "reset_required", ...projection };
  }
  let tail: HistoryTail | undefined;
  if (Object.hasOwn(r, "tail")) {
    const t = exact(r.tail, ["revision", "messages"]);
    if (query.direction === "before" || !Array.isArray(t.messages) || t.messages.length > 4)
      return fail("INVALID_FRAME");
    if (byteLength(JSON.stringify(t)) > HISTORY_TAIL_BYTES) return fail("FRAME_TOO_LARGE");
    tail = { revision: id(t.revision), messages: t.messages.map((item) => message(item)) };
    if (requested?.contentMode === "simplified" && tail.messages.length > 0)
      return fail("INVALID_FRAME");
  }
  const extra = [...projectionKeys, ...(tail ? ["tail"] : [])];
  if (r.status === "unchanged") {
    exact(r, ["status", ...extra]);
    return query.direction === "after"
      ? { status: "unchanged", ...projection, ...(tail ? { tail } : {}) }
      : fail("INVALID_FRAME");
  }
  exact(r, ["status", "messages", "checkpoint", "beforeCursor", "more", ...extra]);
  if (
    r.status !== "page" ||
    !Array.isArray(r.messages) ||
    r.messages.length > query.limit ||
    typeof r.more !== "boolean" ||
    (query.direction !== "latest" && r.messages.length === 0)
  )
    return fail("INVALID_FRAME");
  const checkpoint = cursor(r.checkpoint);
  if ((query.direction === "before") !== (checkpoint === null) || checkpoint === query.cursor)
    return fail("INVALID_CURSOR");
  const beforeCursor = cursor(r.beforeCursor);
  if (query.direction === "before" && beforeCursor === query.cursor) return fail("INVALID_CURSOR");
  const messages = r.messages.map(parseHistoryRecord);
  if (
    requested?.contentMode === "simplified" &&
    messages.some(
      (item) =>
        item.role === "tool" ||
        item.toolKind !== undefined ||
        item.toolName !== undefined ||
        item.isError !== undefined,
    )
  )
    return fail("INVALID_FRAME");
  const first = messages[0]?.position;
  if (
    messages.some((m, i) => m.position !== (first ?? 0) + i) ||
    new Set(messages.map((m) => m.id)).size !== messages.length ||
    (first === undefined || first === 0) !== (beforeCursor === null) ||
    (query.direction !== "after" && r.more)
  )
    return fail("INVALID_FRAME");
  return {
    status: "page",
    messages,
    checkpoint,
    beforeCursor,
    more: r.more,
    ...projection,
    ...(tail ? { tail } : {}),
  };
}
