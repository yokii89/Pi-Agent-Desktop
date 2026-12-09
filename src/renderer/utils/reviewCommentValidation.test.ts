import { describe, expect, it, vi } from "vitest";
import type { TranslateFn } from "../../shared/i18n/types";
import type { GitChange, GitCompareItem, GitFileDiff } from "../../shared/ipc";
import { ComposerDraftStore } from "../stores/composerDrafts";
import { ReviewCommentDrafts } from "../stores/reviewCommentDrafts";
import { createReviewCommentSource, type ReviewComment } from "./reviewComments";
import {
  type ReviewCommentTransferBatch,
  transferReviewCommentBatch,
} from "./reviewCommentTransfer";
import {
  type ReviewCommentGitReader,
  reviewCommentBatchIsCurrent,
  validateReviewComments,
} from "./reviewCommentValidation";

function diff(overrides: Partial<GitFileDiff> = {}): GitFileDiff {
  return {
    path: "src/a.ts",
    oldPath: null,
    binary: false,
    conflicted: false,
    truncated: false,
    hunks: [
      {
        header: "@@ -1 +1 @@",
        lines: [
          { kind: "del", text: "old", oldLine: 1, newLine: null },
          { kind: "add", text: "new", oldLine: null, newLine: 1 },
        ],
      },
    ],
    ...overrides,
  };
}

function comment(
  id = "first",
  changeOverrides: Partial<GitChange> = {},
  original = diff(),
): ReviewComment {
  const change: GitChange = {
    path: "src/a.ts",
    oldPath: null,
    status: "modified",
    layer: "unstaged",
    additions: 1,
    deletions: 1,
    ...changeOverrides,
  };
  return {
    id,
    source: createReviewCommentSource("D:/project", "D:/project", change, original),
    lines: original.hunks[0]?.lines ?? [],
    text: "Handle the empty case",
    status: "unchecked",
  };
}

function comparison(path: string, differs = false): GitCompareItem {
  return {
    path,
    inSnapshot: true,
    inWorktree: true,
    worktreeOid: "blob",
    differs,
  };
}

function reader(): ReviewCommentGitReader {
  return {
    diff: vi.fn(async () => diff()),
    compareSnapshot: vi.fn(async () => ({ items: [comparison("src/a.ts")] })),
  };
}

