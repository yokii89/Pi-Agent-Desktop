import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatSessionMessageLink, parseSessionMessageLink } from "../../shared/historySearch";
import { VIEW_SESSION_OWNER_ENTRY_TYPE } from "../../shared/view";
import * as sessionMeta from "./sessionMeta";

const settings = vi.hoisted(() => ({
  projects: [{ dir: "C:/repo" }],
  archivedSessions: {} as Record<string, number>,
}));
vi.mock("electron", () => ({ shell: {} }));
vi.mock("../settings/settings", () => ({ getSettings: () => settings, updateSettings: vi.fn() }));

import {
  historyAssistantText,
  historyCwdMatches,
  locateHistoryMessage,
  requireHistorySearchRequest,
  searchHistory,
} from "./historySearch";

let root: string;
let sessionDir: string;
const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
function header(id: string, cwd = "C:/repo") {
  return JSON.stringify({
    type: "session",
    version: 3,
    id,
    cwd,
    timestamp: "2026-10-01T00:00:00Z",
  });
}
function message(id: string | undefined, text: unknown, role = "user", parentId?: string | null) {
  return JSON.stringify({
    type: "message",
    id,
    parentId,
    timestamp: "2026-10-01T01:00:00Z",
    message: { role, content: text, timestamp: 1234 },
  });
}
async function session(id: string, messages: string[], cwd = "C:/repo") {
  const file = path.join(sessionDir, `${id}.jsonl`);
  let previous: string | null = null;
  const linked = messages.map((line) => {
    try {
      const record = JSON.parse(line) as Record<string, unknown> | null;
      if (record && typeof record.id === "string") {
        if (record.parentId === undefined) record.parentId = previous;
        previous = record.id;
        return JSON.stringify(record);
      }
    } catch {
      // Some fixtures intentionally include malformed saved lines.
    }
    return line;
  });
  await fsp.writeFile(file, `${[header(id, cwd), ...linked].join("\n")}\n`);
  return file;
}
const query = (phrase: string, extra = {}) =>
  searchHistory({ cwd: "C:/repo", query: phrase, ...extra });

beforeEach(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), "pidesk-body-search-"));
  // Match the canonical paths used by search when Windows TEMP uses a short user name.
  root = await fsp.realpath(root);
  sessionDir = path.join(root, "sessions", "not-the-cwd-encoding");
  await fsp.mkdir(sessionDir, { recursive: true });
  process.env.PI_CODING_AGENT_DIR = root;
  settings.projects = [{ dir: "C:/repo" }];
  settings.archivedSessions = {};
});
afterEach(async () => {
  vi.restoreAllMocks();
  if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
  await fsp.rm(root, { recursive: true, force: true });
});

