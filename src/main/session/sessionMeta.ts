import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  REMOTE_THINKING_LEVELS,
  type RemoteSessionConfiguration,
} from "../../shared/remote/business";
import { VIEW_SESSION_OWNER_ENTRY_TYPE, type ViewSessionOwner } from "../../shared/view";
import { remoteModelFailure } from "../remote/sanitize";

export interface SessionHeader {
  type: "session";
  id: string;
  timestamp: string;
  /** pi --fork 生成的新头指向原会话。 */
  parentSession?: string;
  /** 会话工作目录；pi v3 起 JSONL 头部携带，旧文件可能缺失。 */
  cwd?: string;
}

export interface SessionNameScan {
  /** 本次扫描区间内是否出现过 session_info（空名也算出现，用于覆盖旧值）。 */
  found: boolean;
  /** 最后一条 session_info 的名字；空串表示显式清除。 */
  value: string | null;
}

export interface UserMessageScan {
  found: boolean;
  value: string | null;
}

export interface SessionScanResult {
  header: SessionHeader | null;
  firstUserMessage: string | null;
  /** 最新用户消息；增量扫描时只包含本次新增部分。 */
  latestUserMessage: UserMessageScan;
  /** Last visible user/assistant message in this scan interval; no body is retained. */
  conversationActivity: string | null;
  /** Latest non-linear parent change; enables precise branch reconciliation without tool bodies. */
  branchActivity: string | null;
  leafId: string | null;
  sessionName: SessionNameScan;
  /** 本次扫描区间内最后一个有效的面板归属；无效条目不会清除已有归属。 */
  viewOwner: ViewSessionOwner | null;
  /** Valid configuration changes in this scan interval only. */
  configuration: RemoteSessionConfiguration;
  /**
   * 本次扫描区间内最后一条 message 条目的时间（Unix ms）。
   * 只用来表示「会话最近活跃」，改名 / 切模型这类元数据追加不算。
   */
  lastActivityAt: number | null;
  /** 最后一个完整换行之后的绝对字节偏移，下次可从该处增量扫描。 */
  scannedBytes: number;
}

/** 首条用户消息只在前 256KB 内查找；最新提示词仅保留 256 个字符。 */
export const SESSION_HEAD_SCAN_BYTES = 256 * 1024;
export const SESSION_PREVIEW_MAX_LENGTH = 256;

/**
 * 行内预筛针：先按字节找特征再解码，图片 / 大工具结果那种几 MB 的行
 * 绝大多数既不解析也不生成字符串。针与 pi 的 JSON.stringify 键序一致。
 */
const SESSION_INFO_NEEDLE = Buffer.from('"type":"session_info"');
const VIEW_OWNER_NEEDLE = Buffer.from(VIEW_SESSION_OWNER_ENTRY_TYPE);
const USER_ROLE_NEEDLE = Buffer.from('"role":"user"');
const ASSISTANT_ROLE_NEEDLE = Buffer.from('"role":"assistant"');
const MESSAGE_PREFIX = Buffer.from('{"type":"message"');
const TIMESTAMP_FIELD = '"timestamp":"';

/** 条目时间戳固定出现在 id / parentId 之后，256 字节足够覆盖前缀。 */
const TIMESTAMP_PREFIX_BYTES = 256;
const ENTRY_LINK_PREFIX =
  /^\s*\{\s*"type"\s*:\s*"[^"\\]*"\s*,\s*"id"\s*:\s*("(?:[^"\\]|\\.)*")\s*,\s*"parentId"\s*:\s*(null|"(?:[^"\\]|\\.)*")/;

// Configuration entries are small; never decode a message body to find metadata.
const CONFIGURATION_MAX_BYTES = 16 * 1024;
const CONFIGURATION_PREFIX = /^\s*\{\s*"type"\s*:\s*"(?:model_change|thinking_level_change)"/;

/** 与 pi `appendSessionInfo` / `getSessionName` 一致：换行压成空格、trim，空串视为未命名。 */
export function normalizeSessionName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/[\r\n]+/g, " ").trim();
  return normalized.length > 0 ? normalized : null;
}