describe("review comment source validation", () => {
  it("limits concurrent Git requests to four sources for a large review batch", async () => {
    const git = reader();
    let active = 0;
    let peak = 0;
    const releases: (() => void)[] = [];
    vi.mocked(git.diff).mockImplementation(async (request) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise<void>((resolve) => releases.push(resolve));
      active -= 1;
      return diff({ path: request.path });
    });
    const comments = Array.from({ length: 9 }, (_, index) => {
      const path = `src/${index}.ts`;
      return comment(String(index), { path }, diff({ path }));
    });
    const result = validateReviewComments(comments, git);
    await vi.waitFor(() => expect(releases).toHaveLength(4));
    for (const release of releases.slice(0, 4)) release();
    await vi.waitFor(() => expect(releases).toHaveLength(8));
    for (const release of releases.slice(4, 8)) release();
    await vi.waitFor(() => expect(releases).toHaveLength(9));
    releases[8]();
    expect([...(await result).values()]).toEqual(Array(9).fill("current"));
    expect(peak).toBe(4);
    expect(active).toBe(0);
  });

  it("shares one Git read for multiple comments on the same source", async () => {
    const git = reader();
    const result = await validateReviewComments([comment("one"), comment("two")], git);
    expect([...result]).toEqual([
      ["one", "current"],
      ["two", "current"],
    ]);
    expect(git.diff).toHaveBeenCalledTimes(1);
    expect(git.compareSnapshot).not.toHaveBeenCalled();
  });

  it("reads distinct files separately and checks every captured fingerprint", async () => {
    const git = reader();
    const second = comment("two", { path: "src/b.ts" }, diff({ path: "src/b.ts" }));
    vi.mocked(git.diff).mockImplementation(async (request) =>
      diff({ path: request.path, hunks: request.path === "src/b.ts" ? [] : diff().hunks }),
    );
    const result = await validateReviewComments([comment("one"), second], git);
    expect(result.get("one")).toBe("current");
    expect(result.get("two")).toBe("changed");
    expect(git.diff).toHaveBeenCalledTimes(2);
  });

  it("shares reads even when comments captured different revisions of one file", async () => {
    const git = reader();
    const previous = comment("previous", {}, diff({ oldPath: "previous.ts" }));
    const result = await validateReviewComments([previous, comment()], git);
    expect(result.get("previous")).toBe("changed");
    expect(result.get("first")).toBe("current");
    expect(git.diff).toHaveBeenCalledTimes(1);
  });

  it.each(["truncated", "binary", "conflicted"] as const)(
    "does not claim a %s diff is current, even if the fingerprint matches",
    async (flag) => {
      const current = diff({ [flag]: true });
      const git = reader();
      vi.mocked(git.diff).mockResolvedValue(current);
      const result = await validateReviewComments([comment("one", {}, current)], git);
      expect(result.get("one")).toBe("unavailable");
    },
  );

  it("keeps a failed file unavailable without discarding successfully checked files", async () => {
    const git = reader();
    vi.mocked(git.diff).mockImplementation(async (request) => {
      if (request.path === "src/b.ts") throw new Error("git unavailable");
      return diff();
    });
    const result = await validateReviewComments(
      [comment(), comment("two", { path: "src/b.ts" })],
      git,
    );
    expect(result.get("first")).toBe("current");
    expect(result.get("two")).toBe("unavailable");
  });

  it("marks a staged note changed when unstaged edits changed the live file", async () => {
    const git = reader();
    vi.mocked(git.diff).mockResolvedValue(diff({ worktreeMatchesIndex: false }));
    const result = await validateReviewComments([comment("one", { layer: "staged" })], git);
    expect(result.get("one")).toBe("changed");
    expect(git.diff).toHaveBeenCalledExactlyOnceWith({
      cwd: "D:/project",
      path: "src/a.ts",
      oldPath: null,
      layer: "staged",
      snapshot: undefined,
      verifyWorktree: true,
    });
  });

  it("accepts a staged note only when the index matches and no live edits exist", async () => {
    const git = reader();
    vi.mocked(git.diff).mockResolvedValue(diff({ worktreeMatchesIndex: true }));
    expect(
      (await validateReviewComments([comment("one", { layer: "staged" })], git)).get("one"),
    ).toBe("current");
  });

  it("does not accept staged comments when the live-file check is truncated or fails", async () => {
    for (const fails of [false, true]) {
      const git = reader();
      vi.mocked(git.diff).mockImplementation(async () => {
        if (fails) throw new Error("live read failed");
        return diff({ truncated: true });
      });
      const result = await validateReviewComments([comment("one", { layer: "staged" })], git);
      expect(result.get("one")).toBe("unavailable");
    }
  });

  it("does not infer matching worktree contents when a host omits verification", async () => {
    expect(
      (await validateReviewComments([comment("one", { layer: "staged" })], reader())).get("one"),
    ).toBe("unavailable");
  });

  it("requires confirmation when a deleted or renamed path is recreated outside the index", async () => {
    for (const status of ["deleted", "renamed"] as const) {
      const git = reader();
      vi.mocked(git.diff).mockImplementation(async (request) =>
        request.layer === "staged" ? diff({ worktreeMatchesIndex: false }) : diff({ hunks: [] }),
      );
      const result = await validateReviewComments(
        [comment("one", { layer: "staged", status })],
        git,
      );
      expect(result.get("one")).toBe("changed");
      expect(git.diff).toHaveBeenCalledTimes(1);
    }
  });

  it("checks snapshot notes against both rename paths and deduplicates comparison reads", async () => {
    const original = diff({ oldPath: "src/previous.ts" });
    const overrides: Partial<GitChange> = {
      oldPath: "src/previous.ts",
      snapshot: { before: "tree-before", after: "tree-after" },
    };
    const git = reader();
    vi.mocked(git.diff).mockResolvedValue(original);
    vi.mocked(git.compareSnapshot).mockResolvedValue({
      items: [comparison("src/a.ts"), comparison("src/previous.ts")],
    });
    const result = await validateReviewComments(
      [comment("one", overrides, original), comment("two", overrides, original)],
      git,
    );
    expect([...result.values()]).toEqual(["current", "current"]);
    expect(git.compareSnapshot).toHaveBeenCalledExactlyOnceWith({
      cwd: "D:/project",
      treeOid: "tree-after",
      paths: ["src/a.ts", "src/previous.ts"],
    });
  });

  it("marks immutable snapshot diffs changed when the working file has since changed", async () => {
    const git = reader();
    vi.mocked(git.compareSnapshot).mockResolvedValue({ items: [comparison("src/a.ts", true)] });
    const result = await validateReviewComments(
      [comment("one", { snapshot: { before: "before", after: "after" } })],
      git,
    );
    expect(result.get("one")).toBe("changed");
  });

  it.each(["missing-current", "missing-old", "error"])(
    "does not accept incomplete snapshot verification: %s",
    async (scenario) => {
      const git = reader();
      vi.mocked(git.compareSnapshot).mockImplementation(async () => {
        if (scenario === "error") throw new Error("missing tree");
        return { items: [comparison(scenario === "missing-old" ? "src/a.ts" : "src/previous.ts")] };
      });
      const result = await validateReviewComments(
        [
          comment("one", {
            oldPath: "src/previous.ts",
            snapshot: { before: "before", after: "after" },
          }),
        ],
        git,
      );
      expect(result.get("one")).toBe("unavailable");
    },
  );

  it("accepts case and slash variants in Windows snapshot responses", async () => {
    const git = reader();
    vi.mocked(git.compareSnapshot).mockResolvedValue({ items: [comparison("SRC\\A.TS")] });
    const result = await validateReviewComments(
      [comment("one", { snapshot: { before: "before", after: "after" } })],
      git,
    );
    expect(result.get("one")).toBe("current");
  });
});

