import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rename, rm, symlink, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HISTORY_IMAGE_BYTES } from "../../shared/remote/images";
import {
  projectRemoteMessages,
  REMOTE_HISTORY_BYTES,
  readRemoteHistory,
  remoteSessionFile,
} from "./readAdapter";

const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function fixture() {
  const base = await mkdtemp(path.join(os.tmpdir(), "pidesk-remote-"));
  temporary.push(base);
  const root = path.join(base, "sessions");
  const dir = path.join(root, "project");
  await mkdir(dir, { recursive: true });
  return { base, root, dir, file: path.join(dir, "history.jsonl") };
}
const line = (message: unknown, extra = {}) =>
  JSON.stringify({ type: "message", message, ...extra });

describe("remote history projection", () => {
  it("keeps the failure label without forwarding credential-bearing provider details", () => {
    for (const errorMessage of [
      "Authorization: Bearer example",
      '{"api_key":"example"}',
      "?access_token=example",
      "https://example.test/path?key=example",
      "https://me:some-password@example.test/",
      "Bad API key provided: abcdefghijklmnop",
      "Cookie: example",
      "X-Api-Key: example",
      'Failed: {"refreshToken":"example"}',
      `${"x".repeat(6_000)} Authorization: secret`,
    ]) {
      expect(
        projectRemoteMessages([{ role: "assistant", stopReason: "error", errorMessage }]),
      ).toMatchObject([{ modelError: true, text: "" }]);
    }
  });

  it("preserves finished partial chunks and bounds the single error after redaction", () => {
    const content = "a".repeat(6_001);
    const errorMessage = `${"b".repeat(5_998)}😀${"x".repeat(50)}`;
    const result = projectRemoteMessages(
      [{ role: "assistant", content, stopReason: "error", errorMessage }],
      true,
    );
    expect(result).toMatchObject([
      { id: "m_0_0", text: content.slice(0, 6_000), state: "done" },
      { id: "m_0_6000", text: "a", state: "done" },
      { id: "m_0_error", modelError: true, text: `${"b".repeat(5_998)}…`, state: "done" },
    ]);
  });

  it("suppresses cancellation residue without hiding the partial reply or genuine errors", () => {
    const assistant = { role: "assistant", stopReason: "error" };
    expect(
      projectRemoteMessages(
        [
          { ...assistant, errorMessage: " 请求已中断。 " },
          { ...assistant, content: "partial", errorMessage: " Request aborted. " },
          { ...assistant, errorMessage: "Request aborted by provider after timeout" },
          { ...assistant, errorMessage: 500 },
          { ...assistant, role: "user", errorMessage: "user failure" },
          { ...assistant, role: "toolResult", errorMessage: "tool failure" },
        ],
        true,
      ),
    ).toEqual([
      { id: "m_1_0", role: "assistant", text: "partial", state: "done" },
      {
        id: "m_2_error",
        role: "assistant",
        modelError: true,
        text: "Request aborted by provider after timeout",
        state: "done",
      },
      { id: "m_3_error", role: "assistant", modelError: true, text: "", state: "done" },
    ]);
  });

  it("handles string and block text while dropping hidden, custom, thinking and tool-call content", () => {
    expect(
      projectRemoteMessages([
        { role: "user", content: "hello C:\\Users\\alice\\secret.txt" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "answer" },
            { type: "thinking", thinking: "secret" },
            { type: "toolCall", arguments: { path: "private" } },
          ],
        },
        { role: "custom", content: "do not expose" },
        { role: "assistant", display: false, content: "hidden" },
        { role: "toolResult", content: [{ type: "text", text: "visible tool result" }] },
      ]),
    ).toEqual([
      { id: "m_0_0", role: "user", text: "hello [local path]", state: "done" },
      { id: "m_1_0", role: "assistant", text: "answer", state: "done" },
      { id: "m_4_0", role: "tool", text: "visible tool result", state: "done" },
    ]);
  });
  it("projects only a finite tool category, never tool names or arguments", () => {
    const messages = projectRemoteMessages([
      {
        role: "toolResult",
        toolName: "read",
        arguments: { path: "C:\\Users\\alice\\secret.ts" },
        content: [{ type: "text", text: "visible source" }],
      },
      { role: "toolResult", toolName: "mcp__server__tool", content: "visible MCP result" },
    ]);
    expect(messages).toMatchObject([
      { id: "m_0_0", role: "tool", text: "visible source", toolKind: "read" },
      { id: "m_1_0", role: "tool", text: "visible MCP result", toolKind: "mcp" },
    ]);
    expect(JSON.stringify(messages)).not.toContain("toolName");
    expect(JSON.stringify(messages)).not.toContain("secret.ts");
  });
  it("preserves tool categories and failures without exposing call arguments", () => {
    expect(
      projectRemoteMessages([
        {
          role: "toolResult",
          toolName: "bash",
          isError: true,
          content: [{ type: "text", text: "command failed" }],
          arguments: { command: "secret command" },
        },
      ]),
    ).toEqual([
      {
        id: "m_0_0",
        role: "tool",
        text: "command failed",
        state: "done",
        toolKind: "terminal",
        isError: true,
      },
    ]);
  });
  it("chunks long text without losing content or changing page identities", () => {
    const text = "文".repeat(12_001);
    const messages = projectRemoteMessages([{ role: "assistant", content: text }], true);
    expect(messages.map((m) => m.text).join("")).toBe(text);
    expect(messages.map((m) => m.id)).toEqual(["m_0_0", "m_0_6000", "m_0_12000"]);
    expect(messages.map((m) => m.state)).toEqual(["done", "done", "running"]);
  });
  it("projects images only on the first user text chunk and preserves pure image messages", () => {
    const data = Buffer.from("historical image").toString("base64");
    const image = { type: "image", mimeType: "image/png", data };
    const description = {
      id: createHash("sha256").update(Buffer.from(data, "base64")).digest("hex"),
      mimeType: "image/png",
      bytes: 16,
    };
    const projected = projectRemoteMessages([
      { role: "user", content: [{ type: "text", text: "x".repeat(12_001) }, image] },
      { role: "user", content: [image] },
      { role: "toolResult", content: [image] },
      { role: "assistant", content: [image] },
    ]);
    expect(projected).toHaveLength(4);
    expect(projected[0].images).toEqual([description]);
    expect(projected.slice(1, 3).every((item) => item.images === undefined)).toBe(true);
    expect(projected[3]).toMatchObject({ text: "", images: [description], role: "user" });
    expect(JSON.stringify(projected)).not.toContain(data);
  });

  it("omits malformed image payloads, unsupported MIME and noncanonical base64", () => {
    for (const data of ["a", "!!!!", "YQ=", "YQ===", "YR==", "YQ==\n", "AA=A", ""]) {
      expect(
        projectRemoteMessages([
          { role: "user", content: [{ type: "image", mimeType: "image/png", data }] },
        ]),
      ).toEqual([]);
    }
    expect(
      projectRemoteMessages([
        { role: "user", content: [{ type: "image", mimeType: "image/svg+xml", data: "YQ==" }] },
      ]),
    ).toEqual([]);
    expect(
      projectRemoteMessages([
        {
          role: "user",
          content: [
            {
              type: "image",
              mimeType: "image/png",
              data: Buffer.alloc(HISTORY_IMAGE_BYTES + 1).toString("base64"),
            },
          ],
        },
      ]),
    ).toEqual([]);
    const image = { type: "image", mimeType: "image/webp", data: "YQ==" };
    expect(
      projectRemoteMessages([{ role: "user", content: Array(9).fill(image) }])[0].images,
    ).toHaveLength(8);
  });

  it("ignores malformed records and whitespace-only content", () => {
    expect(
      projectRemoteMessages([
        null,
        [],
        1,
        { role: "user", content: "  " },
        { role: "user", content: [null, {}, { type: "image" }] },
      ]),
    ).toEqual([]);
  });
});

