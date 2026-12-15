import { createHash } from "node:crypto";
import { appendFile, mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Binding,
  type HistoryPage,
  type HistoryQuery,
  type HistoryTail,
  parseHistoryRecord,
  parseHistoryReply,
} from "../../shared/remote";
import { MAX_FRAME_BYTES } from "../../shared/remote/business";
import {
  HISTORY_IMAGE_BYTES,
  IMAGE_CHUNK_CHARS,
  parseRemoteImageReadResult,
} from "../../shared/remote/images";
import {
  completedHistory,
  EMPTY_TAIL,
  historyPage,
  historyRevision,
  projectHistory,
  RemoteHistoryReader,
} from "./historySync";
import * as transcriptScan from "./transcriptScan";

const binding: Binding = {
  relayInstanceId: "relay",
  desktopId: "desktop",
  deviceId: "device",
  grantId: "grant",
  grantVersion: 1,
};
const folders: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

function entry(
  index: number,
  content = `message ${index}`,
  parentId: string | null = index ? `entry-${index - 1}` : null,
) {
  return `${JSON.stringify({ type: "message", id: `entry-${index}`, parentId, message: { role: index % 2 ? "assistant" : "user", content } })}\n`;
}

async function fixture(count = 1_000) {
  const root = await mkdtemp(path.join(os.tmpdir(), "pidesk-sync-"));
  folders.push(root);
  const directory = path.join(root, "project");
  await mkdir(directory);
  const file = path.join(directory, "history.jsonl");
  await writeFile(file, Array.from({ length: count }, (_, index) => entry(index)).join(""));
  let reader = new RemoteHistoryReader();
  const read = () => reader.read(file, directory, root);
  return {
    file,
    read,
    directory,
    root,
    restart: () => {
      reader = new RemoteHistoryReader();
    },
    async query(
      direction: HistoryQuery["direction"],
      cursor: string | null = null,
      tail: HistoryTail = EMPTY_TAIL,
      scope = binding,
      limit = 50,
    ) {
      const query: HistoryQuery = {
        sessionId: "session",
        direction,
        cursor,
        limit,
        tailRevision: tail.revision,
      };
      return parseHistoryReply(historyPage(await read(), scope, query, tail), query);
    },
  };
}

function page(
  value: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>["query"]>>,
): HistoryPage {
  expect(value.status).toBe("page");
  if (value.status !== "page") throw new Error("expected page");
  return value;
}