export function extractUserText(
  content: unknown,
  maxLength = Number.POSITIVE_INFINITY,
): string | null {
  if (typeof content === "string") return content.slice(0, maxLength);
  if (Array.isArray(content)) {
    const parts: string[] = [];
    let remaining = maxLength;
    for (const block of content) {
      if (
        typeof block !== "object" ||
        block === null ||
        (block as { type?: string }).type !== "text" ||
        typeof (block as { text?: unknown }).text !== "string"
      )
        continue;
      if (parts.length > 0) {
        if (remaining <= 0) break;
        parts.push("\n");
        remaining--;
      }
      const text = (block as { text: string }).text;
      parts.push(text.slice(0, remaining));
      remaining -= Math.min(text.length, remaining);
      if (remaining <= 0) break;
    }
    return parts.length > 0 ? parts.join("") : null;
  }
  return null;
}

/** 从 message 行前缀取条目时间戳；格式不认识就返回 null（只影响「最近活跃」）。 */
function readEntryTimestamp(line: Buffer): string | null {
  const prefix = (
    line.length > TIMESTAMP_PREFIX_BYTES ? line.subarray(0, TIMESTAMP_PREFIX_BYTES) : line
  ).toString("utf8");
  const start = prefix.indexOf(TIMESTAMP_FIELD);
  if (start === -1) return null;
  const valueStart = start + TIMESTAMP_FIELD.length;
  const end = prefix.indexOf('"', valueStart);
  return end === -1 ? null : prefix.slice(valueStart, end);
}

export interface SessionScanOptions {
  /** Inclusive byte boundary from a previously observed file version. */
  end?: number;
  /** Reject oversized complete or partial records before concatenating or decoding. */
  maxRecordBytes?: number;
  /** Bound retained first-user text for callers that only need a list preview. */
  previewMaxLength?: number;
  /** Previously scanned leaf, so a new metadata-only branch is visible during append scans. */
  previousLeafId?: string | null;
}

/**
 * 流式扫描 JSONL 元数据（header / 用户消息 / 会话名 / 面板归属 / 最后消息时间）。
 *
 * `startOffset > 0` 时只解析追加区间：header 与首条用户消息不重复提取，
 * latestUserMessage 返回该区间内最新用户提示词（found=false 表示未新增）。
 * 只消费到最后一个完整换行为止；写了一半的行留到下次扫描。
 *
 * 逐行迭代按「块 + carry」收集，跨块超长行只在拿到换行时 concat 一次，
 * 避免把逐块增长的 pending 反复拼接（8MB 单行会退化成 O(n²) 拷贝）。
 */
