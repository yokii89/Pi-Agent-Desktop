interface StyleEditOperation {
  /** Whether this operation still belongs to the current document and host. */
  isCurrent: () => boolean;
}

type OperationTask = (operation: StyleEditOperation) => Promise<boolean>;

/** Serializes preview writes and cleanup across document or inspector host changes. */
export function createStyleEditOperations() {
  let revision = 0;
  let applying: Promise<boolean> | null = null;
  let clearing: Promise<boolean> | null = null;

  const scope = (): StyleEditOperation => {
    const startedAt = revision;
    return { isCurrent: () => revision === startedAt };
  };

  return {
    isBusy: (): boolean => applying !== null || clearing !== null,

    apply(run: OperationTask): Promise<boolean> {
      // Cleanup takes priority over both a queued preview and an explicit apply.
      if (clearing) return Promise.resolve(false);
      if (applying) return applying;
      const operation = scope();
      const task = Promise.resolve()
        .then(() => (operation.isCurrent() ? run(operation) : false))
        .then((ok) => operation.isCurrent() && ok)
        .catch(() => false);
      applying = task;
      void task.finally(() => {
        if (applying === task) applying = null;
      });
      return task;
    },

    clear(run: OperationTask): Promise<boolean> {
      if (clearing) return clearing;
      const pending = applying;
      revision += 1;
      const operation = scope();
      const task = Promise.resolve()
        .then(async () => {
          // An already issued IPC write must settle before clearing its sheet.
          if (pending) await pending;
          if (!operation.isCurrent()) return false;
          const ok = await run(operation);
          return operation.isCurrent() && ok;
        })
        .catch(() => false);
      clearing = task;
      void task.finally(() => {
        if (clearing === task) clearing = null;
      });
      return task;
    },

    invalidate(): void {
      revision += 1;
      applying = null;
      clearing = null;
    },
  };
}
