import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { HistorySearchHit, HistorySearchRequest } from "../../../shared/historySearch";
import { sessionService } from "../../services/sessionService";

interface SearchState {
  hits: HistorySearchHit[];
  total: number;
  nextOffset: number | null;
  skippedFiles: number;
  loading: boolean;
  loadingMore: boolean;
  searched: boolean;
  failedOffset: number | null;
  updated: boolean;
}

function emptySearch(loading = false): SearchState {
  return {
    hits: [],
    total: 0,
    nextOffset: null,
    skippedFiles: 0,
    loading,
    loadingMore: false,
    searched: false,
    failedOffset: null,
    updated: false,
  };
}

/** Searches saved bodies through IPC, discarding responses from superseded search generations. */
export function useHistorySearch(open: boolean, cwd: string | null, query: string) {
  const [includeArchived, setIncludeArchived] = useState(false);
  const [state, setState] = useState<SearchState>(emptySearch);
  const generation = useRef(0);
  const inFlight = useRef<number | null>(null);
  const snapshot = useRef<string | undefined>(undefined);

  const requestPage = useCallback(
    async (epoch: number, offset: number): Promise<void> => {
      if (!open || !cwd || !query.trim() || epoch !== generation.current) return;
      if (inFlight.current === epoch) return;
      inFlight.current = epoch;
      const append = offset > 0;
      const request: HistorySearchRequest = {
        cwd,
        query,
        includeArchived,
        offset,
        ...(append && snapshot.current ? { snapshot: snapshot.current } : {}),
      };
      setState((previous) => ({
        ...previous,
        loading: !append,
        loadingMore: append,
        failedOffset: null,
      }));
      try {
        const result = await sessionService.searchHistory(request);
        if (epoch !== generation.current) return;
        snapshot.current = result.snapshot;
        setState((previous) => {
          if (epoch !== generation.current) return previous;
          const hits = append && !result.reset ? [...previous.hits] : [];
          const seen = new Set(
            hits.map((hit) => JSON.stringify([hit.target.sessionId, hit.target.entryId])),
          );
          for (const hit of result.hits) {
            const key = JSON.stringify([hit.target.sessionId, hit.target.entryId]);
            if (seen.has(key)) continue;
            seen.add(key);
            hits.push(hit);
          }
          return {
            hits,
            total: result.total,
            nextOffset: result.nextOffset,
            skippedFiles: result.skippedFiles,
            loading: false,
            loadingMore: false,
            searched: true,
            failedOffset: null,
            updated: result.reset || (append && previous.updated),
          };
        });
      } catch {
        if (epoch !== generation.current) return;
        setState((previous) =>
          epoch === generation.current
            ? { ...previous, loading: false, loadingMore: false, failedOffset: offset }
            : previous,
        );
      } finally {
        if (inFlight.current === epoch) inFlight.current = null;
      }
    },
    [open, cwd, query, includeArchived],
  );

  // Invalidate before paint so a scope/query change never exposes the preceding results.
  useLayoutEffect(() => {
    const epoch = ++generation.current;
    const enabled = open && !!cwd && !!query.trim();
    snapshot.current = undefined;
    setState(emptySearch(enabled));
    const timer = enabled ? window.setTimeout(() => void requestPage(epoch, 0), 200) : null;
    return () => {
      generation.current += 1;
      if (open) sessionService.cancelHistorySearch();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [open, cwd, query, requestPage]);

  const loadMore = useCallback(() => {
    if (state.nextOffset !== null) void requestPage(generation.current, state.nextOffset);
  }, [requestPage, state.nextOffset]);

  const retry = useCallback(() => {
    void requestPage(generation.current, state.failedOffset ?? 0);
  }, [requestPage, state.failedOffset]);

  return {
    ...state,
    query,
    includeArchived,
    setIncludeArchived,
    loadMore,
    retry,
  };
}