export async function scanSessionFile(
  file: string,
  startOffset = 0,
  signal?: AbortSignal,
  options: SessionScanOptions = {},
): Promise<SessionScanResult> {
  const offset = Math.max(0, startOffset);
  let header: SessionHeader | null = null;
  let firstUserMessage: string | null = null;
  let conversationActivity: string | null = null;
  let branchActivity: string | null = null;
  let leafId = options.previousLeafId ?? null;
  let leafKnown = offset === 0 || options.previousLeafId !== undefined;
  const latestUserMessageLine: { value: Buffer | null } = { value: null };
  const configuration: RemoteSessionConfiguration = {};
  let nameFound = false;
  let nameValue: string | null = null;
  let viewOwner: ViewSessionOwner | null = null;
  let lastMessageTimestamp: string | null = null;
  let scannedBytes = offset;
  let lineStart = offset;
  let sawFirstLine = offset > 0;

  const processLine = (line: Buffer, lineStartAbs: number): void => {
    // pi serializes these fields ahead of message bodies, including very large tool results.
    const link = ENTRY_LINK_PREFIX.exec(line.subarray(0, 512).toString("utf8"));
    if (link) {
      try {
        const entryId = JSON.parse(link[1]) as string;
        const parentId = JSON.parse(link[2]) as string | null;
        if (leafKnown && parentId !== leafId)
          branchActivity = createHash("sha256")
            .update(JSON.stringify([lineStartAbs, entryId, parentId]))
            .digest("hex");
        leafId = entryId;
        leafKnown = true;
      } catch {
        // Corrupt entry IDs do not invalidate metadata from earlier complete records.
      }
    }
    if (!sawFirstLine) {
      const trimmed = line.toString("utf8").trim();
      if (trimmed) {
        sawFirstLine = true;
        try {
          const parsed = JSON.parse(trimmed) as Partial<SessionHeader> & { type?: unknown };
          if (parsed.type === "session" && typeof parsed.id === "string") {
            header = parsed as SessionHeader;
          }
        } catch {
          // 首行损坏时保持 header=null
        }
      }
    }
    if (
      line.length <= CONFIGURATION_MAX_BYTES &&
      CONFIGURATION_PREFIX.test(line.subarray(0, TIMESTAMP_PREFIX_BYTES).toString("utf8"))
    ) {
      try {
        const entry = JSON.parse(line.toString("utf8")) as {
          type?: unknown;
          modelId?: unknown;
          thinkingLevel?: unknown;
        };
        if (
          entry.type === "model_change" &&
          typeof entry.modelId === "string" &&
          entry.modelId.trim()
        )
          configuration.modelLabel = entry.modelId;
        if (entry.type === "thinking_level_change") {
          const level = REMOTE_THINKING_LEVELS.find((value) => value === entry.thinkingLevel);
          if (level !== undefined) configuration.thinkingLevel = level;
        }
      } catch {
        // Ignore incomplete or malformed metadata without losing the last valid configuration.
      }
    }
    const rolePrefix = line.subarray(0, 512);
    if (rolePrefix.includes(USER_ROLE_NEEDLE) || rolePrefix.includes(ASSISTANT_ROLE_NEEDLE)) {
      try {
        const entry = JSON.parse(line.toString("utf8")) as {
          type?: unknown;
          id?: unknown;
          display?: unknown;
          message?: {
            role?: string;
            content?: unknown;
            display?: unknown;
            stopReason?: unknown;
            errorMessage?: unknown;
          };
        };
        const message = entry.message;
        if (
          entry.type === "message" &&
          (message?.role === "user" || message?.role === "assistant") &&
          entry.display !== false &&
          message.display !== false
        ) {
          const text = extractUserText(message.content);
          const hasImages =
            message.role === "user" &&
            Array.isArray(message.content) &&
            message.content.some((block: unknown) => {
              if (!block || typeof block !== "object") return false;
              const image = block as { type?: unknown; data?: unknown };
              return (
                image.type === "image" && typeof image.data === "string" && image.data.length > 0
              );
            });
          const failure = remoteModelFailure(message);
          if (text?.trim() || hasImages || failure !== undefined)
            conversationActivity = createHash("sha256")
              .update(JSON.stringify([lineStartAbs, entry.id, message.role, text]))
              .update(hasImages ? line : "")
              .update(failure === undefined ? "" : JSON.stringify(["error", failure]))
              .digest("hex");
        }
        if (entry.message?.role === "user") {
          if (firstUserMessage === null && offset === 0 && lineStartAbs < SESSION_HEAD_SCAN_BYTES)
            firstUserMessage = extractUserText(entry.message.content, options.previewMaxLength);
          latestUserMessageLine.value = line;
        }
      } catch {
        // 跳过无法解析的行
      }
    }
    if (line.includes(SESSION_INFO_NEEDLE)) {
      try {
        const entry = JSON.parse(line.toString("utf8")) as { type?: unknown; name?: unknown };
        if (entry.type === "session_info") {
          nameFound = true;
          nameValue = normalizeSessionName(entry.name);
        }
      } catch {
        // 跳过无法解析的行
      }
    }
    if (line.includes(VIEW_OWNER_NEEDLE)) {
      try {
        const entry = JSON.parse(line.toString("utf8")) as {
          type?: unknown;
          customType?: unknown;
          data?: { panelId?: unknown; rootSessionId?: unknown } | null;
        };
        if (
          entry.type === "custom" &&
          entry.customType === VIEW_SESSION_OWNER_ENTRY_TYPE &&
          typeof entry.data?.panelId === "string" &&
          entry.data.panelId.trim().length > 0 &&
          typeof entry.data.rootSessionId === "string" &&
          entry.data.rootSessionId.trim().length > 0
        ) {
          viewOwner = {
            panelId: entry.data.panelId,
            rootSessionId: entry.data.rootSessionId,
          };
        }
      } catch {
        // 损坏或不完整的归属标记不能隐藏普通会话
      }
    }
    if (
      line.length >= MESSAGE_PREFIX.length &&
      line.subarray(0, MESSAGE_PREFIX.length).equals(MESSAGE_PREFIX)
    ) {
      const timestamp = readEntryTimestamp(line);
      if (timestamp) lastMessageTimestamp = timestamp;
    }
  };

  if (signal?.aborted) throw new Error("Session metadata scan superseded");
  const stream = createReadStream(file, { start: offset, end: options.end });
  const maxRecordBytes = options.maxRecordBytes ?? Number.POSITIVE_INFINITY;
  /** 尚未遇到换行的行片段；跨块拼接只发生在整行收齐时。 */
  let carry: Buffer[] = [];
  let carryLength = 0;
  for await (const chunk of stream) {
    if (signal?.aborted) throw new Error("Session metadata scan superseded");
    const chunkBuffer = chunk as Buffer;
    let pos = 0;
    for (;;) {
      const newlineIndex = chunkBuffer.indexOf(0x0a, pos);
      if (newlineIndex === -1) break;
      const piece = chunkBuffer.subarray(pos, newlineIndex);
      if (carryLength + piece.length > maxRecordBytes)
        throw new Error("History JSONL record exceeds read budget");
      let line = piece;
      if (carryLength > 0) {
        carry.push(piece);
        line = Buffer.concat(carry, carryLength + piece.length);
        carry = [];
        carryLength = 0;
      }
      processLine(line, lineStart);
      lineStart += line.length + 1;
      scannedBytes = lineStart;
      pos = newlineIndex + 1;
    }
    if (pos < chunkBuffer.length) {
      const rest = chunkBuffer.subarray(pos);
      if (carryLength + rest.length > maxRecordBytes)
        throw new Error("History JSONL record exceeds read budget");
      carry.push(rest);
      carryLength += rest.length;
    }
  }

  let latestUserMessage: SessionScanResult["latestUserMessage"] = { found: false, value: null };
  const latestUserLine = latestUserMessageLine.value;
  if (latestUserLine) {
    try {
      const entry = JSON.parse(latestUserLine.toString("utf8")) as {
        message?: { role?: string; content?: unknown };
      };
      if (entry.message?.role === "user") {
        latestUserMessage = {
          found: true,
          value: extractUserText(entry.message.content, SESSION_PREVIEW_MAX_LENGTH),
        };
      }
    } catch {
      // 跳过无法解析的行
    }
  }
  const parsedActivity = lastMessageTimestamp ? Date.parse(lastMessageTimestamp) : Number.NaN;

  return {
    header,
    firstUserMessage,
    latestUserMessage,
    conversationActivity,
    branchActivity,
    leafId,
    sessionName: { found: nameFound, value: nameValue },
    viewOwner,
    configuration,
    lastActivityAt: Number.isNaN(parsedActivity) ? null : parsedActivity,
    scannedBytes,
  };
}