describe("remote history filesystem boundary", () => {
  it("reads visible messages from the authorized directory and ignores malformed or hidden entries", async () => {
    const f = await fixture();
    await writeFile(
      f.file,
      [
        "invalid json",
        "null",
        line({ role: "user", content: "hello" }),
        line({ role: "assistant", content: "hidden record" }, { display: false }),
        line({ role: "assistant", content: "hidden message", display: false }),
        JSON.stringify({ type: "custom_message", content: "hidden notification" }),
        line({ role: "assistant", content: [{ type: "text", text: "answer" }] }),
      ].join("\n"),
    );
    const messages = await readRemoteHistory(f.file, f.dir, f.root);
    expect(messages.map((message) => message.text)).toEqual(["hello", "answer"]);
  });
  it("rejects files outside the session root, sibling project files and non-jsonl files", async () => {
    const f = await fixture();
    const other = path.join(f.root, "other");
    await mkdir(other);
    for (const file of [
      path.join(f.base, "outside.jsonl"),
      path.join(other, "other.jsonl"),
      path.join(f.dir, "not-jsonl.txt"),
    ]) {
      await writeFile(file, "private");
      await expect(remoteSessionFile(file, f.dir, f.root)).rejects.toThrow("RESOURCE_UNAVAILABLE");
    }
  });
  it("rejects a project directory replaced with a junction to an external directory", async () => {
    const f = await fixture();
    const outside = path.join(f.base, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "history.jsonl"), "private");
    await rename(f.dir, `${f.dir}-original`);
    await symlink(outside, f.dir, "junction");
    await expect(readRemoteHistory(f.file, f.dir, f.root)).rejects.toThrow("RESOURCE_UNAVAILABLE");
  });
  it("rejects oversized histories before loading their text", async () => {
    const f = await fixture();
    await writeFile(f.file, "");
    await truncate(f.file, REMOTE_HISTORY_BYTES + 1);
    await expect(readRemoteHistory(f.file, f.dir, f.root)).rejects.toThrow("RESOURCE_UNAVAILABLE");
  });
  it("streams a valid history larger than the former 2 MiB budget", async () => {
    const f = await fixture();
    const image = {
      type: "image",
      mimeType: "image/jpeg",
      data: Buffer.alloc(2 * 1024 * 1024, 7).toString("base64"),
    };
    await writeFile(
      f.file,
      `${line({ role: "user", content: [image, { type: "text", text: "large image" }] })}\n`,
    );
    const messages = await readRemoteHistory(f.file, f.dir, f.root);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      text: "large image",
      images: [{ bytes: 2 * 1024 * 1024 }],
    });
    expect(JSON.stringify(messages).length).toBeLessThan(512);
  });

  it("keeps the newest bounded history", async () => {
    const f = await fixture();
    await writeFile(
      f.file,
      Array.from({ length: 2_001 }, (_, i) => line({ role: "user", content: String(i) })).join(
        "\n",
      ),
    );
    const messages = await readRemoteHistory(f.file, f.dir, f.root);
    expect(messages).toHaveLength(2_000);
    expect(messages[0].text).toBe("1");
    expect(messages.at(-1)?.text).toBe("2000");
  });
});
