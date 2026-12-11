import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import type { HistoryMessageLocation, SessionMessageTarget } from "../../shared/historySearch";
import { useT } from "../hooks/useT";
import { sessionService } from "../services/sessionService";
import { findOwningProject } from "../utils/sessionGroups";
import { useProjectStore } from "./projectStore";
import { useSessionMeta } from "./sessionStore";
import { useUiStore } from "./uiStore";

interface HistoryNavigationValue {
  location: HistoryMessageLocation | null;
  locationRevision: number;
  locationQuery: string;
  loading: boolean;
  openMessage: (target: SessionMessageTarget, query?: string) => Promise<boolean>;
  closeLocation: () => void;
  cancelNavigation: () => void;
  quoteRequest: SessionMessageTarget | null;
  quoteMessage: (target: SessionMessageTarget) => void;
  closeQuote: () => void;
}

interface SavedLocation {
  location: HistoryMessageLocation;
  navigationRevision: number;
}

const HistoryNavigationContext = createContext<HistoryNavigationValue | null>(null);

/** Historical windows are a reading projection; live session buckets continue receiving events. */
export function HistoryNavigationProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const {
    activeSessionFile,
    sessionWorkingDir,
    navigationRevision,
    readNavigationRevision,
    openSessionFile,
    getSessionIdForFile,
    newSession,
  } = useSessionMeta();
  const { projects, selectProject, readSelectedProjectId } = useProjectStore();
  const { showToast } = useUiStore();
  const [stored, setStored] = useState<SavedLocation | null>(null);
  const [locationRevision, setLocationRevision] = useState(0);
  const [locationQuery, setLocationQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [quoteRequest, setQuoteRequest] = useState<SessionMessageTarget | null>(null);
  const activeFileRef = useRef(activeSessionFile);
  activeFileRef.current = activeSessionFile;
  const activeCwdRef = useRef(sessionWorkingDir);
  activeCwdRef.current = sessionWorkingDir;
  const requestRef = useRef(0);
  const pendingNavigationRef = useRef<{
    requestId: number;
    targetFile: string;
    navigationRevision: number;
    destinationProjectId: string | null;
    originFile: string | null;
    originCwd: string | null;
    originProjectId: string | null;
  } | null>(null);

  const openMessage = useCallback(
    async (target: SessionMessageTarget, query = ""): Promise<boolean> => {
      const request = ++requestRef.current;
      const origin = activeFileRef.current;
      const originCwd = activeCwdRef.current;
      const originProjectId = readSelectedProjectId();
      const originRevision = readNavigationRevision();
      setLoading(true);
      try {
        const location = await sessionService.locateHistoryMessage(target);
        if (
          request !== requestRef.current ||
          readNavigationRevision() !== originRevision ||
          readSelectedProjectId() !== originProjectId
        )
          return false;
        if (!location) {
          showToast(t("history.sourceMissing"));
          return false;
        }
        const destinationProjectId = findOwningProject(location.session.cwd, projects)?.id ?? null;
        selectProject(destinationProjectId);
        const opening = openSessionFile(location.session.file, location.session.cwd ?? undefined);
        const destinationRevision = readNavigationRevision();
        pendingNavigationRef.current = {
          requestId: request,
          targetFile: location.session.file,
          navigationRevision: destinationRevision,
          destinationProjectId,
          originFile: origin,
          originCwd,
          originProjectId,
        };
        await opening;
        const destinationId = getSessionIdForFile(location.session.file);
        if (
          request !== requestRef.current ||
          readNavigationRevision() !== destinationRevision ||
          readSelectedProjectId() !== destinationProjectId ||
          !destinationId ||
          sessionService.getCurrentSessionId() !== destinationId
        )
          return false;
        pendingNavigationRef.current = null;
        setStored({ location, navigationRevision: destinationRevision });
        setLocationQuery(query);
        setLocationRevision((revision) => revision + 1);
        return true;
      } catch {
        if (request === requestRef.current) showToast(t("history.locateFailed"));
        return false;
      } finally {
        if (pendingNavigationRef.current?.requestId === request) {
          pendingNavigationRef.current = null;
        }
        if (request === requestRef.current) setLoading(false);
      }
    },
    [
      getSessionIdForFile,
      readNavigationRevision,
      readSelectedProjectId,
      openSessionFile,
      projects,
      selectProject,
      showToast,
      t,
    ],
  );

  const cancelNavigation = useCallback(() => {
    const pending = pendingNavigationRef.current;
    pendingNavigationRef.current = null;
    requestRef.current += 1;
    sessionService.cancelHistoryLocate();
    setLoading(false);
    // Restore only the navigation being cancelled. A later explicit open (even to the same
    // file) or project choice owns the screen; obsolete completions never roll it back again.
    if (
      pending &&
      pending.originFile !== pending.targetFile &&
      readNavigationRevision() === pending.navigationRevision &&
      readSelectedProjectId() === pending.destinationProjectId
    ) {
      selectProject(pending.originProjectId);
      if (pending.originFile) {
        void openSessionFile(pending.originFile, pending.originCwd ?? undefined);
      } else {
        newSession();
      }
    }
  }, [readNavigationRevision, readSelectedProjectId, openSessionFile, selectProject, newSession]);
  const closeLocation = useCallback(() => {
    cancelNavigation();
    setStored(null);
  }, [cancelNavigation]);
  const quoteMessage = useCallback((target: SessionMessageTarget) => setQuoteRequest(target), []);
  const closeQuote = useCallback(() => setQuoteRequest(null), []);

  const value = useMemo<HistoryNavigationValue>(
    () => ({
      location:
        stored?.location.session.file === activeSessionFile &&
        stored.navigationRevision === navigationRevision
          ? stored.location
          : null,
      locationRevision,
      locationQuery,
      loading,
      openMessage,
      closeLocation,
      cancelNavigation,
      quoteRequest,
      quoteMessage,
      closeQuote,
    }),
    [
      stored,
      activeSessionFile,
      navigationRevision,
      locationRevision,
      locationQuery,
      loading,
      openMessage,
      closeLocation,
      cancelNavigation,
      quoteRequest,
      quoteMessage,
      closeQuote,
    ],
  );
  return (
    <HistoryNavigationContext.Provider value={value}>{children}</HistoryNavigationContext.Provider>
  );
}

/** Shared by search results, saved source links and the historical reading window. */
export function useHistoryNavigation(): HistoryNavigationValue {
  const value = useContext(HistoryNavigationContext);
  if (!value) throw new Error("History navigation requires HistoryNavigationProvider");
  return value;
}

/** Markdown also renders in auxiliary windows where session navigation is unavailable. */
export function useOptionalHistoryNavigation(): HistoryNavigationValue | null {
  return useContext(HistoryNavigationContext);
}