describe("review batch ownership while Git checks are pending", () => {
  it("allows later additions without transferring or clearing them", () => {
    const original = comment();
    const captured = { scope: "repo-a/session-a", draftKey: "session:a", comments: [original] };
    expect(
      reviewCommentBatchIsCurrent(captured, {
        ...captured,
        comments: [original, comment("later")],
      }),
    ).toBe(true);
  });

  it("rejects another session or repository and rejects removed or edited notes", () => {
    const original = comment();
    const captured = { scope: "repo-a/session-a", draftKey: "session:a", comments: [original] };
    expect(reviewCommentBatchIsCurrent(captured, { ...captured, scope: "repo-b/session-a" })).toBe(
      false,
    );
    expect(reviewCommentBatchIsCurrent(captured, { ...captured, draftKey: "session:b" })).toBe(
      false,
    );
    expect(reviewCommentBatchIsCurrent(captured, { ...captured, comments: [] })).toBe(false);
    expect(
      reviewCommentBatchIsCurrent(captured, {
        ...captured,
        comments: [{ ...original, text: "newer opinion" }],
      }),
    ).toBe(false);
  });

  it("does not accept an empty batch or a missing repository scope", () => {
    const empty = { scope: null, draftKey: "home:", comments: [] };
    expect(reviewCommentBatchIsCurrent(empty, empty)).toBe(false);
    const batch = { ...empty, scope: "repo/session" };
    expect(reviewCommentBatchIsCurrent(batch, batch)).toBe(false);
  });
});

