import { ChatCircle } from "@phosphor-icons/react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HistorySearchHit } from "../../../shared/historySearch";
import { useT } from "../../hooks/useT";
import { useHistoryNavigation } from "../../stores/historyNavigation";
import { useProjectStore } from "../../stores/projectStore";
import { useSessionMeta } from "../../stores/sessionStore";
import { findOwningProject } from "../../utils/sessionGroups";
import { sessionTitle } from "../../utils/sessionTitle";
import type { PaletteItem } from "../CommandPalette/types";
import { useHistorySearch } from "./useHistorySearch";

/** Adapts saved-body search to the palette while keeping source navigation scoped to its query. */
export function useHistoryPalette(open: boolean, query: string, close: () => void) {
  const t = useT();
  const { projects, currentProject } = useProjectStore();
  const { sessionWorkingDir } = useSessionMeta();
  const { openMessage, quoteMessage, cancelNavigation, loading } = useHistoryNavigation();
  const resolvedOwner = sessionWorkingDir
    ? findOwningProject(sessionWorkingDir, projects)
    : currentProject;
  const resolvedCwd = resolvedOwner?.dir ?? sessionWorkingDir ?? null;
  const navigationPending = useRef(false);
  const scopeRef = useRef({ owner: resolvedOwner, cwd: resolvedCwd });
  // Opening a result switches the active session before its transcript read completes.
  // Keep that navigation's search scope until it settles so the cwd change cannot cancel itself.
  if (!navigationPending.current) scopeRef.current = { owner: resolvedOwner, cwd: resolvedCwd };
  const { owner, cwd } = scopeRef.current;
  const search = useHistorySearch(open, cwd, query);
  const epochRef = useRef<object | null>(null);
  const [opening, setOpening] = useState(false);
  const busy = loading || opening;

  // A dismissed search or changed scope must not finish a previous source navigation later.
  // biome-ignore lint/correctness/useExhaustiveDependencies: every search identity replaces the navigation epoch
  useLayoutEffect(() => {
    epochRef.current = open ? {} : null;
    return () => {
      epochRef.current = null;
      if (navigationPending.current) cancelNavigation();
    };
  }, [open, cwd, query, search.includeArchived, cancelNavigation]);

  const openSource = useCallback(
    async (hit: HistorySearchHit): Promise<void> => {
      const epoch = epochRef.current;
      if (!open || !epoch || busy || navigationPending.current) return;
      navigationPending.current = true;
      setOpening(true);
      try {
        const opened = await openMessage(hit.target, query.trim());
        if (opened && epoch === epochRef.current) {
          // Mark success before closing: the palette cleanup cancels pending navigation.
          navigationPending.current = false;
          close();
        }
      } finally {
        navigationPending.current = false;
        setOpening(false);
      }
    },
    [open, busy, openMessage, query, close],
  );

  const quoteHit = useCallback(
    (hit: HistorySearchHit): void => {
      if (!open || !epochRef.current || busy || navigationPending.current) return;
      close();
      quoteMessage(hit.target);
    },
    [open, busy, close, quoteMessage],
  );

  const items = useMemo<PaletteItem[]>(
    () =>
      search.hits.map((hit) => ({
        id: `history:${JSON.stringify([hit.target.sessionId, hit.target.entryId])}`,
        section: "history",
        title: sessionTitle(hit.session, t("palette.session.untitled")),
        icon: ChatCircle,
        searchText: "",
        historyHit: hit,
        keepOpen: true,
        run: () => openSource(hit),
      })),
    [search.hits, openSource, t],
  );

  return { ...search, cwd, owner, items, busy, quoteHit };
}

export type HistoryPaletteResults = ReturnType<typeof useHistoryPalette>;
