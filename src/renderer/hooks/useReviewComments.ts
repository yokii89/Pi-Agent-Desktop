import { useCallback, useSyncExternalStore } from "react";
import { type ComposerDraftHandle, composerDraftKey } from "../stores/composerDrafts";
import { useComposerStore } from "../stores/composerStore";
import { useProjectStore } from "../stores/projectStore";
import { reviewCommentDrafts } from "../stores/reviewCommentDrafts";
import { useReviewStore } from "../stores/reviewStore";
import { useSessionMeta } from "../stores/sessionStore";
import { type ReviewComment, reviewCommentScope } from "../utils/reviewComments";

const EMPTY_COMMENTS: readonly ReviewComment[] = [];
interface DraftIdentityState {
  identities: WeakMap<ComposerDraftHandle, string>;
  sequence: number;
}

const identityState = (import.meta.hot?.data.reviewCommentIdentities as
  | DraftIdentityState
  | undefined) ?? { identities: new WeakMap<ComposerDraftHandle, string>(), sequence: 0 };

// HMR must not reassign an existing scope to a different composer in the same repository.
if (import.meta.hot) {
  import.meta.hot.dispose((data) => {
    data.reviewCommentIdentities = identityState;
  });
}

function draftIdentity(draft: ComposerDraftHandle): string {
  let identity = identityState.identities.get(draft);
  if (!identity) {
    identity = `composer:${++identityState.sequence}`;
    identityState.identities.set(draft, identity);
  }
  return identity;
}

/** Resolve ownership without subscribing the full Diff to every comment keystroke. */
export function useReviewCommentTarget() {
  const { repoRoot, cwd } = useReviewStore();
  const { activeSessionId, phase } = useSessionMeta();
  const { currentProject } = useProjectStore();
  const { drafts } = useComposerStore();
  const draftKey = composerDraftKey(activeSessionId, currentProject?.dir ?? null, phase);
  // A home draft moves to its session key after first send; notes follow the same handle.
  const scope = repoRoot
    ? reviewCommentScope(repoRoot, draftIdentity(drafts.bind(draftKey)))
    : null;
  return { scope, draftKey, cwd, repoRoot };
}

/** Scope follows the composer, so switching a session never transfers another task's notes. */
export function useReviewComments() {
  const target = useReviewCommentTarget();
  const { scope } = target;
  const getSnapshot = useCallback(
    () => (scope ? reviewCommentDrafts.get(scope) : EMPTY_COMMENTS),
    [scope],
  );
  const comments = useSyncExternalStore(reviewCommentDrafts.subscribe, getSnapshot);
  return { ...target, comments };
}
