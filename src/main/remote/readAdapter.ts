import { createHash } from "node:crypto";
import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { HISTORY_TEXT_LIMIT } from "../../shared/remote/history";
import { HISTORY_IMAGE_BYTES, type RemoteImage } from "../../shared/remote/images";
import { classifyRemoteTool } from "../../shared/remote/toolKind";
import { containsDesktopContext } from "./desktopPrivacy";
import type { RemoteMessage } from "./readOnlyBridge";
import { remoteModelFailure, sanitizeRemoteText } from "./sanitize";
import { scanTranscript, TRANSCRIPT_SCAN_BYTES } from "./transcriptScan";

/** Whole-file scan budget; scanning uses fixed-size blocks and bounded lines. */
export const REMOTE_HISTORY_BYTES = TRANSCRIPT_SCAN_BYTES;
const MAX_MESSAGES = 2_000;

function inside(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return (
    !!relative &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/** Resolve both the catalog directory and its file, rejecting symlinks outside the session tree. */
export async function remoteSessionFile(
  file: string,
  directory: string,
  sessionRoot: string,
): Promise<string> {
  const [root, dir, resolved] = await Promise.all([
    realpath(sessionRoot),
    realpath(directory),
    realpath(file),
  ]);
  if (
    !inside(root, dir) ||
    !inside(root, resolved) ||
    path.dirname(resolved) !== dir ||
    path.extname(resolved).toLowerCase() !== ".jsonl"
  ) {
    throw new Error("RESOURCE_UNAVAILABLE");
  }
  const info = await stat(resolved);
  if (!info.isFile()) throw new Error("RESOURCE_UNAVAILABLE");
  return resolved;
}

/** Validate canonical base64 before decoding; Node's permissive decoder alone is insufficient. */
export function remoteUserImages(value: unknown): { image: RemoteImage; data: string }[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const item = value as Record<string, unknown>;
  if (item.role !== "user" || item.display === false || !Array.isArray(item.content)) return [];
  const images: { image: RemoteImage; data: string }[] = [];
  for (const block of item.content) {
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    const part = block as Record<string, unknown>;
    const { data, mimeType } = part;
    if (
      part.type !== "image" ||
      !["image/jpeg", "image/png", "image/gif", "image/webp"].includes(String(mimeType)) ||
      typeof data !== "string" ||
      !data.length ||
      data.length % 4 !== 0 ||
      data.length > Math.ceil(HISTORY_IMAGE_BYTES / 3) * 4 ||
      /[^A-Za-z0-9+/=]/.test(data)
    )
      continue;
    const decoded = Buffer.from(data, "base64");
    if (
      !decoded.length ||
      decoded.length > HISTORY_IMAGE_BYTES ||
      decoded.toString("base64") !== data
    )
      continue;
    images.push({
      image: {
        id: createHash("sha256").update(decoded).digest("hex"),
        mimeType: mimeType as RemoteImage["mimeType"],
        bytes: decoded.length,
      },
      data,
    });
    if (images.length === 8) break;
  }
  return images;
}

/** Keep user image descriptions and visible text; image bodies never enter history pages. */
export function projectRemoteMessages(
  raw: readonly unknown[],
  running = false,
  desktopPrivate = false,
): (RemoteMessage & { images?: RemoteImage[] })[] {
  const messages: (RemoteMessage & { images?: RemoteImage[] })[] = [];
  for (const [index, value] of raw.entries()) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    desktopPrivate ||= containsDesktopContext(item);
    if (item.display === false || !["user", "assistant", "toolResult"].includes(String(item.role)))
      continue;
    const role = item.role === "toolResult" ? "tool" : (item.role as "user" | "assistant");
    const body =
      desktopPrivate && role !== "user"
        ? "Desktop activity is available on this computer."
        : sanitizeRemoteText(
            typeof item.content === "string"
              ? item.content
              : (Array.isArray(item.content) ? item.content : [])
                  .flatMap((block: unknown) => {
                    if (!block || typeof block !== "object") return [];
                    const part = block as Record<string, unknown>;
                    return part.type === "text" && typeof part.text === "string" ? [part.text] : [];
                  })
                  .join("\n"),
          );
    const toolKind =
      !desktopPrivate && role === "tool" && typeof item.toolName === "string"
        ? classifyRemoteTool(item.toolName)
        : undefined;
    const isError = !desktopPrivate && role === "tool" && item.isError === true;
    const images = remoteUserImages(item).map(({ image }) => image);
    const failure = desktopPrivate ? undefined : remoteModelFailure(item);
    const length = body.trim() || images.length ? Math.max(body.length, 1) : 0;
    const preview =
      running &&
      role === "assistant" &&
      item.stopReason !== "error" &&
      item.stopReason !== "aborted";
    for (let start = 0; start < length; start += HISTORY_TEXT_LIMIT) {
      messages.push({
        id: `m_${index}_${start}`,
        role,
        text: body.slice(start, start + HISTORY_TEXT_LIMIT),
        ...(start === 0 && images.length ? { images } : {}),
        ...(toolKind ? { toolKind } : {}),
        state: preview && start + HISTORY_TEXT_LIMIT >= body.length ? "running" : "done",
        ...(isError ? { isError: true } : {}),
      });
    }
    if (failure !== undefined) {
      messages.push({
        id: `m_${index}_error`,
        role: "assistant",
        state: "done",
        modelError: true,
        text: failure,
      });
    }
  }
  return messages;
}

/** Read through a bounded handle and recheck the real path before returning any projected text. */
export async function readRemoteHistory(
  file: string,
  directory: string,
  sessionRoot: string,
): Promise<RemoteMessage[]> {
  const resolved = await remoteSessionFile(file, directory, sessionRoot);
  const handle = await open(resolved, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > REMOTE_HISTORY_BYTES) throw new Error("RESOURCE_UNAVAILABLE");
    const messages: ReturnType<typeof projectRemoteMessages>[] = [];
    let desktopPrivate = false;
    await scanTranscript(
      handle,
      info.size,
      (line) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          return;
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
        const entry = parsed as Record<string, unknown>;
        if (entry.type === "branch_summary") desktopPrivate = true;
        if (entry.type === "message" && entry.display !== false) {
          desktopPrivate ||= containsDesktopContext(entry.message);
          // Project immediately so the bounded legacy window never retains base64.
          messages.push(projectRemoteMessages([entry.message], false, desktopPrivate));
          if (messages.length > MAX_MESSAGES) messages.splice(0, messages.length - MAX_MESSAGES);
        }
      },
      0,
      undefined,
      true,
    );
    if ((await remoteSessionFile(file, directory, sessionRoot)) !== resolved)
      throw new Error("RESOURCE_UNAVAILABLE");
    const current = await stat(resolved);
    if (
      current.dev !== info.dev ||
      current.ino !== info.ino ||
      current.birthtimeMs !== info.birthtimeMs
    )
      throw new Error("RESOURCE_UNAVAILABLE");
    if (
      current.size !== info.size ||
      current.mtimeMs !== info.mtimeMs ||
      current.ctimeMs !== info.ctimeMs
    )
      throw new Error("STATE_UNAVAILABLE");
    return messages.flatMap((parts, index) =>
      parts.map((message) => ({ ...message, id: message.id.replace(/^m_0_/, `m_${index}_`) })),
    );
  } finally {
    await handle.close();
  }
}
