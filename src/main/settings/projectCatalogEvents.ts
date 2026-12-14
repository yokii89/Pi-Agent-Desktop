const listeners = new Set<() => void>();

/** Observe committed project settings without sharing paths or the settings object. */
export function subscribeProjectCatalog(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Consumers re-read their own authorized view after the settings cache has been replaced. */
export function publishProjectCatalogChange(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // A companion failure must not turn a committed local edit into a failed save.
    }
  }
}
