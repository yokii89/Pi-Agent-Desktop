import type {
  GitCompareSnapshotRequest,
  GitCompareSnapshotResult,
  GitDiffRequest,
  GitFileDiff,
} from "../../shared/ipc";
import { type ReviewComment, reviewDiffFingerprint } from "./reviewComments";

export type ReviewCommentStatus = ReviewComment["status"];

/** Only bounded Git reads are needed; dependency injection keeps validation pure-testable. */
export interface ReviewCommentGitReader {
  diff(request: GitDiffRequest): Promise<GitFileDiff>;
  compareSnapshot(request: GitCompareSnapshotRequest): Promise<GitCompareSnapshotResult>;
}

const pathKey = (path: string): string => path.replace(/\\/g, "/").toLowerCase();

function unavailable(diff: GitFileDiff): boolean {
  return diff.truncated || diff.binary || diff.conflicted;
}

/** Re-read each unique source; a failed or incomplete check must never report current. */
export async function validateReviewComments(
  comments: readonly ReviewComment[],
  git: ReviewCommentGitReader,
): Promise<ReadonlyMap<string, ReviewCommentStatus>> {
  const diffRequests = new Map<string, Promise<GitFileDiff>>();
  const compareRequests = new Map<string, Promise<GitCompareSnapshotResult>>();
  const readDiff = (request: GitDiffRequest): Promise<GitFileDiff> => {
    const key = JSON.stringify(request);
    let promise = diffRequests.get(key);
    if (!promise) {
      promise = Promise.resolve().then(() => git.diff(request));
      diffRequests.set(key, promise);
    }
    return promise;
  };
  const readSnapshot = (request: GitCompareSnapshotRequest): Promise<GitCompareSnapshotResult> => {
    const key = JSON.stringify(request);
    let promise = compareRequests.get(key);
    if (!promise) {
      promise = Promise.resolve().then(() => git.compareSnapshot(request));
      compareRequests.set(key, promise);
    }
    return promise;
  };

  const inspect = async (
    comment: ReviewComment,
  ): Promise<readonly [string, ReviewCommentStatus]> => {
    const { source } = comment;
    const { change } = source;
    const request: GitDiffRequest = {
      cwd: source.cwd,
      path: change.path,
      oldPath: change.oldPath,
      layer: change.layer,
      snapshot: change.snapshot,
    };
    try {
      const fresh = await readDiff(request);
      if (unavailable(fresh)) return [comment.id, "unavailable"];
      if (reviewDiffFingerprint(fresh) !== source.fingerprint) return [comment.id, "changed"];

      if (change.snapshot) {
        const paths = [...new Set([change.path, ...(change.oldPath ? [change.oldPath] : [])])];
        const compared = await readSnapshot({
          cwd: source.cwd,
          treeOid: change.snapshot.after,
          paths,
        });
        const byPath = new Map(compared.items.map((item) => [pathKey(item.path), item]));
        // A rename must check both names, including paths absent from the after-tree.
        if (paths.some((path) => !byPath.has(pathKey(path)))) {
          return [comment.id, "unavailable"];
        }
        if (paths.some((path) => byPath.get(pathKey(path))?.differs)) {
          return [comment.id, "changed"];
        }
      } else if (change.layer === "staged") {
        // A matching index diff does not prove the live worktree still matches it.
        const unstaged = await readDiff({
          cwd: source.cwd,
          path: change.path,
          oldPath: change.oldPath,
          layer: "unstaged",
        });
        if (unavailable(unstaged)) return [comment.id, "unavailable"];
        if (unstaged.hunks.length > 0) return [comment.id, "changed"];
      }
      return [comment.id, "current"];
    } catch {
      return [comment.id, "unavailable"];
    }
  };
  const results: (readonly [string, ReviewCommentStatus])[] = new Array(comments.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, comments.length) }, async () => {
      while (next < comments.length) {
        const index = next++;
        results[index] = await inspect(comments[index]);
      }
    }),
  );
  return new Map(results);
}

export interface ReviewCommentBatch {
  scope: string | null;
  draftKey: string;
  comments: readonly ReviewComment[];
}

/** New notes may remain; an edited, removed, or retargeted submitted note cancels the batch. */
export function reviewCommentBatchIsCurrent(
  submitted: ReviewCommentBatch,
  current: ReviewCommentBatch,
): boolean {
  return (
    submitted.scope !== null &&
    submitted.scope === current.scope &&
    submitted.draftKey === current.draftKey &&
    submitted.comments.length > 0 &&
    submitted.comments.every((comment) => current.comments.includes(comment))
  );
}
