import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { projectHistory, RemoteHistoryReader } from "./historySync";
import { projectRemoteMessages, readRemoteHistory } from "./readAdapter";

const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});
const desktop = {
  role: "toolResult",
  toolName: "computer_observe",
  content: [
    { type: "text", text: "secret window title and UIA value" },
    { type: "image", data: "private-frame", mimeType: "image/jpeg" },
  ],
};
const line = (id: string, parentId: string | null, message: unknown) =>
  `${JSON.stringify({ type: "message", id, parentId, message })}\n`;

it("keeps text-only background control locations and their derived replies local", () => {
  const result = projectRemoteMessages([
    { role: "user", content: "local background task" },
    {
      role: "toolResult",
      toolName: "computer_locate",
      content: [{ type: "text", text: "private background control value" }],
      details: { desktopPrivate: true },
    },
    { role: "assistant", content: "private derived background answer" },
  ]);
  expect(JSON.stringify(result)).not.toContain("private");
  expect(result[0].text).toBe("local background task");
});
it.each(["shared", "cancelled", "timedOut", "notFound"])(
  "isolates Guide request %s from mobile projection before observation",
  (status) => {
    const projected = projectRemoteMessages([
      { role: "user", content: "Teach me Excel" },
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "guide",
            name: "computer_request_guide",
            arguments: { applicationHint: "Excel", purpose: "Export PDF" },
          },
        ],
      },
      {
        role: "toolResult",
        toolName: "computer_request_guide",
        content: [
          { type: "text", text: JSON.stringify({ status, title: "private selected title" }) },
        ],
        details: { desktopPrivate: true },
      },
      { role: "assistant", content: "private derived guidance" },
    ]);
    expect(projected[0].text).toBe("Teach me Excel");
    expect(JSON.stringify(projected)).not.toMatch(/private|computer_request_guide|applicationHint/);
  },
);

it("removes desktop frame, UIA, demo and later derived assistant text while preserving user messages", () => {
  const projected = projectRemoteMessages([
    { role: "assistant", content: "prior public answer" },
    { role: "user", content: "local task" },
    desktop,
    { role: "toolResult", toolName: "computer_demo_step", content: "secret proposed target" },
    { role: "assistant", content: "secret window title from screenshot" },
    { role: "user", content: "next question" },
    {
      role: "assistant",
      content: "secret recalled from context",
      errorMessage: "secret diagnostic",
      stopReason: "error",
    },
  ]);
  expect(projected[0].text).toBe("prior public answer");
  const serialized = JSON.stringify(projected);
  expect(serialized).not.toContain("secret");
  expect(serialized).not.toContain("private-frame");
  expect(serialized).toContain("local task");
  expect(serialized).toContain("next question");
});
it("starts isolation at the assistant tool call before any desktop result has been saved", () => {
  const result = projectRemoteMessages([
    {
      role: "assistant",
      content: [
        { type: "text", text: "secret visible target" },
        { type: "toolCall", name: "computer_observe", id: "call-1", arguments: {} },
      ],
    },
  ]);
  expect(JSON.stringify(result)).not.toContain("secret");
  expect(result[0].text).toContain("Desktop activity");
});
it("applies the same restriction to full and simplified history, incremental reads, rebuilds and legacy reads", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pidesk-desktop-history-"));
  folders.push(root);
  const directory = path.join(root, "project");
  await mkdir(directory);
  const file = path.join(directory, "session.jsonl");
  await writeFile(
    file,
    line("u", null, { role: "user", content: "task" }) + line("d", "u", desktop),
  );
  const reader = new RemoteHistoryReader();
  await reader.read(file, directory, root);
  await appendFile(file, line("a", "d", { role: "assistant", content: "secret derived result" }));
  for (const current of [reader, new RemoteHistoryReader()]) {
    const view = await current.read(file, directory, root);
    expect(JSON.stringify(view.messages)).not.toContain("secret");
    expect(JSON.stringify(projectHistory(view, "simplified").messages)).not.toContain("secret");
    await expect(current.readImage(file, directory, root, "a".repeat(64), 0)).rejects.toThrow(
      "RESOURCE_UNAVAILABLE",
    );
  }
  expect(JSON.stringify(await readRemoteHistory(file, directory, root))).not.toContain("secret");
  // A different history branch without desktop context remains available.
  await appendFile(file, line("branch", "u", { role: "assistant", content: "public branch" }));
  const branch = await reader.read(file, directory, root);
  expect(branch.messages.at(-1)?.text).toBe("public branch");
});

it("keeps context from an abandoned desktop branch private after a summary or fork", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pidesk-desktop-summary-"));
  folders.push(root);
  const directory = path.join(root, "project");
  await mkdir(directory);
  const file = path.join(directory, "session.jsonl");
  await writeFile(
    file,
    line("u", null, { role: "user", content: "task" }) + line("d", "u", desktop),
  );
  const reader = new RemoteHistoryReader();
  await reader.read(file, directory, root);
  await appendFile(
    file,
    JSON.stringify({
      type: "branch_summary",
      id: "summary",
      parentId: "u",
      fromId: "d",
      summary: "secret from abandoned desktop branch",
    }) +
      "\n" +
      line("answer", "summary", { role: "assistant", content: "secret summary-derived text" }),
  );
  for (const current of [reader, new RemoteHistoryReader()]) {
    const view = await current.read(file, directory, root);
    expect(JSON.stringify(view.messages)).not.toContain("secret");
    expect(JSON.stringify(projectHistory(view, "simplified").messages)).not.toContain("secret");
  }
  // A copied branch may retain the summary but have no original source nodes.
  const fork = path.join(directory, "fork.jsonl");
  await writeFile(
    fork,
    JSON.stringify({
      type: "branch_summary",
      id: "summary",
      parentId: null,
      fromId: "missing",
      summary: "secret copied context",
    }) +
      "\n" +
      line("answer", "summary", { role: "assistant", content: "secret copied answer" }),
  );
  expect(JSON.stringify((await reader.read(fork, directory, root)).messages)).not.toContain(
    "secret",
  );
  expect(JSON.stringify(await readRemoteHistory(fork, directory, root))).not.toContain("secret");
  expect(
    JSON.stringify(
      projectRemoteMessages([
        { role: "compactionSummary", summary: "secret compacted context" },
        { role: "assistant", content: "secret copied answer" },
      ]),
    ),
  ).not.toContain("secret");
});