// Real filesystem traversal competes with the other Windows disk integration suites.
describe("saved body history search", { timeout: 30000 }, () => {
  it("scans beyond both 100 sessions and 2000 messages with exact pagination", async () => {
    await session(
      "large",
      Array.from({ length: 2105 }, (_, index) => message(`m${index}`, "needle")),
    );
    for (let index = 0; index < 105; index++)
      await session(`small${index}`, [message("one", "needle")]);
    const first = await query(" NEEDLE ");
    expect(first.total).toBe(2210);
    expect(first.hits).toHaveLength(50);
    expect(first.nextOffset).toBe(50);
    expect(first.skippedFiles).toBe(0);
    const second = await query("needle", { offset: 50, snapshot: first.snapshot });
    expect(second.hits).toHaveLength(50);
    expect(
      new Set(
        [...first.hits, ...second.hits].map(
          (hit) => `${hit.target.sessionId}/${hit.target.entryId}`,
        ),
      ).size,
    ).toBe(100);
    const last = await query("needle", { offset: 2200, snapshot: first.snapshot });
    expect(last.hits).toHaveLength(10);
    expect(last.nextOffset).toBeNull();
    expect((await query("needle", { offset: 9999, snapshot: first.snapshot })).hits).toEqual([]);
    const location = await locateHistoryMessage({ sessionId: "large", entryId: "m5" });
    expect(location?.messages.some((body) => body.target.entryId === "m5")).toBe(true);
  });

  it("restarts pagination when an unseen conversation moves ahead of the displayed page", async () => {
    for (let index = 0; index < 60; index++)
      await session(`page-${String(index).padStart(2, "0")}`, [message("hit", "needle")]);
    const first = await query("needle");
    expect(first.reset).toBe(false);
    const unseen = path.join(sessionDir, "page-59.jsonl");
    await fsp.appendFile(
      unseen,
      `${JSON.stringify({
        ...JSON.parse(message("new", "unrelated", "assistant", "hit")),
        timestamp: "2027-01-01T00:00:00Z",
      })}\n`,
    );
    const refreshed = await query("needle", { offset: first.nextOffset, snapshot: first.snapshot });
    expect(refreshed.reset).toBe(true);
    expect(refreshed.snapshot).not.toBe(first.snapshot);
    expect(refreshed.hits[0].target.sessionId).toBe("page-59");
    expect(refreshed.nextOffset).toBe(50);
    const last = await query("needle", {
      offset: refreshed.nextOffset,
      snapshot: refreshed.snapshot,
    });
    expect(last.reset).toBe(false);
    expect(last.nextOffset).toBeNull();
    const all = [...refreshed.hits, ...last.hits];
    expect(all).toHaveLength(60);
    expect(new Set(all.map((hit) => hit.target.sessionId)).size).toBe(60);
    expect((await query("needle", { offset: 50 })).reset).toBe(true);
  });

  it("restarts pagination after archive membership or body-read availability changes", async () => {
    for (let index = 0; index < 51; index++)
      await session(`availability-${String(index).padStart(2, "0")}`, [message("hit", "needle")]);
    const first = await query("needle");
    settings.archivedSessions[path.join(sessionDir, "availability-00.jsonl")] = 1;
    const archived = await query("needle", { offset: 50, snapshot: first.snapshot });
    expect(archived.reset).toBe(true);
    expect(archived.total).toBe(50);
    expect(archived.hits).toHaveLength(50);
    expect(archived.nextOffset).toBeNull();
    settings.archivedSessions = {};
    const open = fsp.open.bind(fsp);
    const blocked = path.join(sessionDir, "availability-00.jsonl");
    vi.spyOn(fsp, "open").mockImplementation((...args: Parameters<typeof fsp.open>) => {
      if (String(args[0]) === blocked) return Promise.reject(new Error("EACCES"));
      return open(...args);
    });
    const partial = await query("needle", { offset: 50, snapshot: first.snapshot });
    expect(partial.reset).toBe(true);
    expect(partial.total).toBe(50);
    expect(partial.hits).toHaveLength(50);
    expect(partial.skippedFiles).toBe(1);
    vi.restoreAllMocks();
    const recovered = await query("needle", { offset: 50, snapshot: partial.snapshot });
    expect(recovered.reset).toBe(true);
    expect(recovered.total).toBe(51);
  });

  it("keeps archived membership when the agent directory is reached through a junction", async () => {
    const file = await session("junction-archive", [message("source", "needle")]);
    const linkedRoot = path.join(root, "linked-agent");
    await fsp.symlink(root, linkedRoot, "junction");
    const archivedFile = path.join(linkedRoot, path.relative(root, file));
    settings.archivedSessions[archivedFile] = 1;
    process.env.PI_CODING_AGENT_DIR = linkedRoot;

    expect((await query("needle")).hits).toEqual([]);
    const included = await query("needle", { includeArchived: true });
    expect(included.hits).toHaveLength(1);
    expect(included.hits[0].archived).toBe(true);
    // The second lookup uses the known-candidate shortcut populated by search.
    const location = await locateHistoryMessage(included.hits[0].target);
    expect(location?.archived).toBe(true);
  });

  it("follows the most recently continued branch when locating a common ancestor", async () => {
    await session("resumed-branch", [
      message("root", "shared question", "user", null),
      message("a", "first answer", "assistant", "root"),
      message("b", "alternate answer", "assistant", "root"),
      JSON.stringify({ type: "model_change", id: "setting", parentId: "a" }),
      message("a2", "continued the first answer", "user", "setting"),
    ]);
    const location = await locateHistoryMessage({ sessionId: "resumed-branch", entryId: "root" });
    expect(location?.messages.map((item) => item.target.entryId)).toEqual(["root", "a", "a2"]);
    const alternate = await locateHistoryMessage({
      sessionId: "resumed-branch",
      entryId: "root",
      branchId: "b",
    });
    expect(alternate?.messages.map((item) => item.target.entryId)).toEqual(["root", "b"]);
  });

  it("matches header cwd with deepest project and Windows path boundaries", async () => {
    settings.projects = [{ dir: "C:/repo" }, { dir: "C:/repo/nested" }];
    for (const [id, cwd] of [
      ["root", "c:\\REPO\\src\\"],
      ["nested", "C:/repo/nested/sub"],
      ["neighbor", "C:/repository"],
      ["loose", "D:/loose"],
      ["child", "D:/loose/child"],
    ])
      await session(id, [message("m", "find")], cwd);
    expect((await query("find")).hits.map((hit) => hit.target.sessionId)).toEqual(["root"]);
    expect(
      (await searchHistory({ cwd: "C:/REPO/nested/another", query: "find" })).hits.map(
        (hit) => hit.target.sessionId,
      ),
    ).toEqual(["nested"]);
    expect(
      (await searchHistory({ cwd: "d:\\LOOSE\\", query: "find" })).hits.map(
        (hit) => hit.target.sessionId,
      ),
    ).toEqual(["loose"]);
    expect(historyCwdMatches("C:/repo", "C:/repository", settings.projects)).toBe(false);
    expect(historyCwdMatches("C:/", "C:/folder", [{ dir: "C:/" }])).toBe(true);
  });

  it("searches saved text on all branches and excludes tools, images, custom and reasoning", async () => {
    await session("mixed", [
      message("user", "needle user"),
      message(
        "assistant",
        [
          { type: "text", text: "<THINKING>hidden needle</THINKING>Visible needle" },
          { type: "thinking", thinking: "secret needle" },
          { type: "toolCall", arguments: "needle" },
        ],
        "assistant",
        "user",
      ),
      message("alternate", [{ type: "text", text: "alternate needle" }], "assistant", "user"),
      message("tool", [{ type: "text", text: "tool needle" }], "toolResult"),
      message("image", [{ type: "image", data: "needle" }]),
      message("custom", "custom needle", "custom"),
      message(
        "reasoning",
        [{ type: "text", text: "<analysis>secret needle</analysis>" }],
        "assistant",
      ),
      JSON.stringify({ type: "custom_message", content: "needle" }),
    ]);
    const result = await query("needle");
    expect(result.hits.map((hit) => hit.target.entryId)).toEqual([
      "user",
      "assistant",
      "alternate",
    ]);
    expect(result.hits[1].snippet).toBe("Visible needle");
    expect(result.hits[0].timestamp).toBe(1234);
    expect(
      historyAssistantText("a<thinking>secret</thinking>b<analysis>also secret</analysis>c"),
    ).toBe("abc");
    expect(historyAssistantText("a<thinking>unfinished")).toBe("a<thinking>unfinished");
  });

  it("strips case-insensitive reasoning tags without shifting original Unicode offsets", async () => {
    for (const text of [
      "İ<analysis>secret</analysis>needle",
      "İ<THINKING>secretİ</tHiNkInG>needle",
      "İ<analysis>secretİ</analysis><thinking>more</thinking>needle",
    ])
      expect(historyAssistantText(text)).toBe("İneedle");
    expect(historyAssistantText("İ<analysis>unfinishedİ")).toBe("İ<analysis>unfinishedİ");
    await session("unicode", [
      message("reply", "İ<analysis>secretİ</analysis>needle", "assistant"),
    ]);
    const result = await query("needle");
    expect(result.total).toBe(1);
    expect(result.hits[0].snippet).toBe("İneedle");
    expect((await locateHistoryMessage(result.hits[0].target))?.messages[0].text).toBe("İneedle");
    expect((await query("secret")).total).toBe(0);
  });

  it("discards timestamps outside the Date range before returning renderable messages", async () => {
    const records = [1e20, -1e20, "invalid timestamp"].map((at, index) =>
      JSON.stringify({
        type: "message",
        id: `bad-time-${index}`,
        timestamp: at,
        message: { role: "user", content: "needle", timestamp: at },
      }),
    );
    await session("invalid-time", records);
    const result = await query("needle");
    expect(result.total).toBe(3);
    expect(result.hits.every((hit) => hit.timestamp === null)).toBe(true);
    const location = await locateHistoryMessage(result.hits[0].target);
    expect(location?.messages.every((body) => body.timestamp === null)).toBe(true);
  });

  it("archives are opt-in, View-owned sessions are excluded from search and resolution", async () => {
    const archived = await session("archived", [message("m", "needle")]);
    await session("view", [
      message("m", "needle"),
      JSON.stringify({
        type: "custom",
        customType: VIEW_SESSION_OWNER_ENTRY_TYPE,
        data: { panelId: "panel", rootSessionId: "root" },
      }),
    ]);
    await session("normal", [message("m", "needle")]);
    settings.archivedSessions[archived.replace(/\\/g, "/").toUpperCase()] = 1;
    expect((await query("needle")).hits.map((hit) => hit.target.sessionId)).toEqual(["normal"]);
    const all = await query("needle", { includeArchived: true });
    expect(all.total).toBe(2);
    expect(all.hits.find((hit) => hit.target.sessionId === "archived")?.archived).toBe(true);
    expect((await locateHistoryMessage({ sessionId: "archived", entryId: "m" }))?.archived).toBe(
      true,
    );
    expect(await locateHistoryMessage({ sessionId: "view", entryId: "m" })).toBeNull();
  });

  it("ignores malformed records and incomplete tails until newline completes them", async () => {
    const file = await session("partial", [
      message("good", "needle"),
      "not json",
      "null",
      message("second", "needle"),
    ]);
    await fsp.appendFile(file, message("tail", "needle"));
    expect((await query("needle")).hits.map((hit) => hit.target.entryId)).toEqual([
      "good",
      "second",
    ]);
    await fsp.appendFile(file, "\n");
    expect((await query("needle")).total).toBe(3);
  });

  it("keeps repeated legacy bodies distinct and stable across append, and observes rewrite/deletion", async () => {
    const file = await session("legacy", [message(undefined, "same"), message(undefined, "same")]);
    const original = await query("same");
    expect(original.hits[0].target).not.toEqual(original.hits[1].target);
    expect(original.hits[0].target.entryId).toMatch(/^legacy:/);
    await fsp.appendFile(file, `${message("new", "same")}\n`);
    expect((await query("same")).hits.slice(0, 2).map((hit) => hit.target)).toEqual(
      original.hits.map((hit) => hit.target),
    );
    expect((await locateHistoryMessage(original.hits[1].target))?.messages[1].target).toEqual(
      original.hits[1].target,
    );
    // A larger rewrite must invalidate the existing metadata append heuristic too.
    await fsp.writeFile(
      file,
      `${header("rewritten", "C:/other")}\n${message("changed", "same".repeat(200))}\n`,
    );
    expect((await query("same")).total).toBe(0);
    expect(await locateHistoryMessage(original.hits[0].target)).toBeNull();
    await fsp.rm(file);
    expect(await locateHistoryMessage({ sessionId: "rewritten", entryId: "changed" })).toBeNull();
  });

  it("keeps legacy links resolvable when pi migrates v1 entries and adds stable IDs", async () => {
    const file = path.join(sessionDir, "migration.jsonl");
    const entries = [
      {
        type: "session",
        version: 1,
        id: "migration",
        cwd: "C:/repo",
        timestamp: "2026-10-01T00:00:00Z",
      },
      JSON.parse(message(undefined, "old saved body")),
      JSON.parse(message(undefined, "old saved body")),
    ] as Array<Record<string, unknown>>;
    await fsp.writeFile(file, `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
    const targets = (await query("old saved body")).hits.map((hit) => hit.target);
    expect(targets[0].entryId).toMatch(/^legacy:[a-f0-9]{16}:0$/);
    expect(targets[1].entryId).toMatch(/^legacy:[a-f0-9]{16}:1$/);
    // pi's v1 migration keeps messages/timestamps, assigns IDs, and links entries in saved order.
    entries[0].version = 3;
    entries[1].id = "assigned-first";
    entries[1].parentId = null;
    entries[2].id = "assigned-second";
    entries[2].parentId = "assigned-first";
    entries.push(
      JSON.parse(message("alternate", "alternate branch", "assistant", "assigned-first")),
    );
    await fsp.writeFile(file, `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
    vi.resetModules();
    const restarted = await import("./historySearch");
    const location = await restarted.locateHistoryMessage(targets[1]);
    expect(location?.target).toEqual(targets[1]);
    expect(location?.messages[1].target.entryId).toBe(targets[1].entryId);
    expect(location?.messages[1].text).toBe("old saved body");
    expect(location?.messages[0].target.entryId).toBe("assigned-first");
    const ancestor = location?.messages[0].target;
    if (!ancestor) throw new Error("Missing migrated ancestor");
    expect(ancestor.branchId).toBe(targets[1].entryId);
    expect(
      (await restarted.locateHistoryMessage(ancestor))?.messages.map((body) => body.text),
    ).toEqual(["old saved body", "old saved body"]);
  });

  it("keeps historical context on the selected parent branch", async () => {
    await session("branches", [
      message("root", "shared root"),
      message("main-a", "main branch first", "assistant", "root"),
      message("main-b", "main branch second", "user", "main-a"),
      message("alternate-a", "alternate branch first", "assistant", "root"),
      message("alternate-b", "alternate branch second", "user", "alternate-a"),
    ]);
    const location = await locateHistoryMessage({ sessionId: "branches", entryId: "alternate-a" });
    expect(location?.messages.map((body) => body.target.entryId)).toEqual([
      "root",
      "alternate-a",
      "alternate-b",
    ]);
    expect(location?.messages.map((body) => body.text)).not.toContain("main branch first");
    expect(location?.messages.map((body) => body.text)).not.toContain("main branch second");
    const main = await locateHistoryMessage({ sessionId: "branches", entryId: "main-a" });
    expect(main?.messages.map((body) => body.target.entryId)).toEqual(["root", "main-a", "main-b"]);
    const rootWindow = await locateHistoryMessage({ sessionId: "branches", entryId: "root" });
    const guided = await locateHistoryMessage({
      sessionId: "branches",
      entryId: "root",
      branchId: "main-b",
    });
    expect(guided?.messages.map((body) => body.target.entryId)).toEqual([
      "root",
      "main-a",
      "main-b",
    ]);
    expect(rootWindow?.messages.map((body) => body.target.entryId)).toEqual([
      "root",
      "alternate-a",
      "alternate-b",
    ]);
  });

  it("retains the selected branch when paging or quoting a shared ancestor body", async () => {
    await session("ancestor-pages", [
      message("root", "x".repeat(18000)),
      message("main", "original branch", "assistant", "root"),
      message("alternate", "newer alternate branch", "assistant", "root"),
    ]);
    const location = await locateHistoryMessage({ sessionId: "ancestor-pages", entryId: "main" });
    const rootBody = location?.messages[0];
    expect(rootBody?.target).toEqual({
      sessionId: "ancestor-pages",
      entryId: "root",
      branchId: "main",
    });
    if (!rootBody?.laterText) throw new Error("Missing ancestor text page");
    const next = await locateHistoryMessage(rootBody.laterText);
    expect(next?.messages.map((body) => body.target.entryId)).toEqual(["root", "main"]);
    expect(next?.messages[0].textOffset).toBe(8192);
    const source = parseSessionMessageLink(formatSessionMessageLink(rootBody.target));
    if (!source) throw new Error("Missing ancestor source");
    expect(
      (await locateHistoryMessage(source))?.messages.map((body) => body.target.entryId),
    ).toEqual(["root", "main"]);
  });

  it("does not merge independent root branches and follows non-body entry parents", async () => {
    await session("separate-roots", [
      message("one", "separate first", "user", null),
      message("two", "separate second", "user", null),
      JSON.stringify({ type: "model_change", id: "model", parentId: "two" }),
      message("reply", "second reply", "assistant", "model"),
    ]);
    const first = await locateHistoryMessage({ sessionId: "separate-roots", entryId: "one" });
    expect(first?.messages.map((body) => body.target.entryId)).toEqual(["one"]);
    const reply = await locateHistoryMessage({ sessionId: "separate-roots", entryId: "reply" });
    expect(reply?.messages.map((body) => body.target.entryId)).toEqual(["two", "reply"]);
  });

  it("scopes forked entry IDs to actual headers and returns bounded navigable windows", async () => {
    await session(
      "original",
      Array.from({ length: 50 }, (_, index) =>
        message(`m${index}`, index === 25 ? "X".repeat(20000) : `original ${index}`),
      ),
    );
    await session("fork", [message("m25", "fork copy")]);
    const location = await locateHistoryMessage({ sessionId: "original", entryId: "m25" });
    expect(location?.messages).toHaveLength(21);
    expect(location?.messages.map((body) => body.target.entryId)).toEqual(
      Array.from({ length: 21 }, (_, index) => `m${index + 15}`),
    );
    expect(location?.earlier).toEqual({
      sessionId: "original",
      entryId: "m14",
      branchId: "m25",
    });
    expect(location?.later).toEqual({
      sessionId: "original",
      entryId: "m36",
      branchId: "m25",
    });
    expect(location?.messages[10].text.length).toBe(8192);
    expect(location?.messages[10].truncated).toBe(true);
    expect(
      (await locateHistoryMessage(location?.earlier ?? { sessionId: "bad", entryId: "bad" }))
        ?.messages[10].target.entryId,
    ).toBe("m14");
    expect(
      (await locateHistoryMessage({ sessionId: "fork", entryId: "m25" }))?.messages[0].text,
    ).toBe("fork copy");
    expect(await locateHistoryMessage({ sessionId: "unknown", entryId: "m25" })).toBeNull();
    expect(await locateHistoryMessage({ sessionId: "fork", entryId: "absent" })).toBeNull();
  });

  it("reads multi-block UTF-8 records and observes same-size rewrites with restored mtime", async () => {
    const originalText = `${"汉字".repeat(50000)}needle old`;
    const file = await session("rewrite", [message("m", originalText)]);
    const stat = await fsp.stat(file);
    expect((await query("needle old")).hits[0].snippet).toContain("needle old");
    const before = await locateHistoryMessage({ sessionId: "rewrite", entryId: "m" });
    expect(before?.messages[0].text).toBe(originalText.slice(0, 8192));
    const saved = await fsp.readFile(file, "utf8");
    await fsp.writeFile(file, saved.replace("needle old", "needle new"));
    await fsp.utimes(file, stat.atime, stat.mtime);
    expect((await fsp.stat(file)).size).toBe(stat.size);
    expect((await query("needle old")).total).toBe(0);
    expect((await query("needle new")).total).toBe(1);
  });

  it("locates long hits with context, pages exact UTF-16 slices and keeps neighbors on their first page", async () => {
    const text = `${"汉🙂".repeat(7000)}NEEDLE${"z".repeat(18000)}`;
    await session("long", [
      message("before", "b".repeat(10000)),
      message("hit", text),
      message("after", "a".repeat(10000)),
    ]);
    const hit = (await query("needle")).hits[0];
    const start = text.indexOf("NEEDLE") - 512;
    expect(start).toBeGreaterThan(20000);
    expect(hit.target).toEqual({ sessionId: "long", entryId: "hit", textOffset: start });
    expect(hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength)).toBe("NEEDLE");
    const location = await locateHistoryMessage(hit.target);
    expect(location?.target).toEqual(hit.target);
    const page = location?.messages[1];
    expect(page).toMatchObject({
      target: hit.target,
      text: text.slice(start, start + 8192),
      textOffset: start,
      textLength: text.length,
      truncated: true,
      earlierText: { sessionId: "long", entryId: "hit", textOffset: start - 8192 },
      laterText: { sessionId: "long", entryId: "hit", textOffset: start + 8192 },
    });
    expect(page?.text.indexOf("NEEDLE")).toBe(512);
    for (const neighbor of [location?.messages[0], location?.messages[2]]) {
      expect(neighbor?.textOffset).toBe(0);
      expect(neighbor?.earlierText).toBeNull();
      expect(neighbor?.laterText?.textOffset).toBe(8192);
    }
    let target = { sessionId: "long", entryId: "hit" };
    let combined = "";
    for (;;) {
      const result = await locateHistoryMessage(target);
      const current = result?.messages[1];
      expect(current).toBeDefined();
      if (!current) throw new Error("Missing page");
      combined += current.text;
      if (!current.laterText) {
        expect(current.text.length).toBeLessThan(8192);
        expect(current.textOffset + current.text.length).toBe(text.length);
        break;
      }
      target = current.laterText;
    }
    expect(combined).toBe(text);
    const nearStart = await locateHistoryMessage({ ...hit.target, textOffset: 512 });
    expect(nearStart?.messages[1].earlierText).toEqual({ sessionId: "long", entryId: "hit" });
    const initial = await locateHistoryMessage({ sessionId: "long", entryId: "hit" });
    expect(initial?.messages[1].earlierText).toBeNull();
  });

  it("reopens the matching page from a source link after restart and rewrite", async () => {
    const text = `${"x".repeat(20000)}needle${"y".repeat(10000)}`;
    const file = await session("restart", [message("entry", text)]);
    const hit = (await query("needle")).hits[0];
    const target = parseSessionMessageLink(formatSessionMessageLink(hit.target));
    if (!target) throw new Error("Missing source target");
    // Reload the backend to discard its in-memory caches, as on application restart.
    vi.resetModules();
    const restarted = await import("./historySearch");
    expect((await restarted.locateHistoryMessage(target))?.messages[0].text).toContain("needle");
    const stat = await fsp.stat(file);
    const rewritten = text.replace("needle", "NEEDLE");
    await fsp.writeFile(file, `${header("restart")}\n${message("entry", rewritten)}\n`);
    await fsp.utimes(file, stat.atime, stat.mtime);
    const location = await restarted.locateHistoryMessage(target);
    expect(location?.target).toEqual(target);
    expect(location?.messages[0].text).toBe(rewritten.slice(19488, 19488 + 8192));
    expect(location?.messages[0].text.indexOf("NEEDLE")).toBe(512);
    await fsp.writeFile(file, `${header("restart")}\n${message("entry", "shortened")}\n`);
    const shortened = await restarted.locateHistoryMessage(target);
    expect(shortened?.target).toEqual(target);
    expect(shortened?.messages[0]).toMatchObject({
      textOffset: 0,
      textLength: 9,
      text: "shortened",
      laterText: null,
      earlierText: null,
    });
  });

  it("reuses immutable metadata on unchanged files and invalidates rewrites, ownership and replacements", async () => {
    const scan = vi.spyOn(sessionMeta, "scanSessionFile");
    const open = vi.spyOn(fsp, "open");
    const file = await session("cache", [message("m", "needle")]);
    const first = await query("needle");
    expect(scan).toHaveBeenCalledTimes(1);
    // Budget validation is part of the metadata stream; body search opens once.
    expect(open).toHaveBeenCalledTimes(1);
    first.hits[0].session.firstUserMessage = "mutated renderer result";
    open.mockClear();
    expect((await query("needle")).hits[0].session.firstUserMessage).toBe("needle");
    expect(scan).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
    const before = await fsp.stat(file);
    await fsp.writeFile(file, `${header("cache", "C:/else")}\n${message("m", "needle")}\n`);
    await fsp.utimes(file, before.atime, before.mtime);
    expect((await query("needle")).total).toBe(0);
    expect(scan).toHaveBeenCalledTimes(2);
    await fsp.rm(file);
    await session("cache", [
      message("m", "needle"),
      JSON.stringify({
        type: "custom",
        customType: VIEW_SESSION_OWNER_ENTRY_TYPE,
        data: { panelId: "panel", rootSessionId: "root" },
      }),
    ]);
    expect((await query("needle")).total).toBe(0);
    expect(scan).toHaveBeenCalledTimes(3);
    expect(await locateHistoryMessage({ sessionId: "cache", entryId: "m" })).toBeNull();
    expect(scan).toHaveBeenCalledTimes(3);
  });

  it("never caches incomplete or failed metadata scans", async () => {
    const scan = vi.spyOn(sessionMeta, "scanSessionFile");
    const file = await session("partial-cache", [message("m", "needle")]);
    await fsp.appendFile(file, message("tail", "needle"));
    expect((await query("needle")).total).toBe(1);
    expect((await query("needle")).total).toBe(1);
    expect(scan).toHaveBeenCalledTimes(2);
    await fsp.appendFile(file, "\n");
    scan.mockRejectedValueOnce(new Error("read failed"));
    expect((await query("needle")).skippedFiles).toBe(1);
    expect((await query("needle")).total).toBe(2);
    expect(scan).toHaveBeenCalledTimes(4);
    expect((await query("needle")).total).toBe(2);
    expect(scan).toHaveBeenCalledTimes(4);
  });

  it("reuses metadata beyond 128 sessions without cycling the cache on every discovery", async () => {
    for (let index = 0; index < 129; index++)
      await session(`bounded-${String(index).padStart(3, "0")}`, [message("m", "needle")]);
    const scan = vi.spyOn(sessionMeta, "scanSessionFile");
    expect((await query("needle")).total).toBe(129);
    expect(scan).toHaveBeenCalledTimes(129);
    expect((await query("needle")).total).toBe(129);
    expect(scan).toHaveBeenCalledTimes(129);
    await fsp.rm(path.join(sessionDir, "bounded-000.jsonl"));
    expect((await query("needle")).total).toBe(128);
    expect(scan).toHaveBeenCalledTimes(129);
  });

  it("reuses cached snippets across pagination but invalidates them on append and rewrite", async () => {
    const file = await session(
      "cached-matches",
      Array.from({ length: 60 }, (_, index) => message(`m${index}`, `needle ${index}`)),
    );
    const nativeOpen = fsp.open.bind(fsp);
    let bytes = 0;
    vi.spyOn(fsp, "open").mockImplementation(async (...args: Parameters<typeof fsp.open>) => {
      const handle = await nativeOpen(...args);
      const read = handle.read.bind(handle);
      handle.read = (async (...values: Parameters<typeof handle.read>) => {
        const result = await read(...values);
        bytes += result.bytesRead;
        return result;
      }) as typeof handle.read;
      return handle;
    });
    const first = await query("needle");
    expect(bytes).toBeGreaterThan(0);
    first.hits[0].target.entryId = "mutated";
    first.hits[0].snippet = "mutated";
    bytes = 0;
    const repeat = await query("needle");
    const next = await query("needle", { offset: 50, snapshot: repeat.snapshot });
    expect(bytes).toBe(0);
    expect(repeat.hits[0].target.entryId).toBe("m0");
    expect(repeat.hits[0].snippet).toBe("needle 0");
    expect(next.hits).toHaveLength(10);
    await fsp.appendFile(file, `${message("appended", "needle appended")}\n`);
    const appended = await query("needle");
    expect(appended.total).toBe(61);
    expect(bytes).toBeGreaterThan(0);
    await fsp.writeFile(
      file,
      `${header("cached-matches")}\n${message("rewritten", "unrelated")}\n`,
    );
    expect((await query("needle")).total).toBe(0);
  });

  it("cached searches still reject files that become unreadable", async () => {
    await session("cached-unreadable", [message("m", "needle")]);
    expect((await query("needle")).total).toBe(1);
    vi.spyOn(fsp, "open").mockRejectedValue(new Error("EACCES"));
    const result = await query("needle");
    expect(result.total).toBe(0);
    expect(result.skippedFiles).toBe(1);
  });

  it("locates known messages without rediscovering unrelated files and reuses the entry index", async () => {
    const file = await session(
      "known-lookup",
      Array.from({ length: 100 }, (_, index) => message(`m${index}`, `needle ${index}`)),
    );
    const other = await session("unrelated-lookup", [message("m", "other")]);
    const target = (await query("needle")).hits[0].target;
    const scan = vi.spyOn(sessionMeta, "scanSessionFile");
    const readdir = vi.spyOn(fsp, "readdir");
    const open = vi.spyOn(fsp, "open");
    const initial = await locateHistoryMessage(target);
    expect(initial?.messages[0].text).toBe("needle 0");
    expect(readdir).not.toHaveBeenCalled();
    expect(scan).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(2);
    open.mockClear();
    expect((await locateHistoryMessage(target))?.messages[0].text).toBe("needle 0");
    expect(open).toHaveBeenCalledTimes(1);
    await fsp.appendFile(other, `${message("new", "changed unrelated history")}\n`);
    expect((await locateHistoryMessage(target))?.messages[0].text).toBe("needle 0");
    expect(scan).not.toHaveBeenCalled();
    await fsp.writeFile(file, `${header("known-lookup")}\n${message("m0", "rewritten body")}\n`);
    expect((await locateHistoryMessage(target))?.messages[0].text).toBe("rewritten body");
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it("counts unreadable files, discards changing files and aborts superseded work", async () => {
    const file = await session("changing", [message("m", "needle")]);
    const nativeOpen = fsp.open.bind(fsp);
    vi.spyOn(fsp, "open").mockImplementation(async (...args: Parameters<typeof fsp.open>) => {
      const handle = await nativeOpen(...args);
      if (String(args[0]) === file) await fsp.appendFile(file, `${message("new", "needle")}\n`);
      return handle;
    });
    const result = await query("needle");
    expect(result.total).toBe(0);
    expect(result.skippedFiles).toBe(1);
    vi.restoreAllMocks();
    vi.spyOn(fsp, "open").mockRejectedValue(new Error("EACCES"));
    expect((await query("needle")).skippedFiles).toBe(1);
    const abort = new AbortController();
    abort.abort();
    await expect(searchHistory({ cwd: "C:/repo", query: "needle" }, abort.signal)).rejects.toThrow(
      "superseded",
    );
  });

  it("cancels an in-progress discovery metadata scan", async () => {
    await session("cancel-metadata", [message("m", "needle")]);
    const controller = new AbortController();
    const read = sessionMeta.scanSessionFile;
    vi.spyOn(sessionMeta, "scanSessionFile").mockImplementation(async (file, offset, signal) => {
      controller.abort();
      return read(file, offset, signal);
    });
    await expect(
      searchHistory({ cwd: "C:/repo", query: "needle" }, controller.signal),
    ).rejects.toThrow("superseded");
  });

  it("does not follow directory symlinks outside the sessions realpath", async () => {
    const external = path.join(root, "external");
    await fsp.mkdir(external);
    await fsp.writeFile(
      path.join(external, "escape.jsonl"),
      `${header("escape")}\n${message("m", "needle")}\n`,
    );
    await fsp.symlink(
      external,
      path.join(sessionDir, "escape"),
      process.platform === "win32" ? "junction" : "dir",
    );
    expect((await query("needle")).total).toBe(0);
    expect(await locateHistoryMessage({ sessionId: "escape", entryId: "m" })).toBeNull();
  });

  it("rejects invalid inputs before discovery", async () => {
    for (const raw of [
      null,
      {},
      { cwd: "", query: "x" },
      { cwd: "C:/repo", query: " " },
      { cwd: "C:/repo", query: "x", offset: -1 },
      { cwd: "C:/repo", query: "x", snapshot: "untrusted" },
      { cwd: "C:/repo", query: "x", snapshot: 1 },
      { cwd: "C:/repo", query: "x", includeArchived: "true" },
      { cwd: "C:/repo", query: "x".repeat(513) },
    ])
      expect(() => requireHistorySearchRequest(raw)).toThrow();
    await expect(locateHistoryMessage({ sessionId: "../file", entryId: "x" })).rejects.toThrow(
      "Invalid",
    );
  });
});
