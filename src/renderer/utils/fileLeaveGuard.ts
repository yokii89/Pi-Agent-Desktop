interface FileLeaveOptions {
  hasUnsavedDraft: () => boolean;
  discardDraft: () => void;
  onPrompt: (open: boolean) => void;
}

/** Serialize leave requests so repeated commands cannot replace a pending decision. */
export function createFileLeaveGuard(options: FileLeaveOptions) {
  let pending: (() => void) | null = null;
  let saving = false;
  let generation = 0;

  const cancel = (): void => {
    generation += 1;
    pending = null;
    saving = false;
    options.onPrompt(false);
  };

  return {
    request(action: () => void): boolean {
      if (pending || saving) return false;
      if (!options.hasUnsavedDraft()) {
        action();
        return true;
      }
      pending = action;
      options.onPrompt(true);
      return false;
    },
    cancel,
    /** Whether a leave action is waiting for a decision or conflict resolution. */
    isPending(): boolean {
      return pending !== null;
    },
    discard(): void {
      const action = pending;
      cancel();
      if (!action) return;
      options.discardDraft();
      action();
    },
    async save(saveDraft: () => Promise<boolean | "conflict">): Promise<void> {
      if (!pending || saving) return;
      const token = generation;
      saving = true;
      options.onPrompt(false);
      try {
        const saved = await saveDraft();
        if (token !== generation) return;
        // The conflict dialog owns the next decision; retain the original leave action.
        if (saved === "conflict") return;
        if (!saved) {
          cancel();
          return;
        }
        if (options.hasUnsavedDraft()) {
          options.onPrompt(true);
          return;
        }
        const action = pending;
        cancel();
        action?.();
      } catch (error) {
        if (token === generation) cancel();
        throw error;
      } finally {
        if (token === generation) saving = false;
      }
    },
  };
}