describe("incremental desktop history", () => {
  it("syncs saved model errors even without text and preserves partial output", async () => {
    const f = await fixture(1);
    const previous = page(await f.query("latest"));
    const failures = [
      {
        content: [],
        errorMessage: "API error (503): Service temporarily unavailable /home/me/file",
      },
      { content: "partial" },
      { content: [], errorMessage: "This operation was aborted" },
      { content: [], display: false, errorMessage: "private" },
    ];
    await appendFile(
      f.file,
      failures
        .map(
          (item, i) =>
            `${JSON.stringify({
              type: "message",
              id: `entry-${i + 1}`,
              parentId: `entry-${i}`,
              message: { role: "assistant", stopReason: "error", ...item },
            })}\n`,
        )
        .join(""),
    );
    const expected = [
      {
        role: "assistant",
        modelError: true,
        text: "API error (503): Service temporarily unavailable [local path]",
      },
      { text: "partial" },
      { modelError: true, text: "" },
    ];
    expect(page(await f.query("after", previous.checkpoint)).messages).toMatchObject(expected);
    const view = await f.read();
    const query: HistoryQuery = {
      sessionId: "session",
      direction: "latest",
      cursor: null,
      limit: 50,
      tailRevision: "empty",
      contentMode: "simplified",
      projectionVersion: 1,
    };
    expect(
      page(parseHistoryReply(historyPage(view, binding, query, EMPTY_TAIL), query)).messages.slice(
        1,
      ),
    ).toMatchObject(expected);
  });

  it("preserves image-only history in both modes and resets pre-images cursors", async () => {
    const f = await fixture(0);
    const data = Buffer.from("image").toString("base64");
    await writeFile(
      f.file,
      `${JSON.stringify({ type: "message", id: "image", parentId: null, message: { role: "user", content: [{ type: "image", mimeType: "image/gif", data }] } })}\n`,
    );
    const view = await f.read();
    const info = await import("node:fs/promises").then((fs) => fs.stat(f.file));
    const hash = (...values: unknown[]) =>
      createHash("sha256").update(JSON.stringify(values)).digest("hex");
    const oldIdentity = hash(f.file, info.dev, info.ino, info.birthtimeMs);
    const oldCursor = `1.-1.${hash([binding.relayInstanceId, binding.desktopId, binding.deviceId, binding.grantId, binding.grantVersion], "session", oldIdentity, "after", -1, undefined)}`;
    for (const mode of ["full", "simplified"] as const) {
      const query: HistoryQuery = {
        sessionId: "session",
        direction: "latest",
        cursor: null,
        limit: 50,
        tailRevision: "empty",
        contentMode: mode,
        projectionVersion: 1,
      };
      const latest = page(parseHistoryReply(historyPage(view, binding, query, EMPTY_TAIL), query));
      expect(latest.messages).toMatchObject([
        { text: "", images: [{ mimeType: "image/gif", bytes: 5 }] },
      ]);
      expect(
        historyPage(view, binding, { ...query, direction: "after", cursor: oldCursor }, EMPTY_TAIL),
      ).toMatchObject({ status: "reset_required" });
    }
  });

  it("streams historical 6 MiB images and returns bounded chunks without repeating decoding", async () => {
    const f = await fixture(0);
    const reader = new RemoteHistoryReader();
    const bytes = Buffer.alloc(HISTORY_IMAGE_BYTES, 71);
    const data = bytes.toString("base64");
    const imageId = createHash("sha256").update(bytes).digest("hex");
    await writeFile(
      f.file,
      `${JSON.stringify({ type: "message", id: "image", parentId: null, message: { role: "user", content: [{ type: "image", mimeType: "image/webp", data }] } })}\n`,
    );
    const view = await reader.read(f.file, f.directory, f.root);
    expect(view.messages).toMatchObject([
      { text: "", images: [{ id: imageId, bytes: HISTORY_IMAGE_BYTES }] },
    ]);
    expect(JSON.stringify(view.messages).length).toBeLessThan(512);
    const readLine = vi.spyOn(transcriptScan, "readTranscriptLine");
    const first = parseRemoteImageReadResult(
      await reader.readImage(f.file, f.directory, f.root, imageId, 0),
    );
    expect(first.data).toBe(data.slice(0, IMAGE_CHUNK_CHARS));
    expect(first.nextOffset).toBe(IMAGE_CHUNK_CHARS);
    expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThan(MAX_FRAME_BYTES - 2048);
    const second = parseRemoteImageReadResult(
      await reader.readImage(f.file, f.directory, f.root, imageId, IMAGE_CHUNK_CHARS),
    );
    expect(second.data).toBe(data.slice(IMAGE_CHUNK_CHARS, IMAGE_CHUNK_CHARS * 2));
    expect(readLine).toHaveBeenCalledTimes(1);
    const lastOffset = data.length - IMAGE_CHUNK_CHARS;
    expect(await reader.readImage(f.file, f.directory, f.root, imageId, lastOffset)).toMatchObject({
      data: data.slice(lastOffset),
      nextOffset: null,
    });
    for (const offset of [-4, 1, data.length, Number.NaN])
      await expect(reader.readImage(f.file, f.directory, f.root, imageId, offset)).rejects.toThrow(
        "INVALID_FRAME",
      );
  });

  it("indexes a single user line with eight historical 6 MiB images within the frame budget", async () => {
    const f = await fixture(0);
    const image = {
      type: "image",
      mimeType: "image/jpeg",
      data: Buffer.alloc(HISTORY_IMAGE_BYTES, 11).toString("base64"),
    };
    await writeFile(
      f.file,
      `${JSON.stringify({ type: "message", id: "eight", parentId: null, message: { role: "user", content: Array(8).fill(image) } })}\n`,
    );
    const latest = page(await f.query("latest"));
    expect(latest.messages[0].images).toHaveLength(8);
    expect(Buffer.byteLength(JSON.stringify(latest))).toBeLessThan(MAX_FRAME_BYTES - 2048);
  });

  it("keeps image locators isolated from incomplete appends, removed branches and rewritten image bytes", async () => {
    const f = await fixture(1);
    const reader = new RemoteHistoryReader();
    const imageLine = `${JSON.stringify({ type: "message", id: "picture", parentId: "entry-0", message: { role: "user", content: [{ type: "image", mimeType: "image/png", data: "YQ==" }] } })}\n`;
    const imageId = createHash("sha256").update("a").digest("hex");
    await appendFile(f.file, imageLine.slice(0, -1));
    await expect(reader.readImage(f.file, f.directory, f.root, imageId, 0)).rejects.toThrow(
      "RESOURCE_UNAVAILABLE",
    );
    await appendFile(f.file, "\n");
    expect(await reader.readImage(f.file, f.directory, f.root, imageId, 0)).toMatchObject({
      data: "YQ==",
      nextOffset: null,
    });
    await appendFile(f.file, entry(2, "other branch", "entry-0"));
    await expect(reader.readImage(f.file, f.directory, f.root, imageId, 0)).rejects.toThrow(
      "RESOURCE_UNAVAILABLE",
    );
    await appendFile(
      f.file,
      `${JSON.stringify({ type: "label", id: "back", parentId: "picture" })}\n`,
    );
    expect(await reader.readImage(f.file, f.directory, f.root, imageId, 0)).toMatchObject({
      data: "YQ==",
    });
    await writeFile(f.file, entry(0) + imageLine.replace("YQ==", "Yg=="));
    await expect(reader.readImage(f.file, f.directory, f.root, imageId, 0)).rejects.toThrow(
      "RESOURCE_UNAVAILABLE",
    );
  });

  it("rejects a file changed after reading the indexed image line", async () => {
    const f = await fixture(0);
    const reader = new RemoteHistoryReader();
    const imageId = createHash("sha256").update("a").digest("hex");
    const content = `${JSON.stringify({ type: "message", id: "picture", parentId: null, message: { role: "user", content: [{ type: "image", mimeType: "image/png", data: "YQ==" }] } })}\n`;
    await writeFile(f.file, content);
    const readLine = transcriptScan.readTranscriptLine;
    vi.spyOn(transcriptScan, "readTranscriptLine").mockImplementationOnce(
      async (handle, locator) => {
        const line = await readLine(handle, locator);
        await appendFile(f.file, entry(2, "changed while reading", "picture"));
        return line;
      },
    );
    await expect(reader.readImage(f.file, f.directory, f.root, imageId, 0)).rejects.toThrow(
      "STATE_UNAVAILABLE",
    );
    expect(await reader.readImage(f.file, f.directory, f.root, imageId, 0)).toMatchObject({
      data: "YQ==",
    });
  });

  it("preserves padding in the final chunk and invalidates images when the file identity changes", async () => {
    const f = await fixture(0);
    const reader = new RemoteHistoryReader();
    const bytes = Buffer.alloc((IMAGE_CHUNK_CHARS / 4) * 3 + 1, 42);
    const data = bytes.toString("base64");
    const imageId = createHash("sha256").update(bytes).digest("hex");
    await writeFile(
      f.file,
      `${JSON.stringify({ type: "message", id: "picture", parentId: null, message: { role: "user", content: [{ type: "image", mimeType: "image/png", data }] } })}\n`,
    );
    const first = parseRemoteImageReadResult(
      await reader.readImage(f.file, f.directory, f.root, imageId, 0),
    );
    const last = parseRemoteImageReadResult(
      await reader.readImage(f.file, f.directory, f.root, imageId, IMAGE_CHUNK_CHARS),
    );
    expect(first.data + last.data).toBe(data);
    expect(last.data.endsWith("==")).toBe(true);
    expect(last.nextOffset).toBeNull();
    await rename(f.file, `${f.file}.old`);
    await writeFile(f.file, entry(0));
    await expect(reader.readImage(f.file, f.directory, f.root, imageId, 0)).rejects.toThrow(
      "RESOURCE_UNAVAILABLE",
    );
  });

  it("revalidates caller boundaries and directory junctions even for cached image chunks", async () => {
    const f = await fixture(0);
    const reader = new RemoteHistoryReader();
    const imageId = createHash("sha256").update("a").digest("hex");
    const content = `${JSON.stringify({ type: "message", id: "picture", parentId: null, message: { role: "user", content: [{ type: "image", mimeType: "image/png", data: "YQ==" }] } })}\n`;
    await writeFile(f.file, content);
    await reader.readImage(f.file, f.directory, f.root, imageId, 0);
    await expect(reader.readImage(f.file, f.root, f.root, imageId, 0)).rejects.toThrow(
      "RESOURCE_UNAVAILABLE",
    );
    const outside = await mkdtemp(path.join(os.tmpdir(), "pidesk-image-outside-"));
    folders.push(outside);
    await writeFile(path.join(outside, "history.jsonl"), content);
    await rename(f.directory, `${f.directory}-old`);
    await symlink(outside, f.directory, "junction");
    await expect(reader.readImage(f.file, f.directory, f.root, imageId, 0)).rejects.toThrow(
      "RESOURCE_UNAVAILABLE",
    );
  });

  it("projects completed text with stable IDs, positions and mode-bound cursors", async () => {
    const f = await fixture(2);
    const initial = await f.read();
    expect(projectHistory(initial)).toBe(initial);
    expect(projectHistory(initial, "full")).toBe(initial);
    const simple = { contentMode: "simplified" as const, projectionVersion: 1 as const };
    const query: HistoryQuery = {
      sessionId: "session",
      direction: "latest",
      cursor: null,
      limit: 50,
      tailRevision: EMPTY_TAIL.revision,
      ...simple,
    };
    const latest = page(parseHistoryReply(historyPage(initial, binding, query, EMPTY_TAIL), query));
    expect(latest).toMatchObject(simple);
    expect(latest.messages).toEqual(initial.messages);
    const after: HistoryQuery = { ...query, direction: "after", cursor: latest.checkpoint };
    const fullAfter = { ...after, contentMode: "full" as const };
    expect(historyPage(initial, binding, fullAfter, EMPTY_TAIL)).toEqual({
      status: "reset_required",
      contentMode: "full",
      projectionVersion: 1,
    });
    const legacy = page(await f.query("latest"));
    expect(
      historyPage(initial, binding, { ...after, cursor: legacy.checkpoint }, EMPTY_TAIL),
    ).toEqual({ status: "reset_required", ...simple });
    expect(
      historyPage(initial, binding, { ...fullAfter, cursor: legacy.checkpoint }, EMPTY_TAIL),
    ).toEqual({ status: "unchanged", contentMode: "full", projectionVersion: 1 });

    await appendFile(
      f.file,
      `${JSON.stringify({
        type: "message",
        id: "tool-only",
        parentId: "entry-1",
        message: { role: "toolResult", content: "private tool output" },
      })}\n`,
    );
    const tools = await f.read();
    expect(historyRevision(projectHistory(tools, "simplified"))).toBe(
      historyRevision(projectHistory(initial, "simplified")),
    );
    expect(historyPage(tools, binding, after, EMPTY_TAIL)).toEqual({
      status: "unchanged",
      ...simple,
    });
    f.restart();
    expect(historyPage(await f.read(), binding, after, EMPTY_TAIL)).toEqual({
      status: "unchanged",
      ...simple,
    });
    await appendFile(f.file, entry(3, "visible answer", "tool-only"));
    const added = page(
      parseHistoryReply(historyPage(await f.read(), binding, after, EMPTY_TAIL), after),
    );
    expect(added.messages).toMatchObject([
      { position: 2, text: "visible answer", role: "assistant" },
    ]);
    const projected = projectHistory(await f.read(), "simplified");
    expect(projectHistory(await f.read(), "simplified")).toBe(projected);
    expect(projected.messages.map((m) => m.id)).toEqual(
      (await f.read()).messages.filter((m) => m.role !== "tool").map((m) => m.id),
    );
    expect(projectHistory(projected)).toBe(await f.read());
    await appendFile(f.file, entry(4, "branched", "entry-0"));
    expect(
      historyPage(await f.read(), binding, { ...after, cursor: added.checkpoint }, EMPTY_TAIL),
    ).toEqual({ status: "reset_required", ...simple });
  });

  it("paginates simplified text in both directions without holes or generating tails", async () => {
    const f = await fixture(3);
    await appendFile(
      f.file,
      `${JSON.stringify({
        type: "message",
        id: "tool",
        parentId: "entry-2",
        message: { role: "toolResult", content: "hidden" },
      })}\n${entry(4, "after tool", "tool")}`,
    );
    const query: HistoryQuery = {
      sessionId: "session",
      direction: "latest",
      cursor: null,
      limit: 2,
      tailRevision: null,
      contentMode: "simplified",
      projectionVersion: 1,
    };
    const tail: HistoryTail = {
      revision: "generating",
      messages: [
        { id: "preview", role: "assistant", state: "running", text: "unfinished" },
        { id: "tool-preview", role: "tool", state: "running", text: "hidden" },
      ],
    };
    const view = await f.read();
    const latest = page(parseHistoryReply(historyPage(view, binding, query, tail), query));
    expect(latest.messages.map((m) => m.position)).toEqual([2, 3]);
    expect(latest.tail).toEqual(EMPTY_TAIL);
    const before: HistoryQuery = { ...query, direction: "before", cursor: latest.beforeCursor };
    const older = page(parseHistoryReply(historyPage(view, binding, before, tail), before));
    expect(older.messages.map((m) => m.position)).toEqual([0, 1]);
    expect(older.beforeCursor).toBeNull();
    expect(older).not.toHaveProperty("tail");
    const after: HistoryQuery = {
      ...query,
      direction: "after",
      cursor: latest.checkpoint,
      tailRevision: "empty",
    };
    expect(parseHistoryReply(historyPage(view, binding, after, tail), after)).toEqual({
      status: "unchanged",
      contentMode: "simplified",
      projectionVersion: 1,
    });
  });

  it("keeps simplified empty cursors stable across tool-only history and file replacement invalidates them", async () => {
    const f = await fixture(0);
    const query: HistoryQuery = {
      sessionId: "session",
      direction: "latest",
      cursor: null,
      limit: 50,
      tailRevision: "empty",
      contentMode: "simplified",
      projectionVersion: 1,
    };
    const latest = page(
      parseHistoryReply(historyPage(await f.read(), binding, query, EMPTY_TAIL), query),
    );
    const after: HistoryQuery = { ...query, direction: "after", cursor: latest.checkpoint };
    await appendFile(
      f.file,
      `${JSON.stringify({
        type: "message",
        id: "tool",
        parentId: null,
        message: { role: "toolResult", content: "hidden" },
      })}\n`,
    );
    expect(historyPage(await f.read(), binding, after, EMPTY_TAIL)).toMatchObject({
      status: "unchanged",
    });
    await rename(f.file, `${f.file}.old`);
    await writeFile(f.file, "");
    expect(historyPage(await f.read(), binding, after, EMPTY_TAIL)).toMatchObject({
      status: "reset_required",
    });
  });

  it("holds a partial tool group until all results settle and reconstructs the boundary after restart", async () => {
    const f = await fixture(1);
    const line = (id: string, parentId: string, message: unknown) =>
      `${JSON.stringify({ type: "message", id, parentId, message })}\n`;
    await appendFile(
      f.file,
      line("calls", "entry-0", {
        role: "assistant",
        content: [
          { type: "text", text: "Reading two files" },
          { type: "toolCall", id: "tool-a", name: "read", arguments: {} },
          { type: "toolCall", id: "tool-b", name: "read", arguments: {} },
        ],
      }),
    );
    const before = completedHistory(await f.read(), false);
    expect(before.messages.map((message) => message.text)).toEqual([
      "message 0",
      "Reading two files",
    ]);
    await appendFile(
      f.file,
      line("result-a", "calls", {
        role: "toolResult",
        toolCallId: "tool-a",
        toolName: "read",
        content: "first result",
      }),
    );
    const partial = await f.read();
    expect(partial.messages).toHaveLength(3);
    expect(completedHistory(partial, false).messages).toHaveLength(2);
    expect(projectHistory(completedHistory(partial, false), "simplified").messages).toEqual(
      projectHistory(before, "simplified").messages,
    );
    expect(completedHistory(partial, true).messages).toHaveLength(3);
    f.restart();
    expect(completedHistory(await f.read(), false).messages).toHaveLength(2);
    await appendFile(
      f.file,
      line("result-b", "result-a", {
        role: "toolResult",
        toolCallId: "tool-b",
        toolName: "read",
        isError: true,
        content: "second failed",
      }),
    );
    const completed = completedHistory(await f.read(), false);
    expect(completed.messages.map((message) => message.text)).toEqual([
      "message 0",
      "Reading two files",
      "first result",
      "second failed",
    ]);
    expect(completed.messages.at(-1)?.isError).toBe(true);
    expect(projectHistory(completed, "simplified").messages).toEqual(
      projectHistory(before, "simplified").messages,
    );
  });
  it("sends 50 of 1000, zero unchanged messages, then only three new messages", async () => {
    const f = await fixture();
    const latest = page(await f.query("latest"));
    expect(latest.messages.map((message) => message.position)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 950),
    );
    expect(await f.query("after", latest.checkpoint)).toEqual({ status: "unchanged" });
    await appendFile(f.file, entry(1000) + entry(1001) + entry(1002));
    const added = page(await f.query("after", latest.checkpoint));
    expect(added.messages.map((message) => message.text)).toEqual([
      "message 1000",
      "message 1001",
      "message 1002",
    ]);
    expect(added.more).toBe(false);
    expect(await f.query("after", added.checkpoint)).toEqual({ status: "unchanged" });
    const earlier = page(await f.query("before", latest.beforeCursor));
    expect(earlier.messages[0].position).toBe(900);
    expect(earlier.messages.at(-1)?.position).toBe(949);
  });

  it("preserves finite tool categories and failures through incremental history parsing", async () => {
    const f = await fixture(1);
    const latest = page(await f.query("latest"));
    await appendFile(
      f.file,
      `${JSON.stringify({
        type: "message",
        id: "tool-entry",
        parentId: "entry-0",
        message: {
          role: "toolResult",
          toolName: "mcp__private__tool",
          isError: true,
          arguments: { command: "secret command" },
          content: "tool failed",
        },
      })}\n`,
    );
    const added = page(await f.query("after", latest.checkpoint));
    expect(added.messages).toEqual([
      {
        id: expect.any(String),
        position: 1,
        role: "tool",
        text: "tool failed",
        state: "done",
        toolKind: "mcp",
        isError: true,
      },
    ]);
    expect(() =>
      parseHistoryRecord({ ...added.messages[0], toolKind: "mcp__private__tool" }),
    ).toThrow("INVALID_FRAME");
  });

  it("resumes after desktop restart and pages accumulated changes from each committed boundary", async () => {
    const f = await fixture(2);
    const latest = page(await f.query("latest"));
    await appendFile(f.file, Array.from({ length: 123 }, (_, i) => entry(i + 2)).join(""));
    f.restart();
    let checkpoint = latest.checkpoint;
    const received: string[] = [];
    for (let i = 0; i < 3; i++) {
      const next = page(await f.query("after", checkpoint));
      received.push(...next.messages.map((message) => message.id));
      checkpoint = next.checkpoint;
      expect(next.more).toBe(i < 2);
    }
    expect(new Set(received).size).toBe(123);
    expect(await f.query("after", checkpoint)).toEqual({ status: "unchanged" });
  });

  it("indexes only complete lines and preserves their identities when finishing a partial append", async () => {
    const f = await fixture(2);
    const initial = await f.read();
    const next = entry(2);
    await appendFile(f.file, next.slice(0, 10));
    expect((await f.read()).messages).toEqual(initial.messages);
    await appendFile(f.file, next.slice(10));
    const complete = await f.read();
    expect(complete.messages.slice(0, 2)).toEqual(initial.messages);
    expect(complete.messages[2].text).toBe("message 2");
    expect(await f.read()).toBe(complete);
  });

  it("invalidates rewritten prefixes, truncations and replaced files even when a final entry id survives", async () => {
    const f = await fixture(3);
    const latest = page(await f.query("latest"));
    await writeFile(f.file, entry(0, "rewritten") + entry(1) + entry(2));
    expect(await f.query("after", latest.checkpoint)).toEqual({ status: "reset_required" });
    const rewritten = page(await f.query("latest"));
    await writeFile(f.file, entry(0));
    expect(await f.query("after", rewritten.checkpoint)).toEqual({ status: "reset_required" });
    const truncated = page(await f.query("latest"));
    await rename(f.file, `${f.file}.old`);
    await writeFile(f.file, entry(0));
    expect(await f.query("after", truncated.checkpoint)).toEqual({ status: "reset_required" });
  });

  it("follows parentId to the active branch and keeps compaction metadata out of the visible transcript", async () => {
    const f = await fixture(3);
    const latest = page(await f.query("latest"));
    await appendFile(f.file, entry(3, "new branch", "entry-0"));
    expect(await f.query("after", latest.checkpoint)).toEqual({ status: "reset_required" });
    expect((await f.read()).messages.map((message) => message.text)).toEqual([
      "message 0",
      "new branch",
    ]);
    const switched = page(await f.query("latest"));
    await appendFile(
      f.file,
      `${JSON.stringify({ type: "compaction", id: "compact", parentId: "entry-3", summary: "private" })}\n`,
    );
    expect(await f.query("after", switched.checkpoint)).toEqual({ status: "unchanged" });
    await appendFile(f.file, entry(4, "continued", "compact"));
    expect(
      page(await f.query("after", switched.checkpoint)).messages.map((message) => message.text),
    ).toEqual(["continued"]);
  });

  it("scopes cursors to the grant, direction and session, rather than trusting positions", async () => {
    const f = await fixture(100);
    const latest = page(await f.query("latest"));
    expect(await f.query("after", latest.beforeCursor)).toEqual({ status: "reset_required" });
    expect(
      await f.query("after", latest.checkpoint, EMPTY_TAIL, { ...binding, grantId: "other" }),
    ).toEqual({ status: "reset_required" });
    const query: HistoryQuery = {
      sessionId: "other",
      direction: "after",
      cursor: latest.checkpoint,
      limit: 50,
      tailRevision: null,
    };
    expect(historyPage(await f.read(), binding, query, EMPTY_TAIL)).toEqual({
      status: "reset_required",
    });
  });

  it("returns a stable empty checkpoint and starts with the first appended message", async () => {
    const f = await fixture(0);
    const latest = page(await f.query("latest"));
    expect(latest.messages).toEqual([]);
    expect(await f.query("after", latest.checkpoint)).toEqual({ status: "unchanged" });
    await appendFile(f.file, entry(0));
    expect(page(await f.query("after", latest.checkpoint)).messages[0].position).toBe(0);
  });

  it("respects frame budgets for long unicode messages and transmits a live tail only when it changed", async () => {
    const f = await fixture(0);
    await writeFile(
      f.file,
      Array.from({ length: 20 }, (_, index) => entry(index, "文😀".repeat(2_000))).join(""),
    );
    const tail: HistoryTail = {
      revision: "tail-v1",
      messages: [{ id: "partial", role: "assistant", text: "partial", state: "running" }],
    };
    const query: HistoryQuery = {
      sessionId: "session",
      direction: "latest",
      cursor: null,
      limit: 50,
      tailRevision: null,
    };
    const reply = historyPage(await f.read(), binding, query, tail);
    expect(Buffer.byteLength(JSON.stringify(reply))).toBeLessThan(MAX_FRAME_BYTES - 2_048);
    const latest = page(parseHistoryReply(reply, query));
    expect(latest.tail).toEqual(tail);
    expect(await f.query("after", latest.checkpoint, tail)).toEqual({ status: "unchanged" });
    const next = { ...query, direction: "after" as const, cursor: latest.checkpoint };
    expect(parseHistoryReply(historyPage(await f.read(), binding, next, tail), next)).toEqual({
      status: "unchanged",
      tail,
    });
  });
});