describe("validated review batches transfer into real composer and comment stores", () => {
  const translate: TranslateFn = (key, params) =>
    key.replace("ui.review.comments.", "") + (params ? ` ${JSON.stringify(params)}` : "");

  function setup() {
    const drafts = new ComposerDraftStore();
    const notes = new ReviewCommentDrafts();
    const captured = comment();
    const scope = "repository/composer-a";
    const draftKey = "session:a";
    notes.add(scope, captured.source, captured.lines, captured.text);
    const batch: ReviewCommentTransferBatch = {
      scope,
      draftKey,
      comments: notes.get(scope),
      target: drafts.bind(draftKey),
      statuses: new Map(),
    };
    const context = { scope, draftKey, drafts, comments: notes, t: translate };
    return { drafts, notes, scope, draftKey, batch, context };
  }

  it("preserves existing text, files, images and references without submitting a prompt", async () => {
    const { drafts, batch, context, draftKey, notes, scope } = setup();
    drafts.update(draftKey, (draft) => ({
      ...draft,
      content: [
        { kind: "text", text: "Keep my instructions and this quote." },
        { kind: "file", path: "D:/project/reference.ts" },
        { kind: "slash", name: "skill:review" },
      ],
      fileMentions: [{ path: "D:/project/reference.ts", displayPath: "reference.ts" }],
      fileAttachments: [
        {
          id: "attachment",
          name: "notes.md",
          path: "D:/project/notes.md",
          displayPath: "notes.md",
          kind: "file",
        },
      ],
      imageAttachments: [
        {
          id: "image",
          name: "reference.png",
          mimeType: "image/png",
          width: 1,
          height: 1,
          byteLength: 1,
          previewUrl: "data:image/png;base64,AA==",
          data: "AA==",
        },
      ],
    }));
    batch.target.enqueue({ kind: "quote", text: "An already queued quotation" });
    const before = batch.target.getSnapshot();
    const submit = vi.spyOn(batch.target, "submit");
    const storeSubmit = vi.spyOn(drafts, "submit");
    batch.statuses = await validateReviewComments(batch.comments, reader());
    expect(transferReviewCommentBatch(batch, context)).toBe("transferred");
    const after = batch.target.getSnapshot();
    expect(after.content).toBe(before.content);
    expect(after.fileMentions).toBe(before.fileMentions);
    expect(after.fileAttachments).toBe(before.fileAttachments);
    expect(after.imageAttachments).toBe(before.imageAttachments);
    expect(after.sending).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    expect(storeSubmit).not.toHaveBeenCalled();
    const edits = batch.target.takeEdits();
    expect(edits).toHaveLength(2);
    expect(edits[0]).toEqual({ kind: "quote", text: "An already queued quotation" });
    expect(edits[1].kind).toBe("text");
    expect(edits[1].text).toContain("Handle the empty case");
    expect(notes.get(scope)).toEqual([]);
  });

  it("does not enqueue into either draft when the session changes during Git validation", async () => {
    const { drafts, batch, context, notes, scope } = setup();
    const git = reader();
    let resolve!: (value: GitFileDiff) => void;
    vi.mocked(git.diff).mockReturnValue(
      new Promise<GitFileDiff>((done) => {
        resolve = done;
      }),
    );
    const validation = validateReviewComments(batch.comments, git);
    const other = drafts.bind("session:b");
    const otherBefore = other.getSnapshot();
    const switched = { ...context, scope: "repository/composer-b", draftKey: "session:b" };
    resolve(diff());
    batch.statuses = await validation;
    expect(transferReviewCommentBatch(batch, switched)).toBe("changed");
    expect(batch.target.getSnapshot().edits).toEqual([]);
    expect(other.getSnapshot()).toBe(otherBefore);
    expect(notes.get(scope)).toBe(batch.comments);
  });

  it("clears exactly the validated batch while preserving newly added notes", async () => {
    const { batch, context, notes, scope } = setup();
    const validation = validateReviewComments(batch.comments, reader());
    const another = comment("later");
    const later = notes.add(scope, another.source, another.lines, "A newer comment to keep");
    batch.statuses = await validation;
    expect(transferReviewCommentBatch(batch, context)).toBe("transferred");
    expect(notes.get(scope)).toEqual([later]);
    const [edit] = batch.target.takeEdits();
    expect(edit.text).toContain(batch.comments[0].text);
    expect(edit.text).not.toContain(later.text);
  });

  it("retains an edited note and cancels the captured batch instead of clearing newer text", async () => {
    const { batch, context, notes, scope } = setup();
    const validation = validateReviewComments(batch.comments, reader());
    notes.update(scope, batch.comments[0].id, "An updated opinion");
    batch.statuses = await validation;
    expect(transferReviewCommentBatch(batch, context)).toBe("changed");
    expect(batch.target.getSnapshot().edits).toEqual([]);
    expect(notes.get(scope)[0].text).toBe("An updated opinion");
  });

  it("does not transfer twice when duplicate validation receipts settle", async () => {
    const { batch, context } = setup();
    const duplicate: ReviewCommentTransferBatch = { ...batch };
    [batch.statuses, duplicate.statuses] = await Promise.all([
      validateReviewComments(batch.comments, reader()),
      validateReviewComments(duplicate.comments, reader()),
    ]);
    expect(transferReviewCommentBatch(batch, context)).toBe("transferred");
    expect(transferReviewCommentBatch(duplicate, context)).toBe("changed");
    expect(batch.target.takeEdits()).toHaveLength(1);
    expect(batch.target.takeEdits()).toEqual([]);
  });

  it("requires explicit consent before transferring unavailable code with its warning", async () => {
    const { batch, context, notes, scope } = setup();
    const git = reader();
    vi.mocked(git.diff).mockRejectedValue(new Error("Could not read git"));
    batch.statuses = await validateReviewComments(batch.comments, git);
    expect(transferReviewCommentBatch(batch, context)).toBe("needsConfirmation");
    expect(notes.get(scope)).toBe(batch.comments);
    expect(batch.target.getSnapshot().edits).toEqual([]);
    expect(transferReviewCommentBatch(batch, { ...context, allowStale: true })).toBe("transferred");
    expect(batch.target.takeEdits()[0].text).toContain("promptUnavailable");
  });

  it("rejects a replaced home handle even if a stale callback retains the old key", async () => {
    const { drafts, notes, batch, context } = setup();
    batch.statuses = await validateReviewComments(batch.comments, reader());
    drafts.move(batch.draftKey, "session:claimed");
    const newHome = drafts.bind(batch.draftKey);
    expect(newHome).not.toBe(batch.target);
    expect(transferReviewCommentBatch(batch, context)).toBe("changed");
    expect(newHome.getSnapshot().edits).toEqual([]);
    expect(batch.target.getSnapshot().edits).toEqual([]);
    expect(notes.get(batch.scope)).toBe(batch.comments);
    const migrated = { ...batch, draftKey: "session:claimed" };
    expect(transferReviewCommentBatch(migrated, { ...context, draftKey: "session:claimed" })).toBe(
      "transferred",
    );
  });
});
