import { useSyncExternalStore } from "react";
import { ComposerDraftStore } from "../../src/renderer/stores/composerDrafts";
import type { ComputerPermission } from "../../src/shared/computer/tasks";
import type { LocaleId } from "../../src/shared/i18n";

export { THINKING_LABEL_KEY } from "../../src/renderer/stores/composerStore";

interface ControlFixtureState {
  sessionId: string | null;
  locale: LocaleId;
  page: "session" | "extensions";
  rightSidebarOpen: boolean;
  permission: ComputerPermission | null;
}
let state: ControlFixtureState = {
  sessionId: null,
  locale: "zh-CN",
  page: "session",
  rightSidebarOpen: false,
  permission: "read",
};
const listeners = new Set<() => void>();
let navigationRevision = 0;
export const readNavigationRevision = () => navigationRevision;
export const isSessionInputTarget = (id: string) =>
  state.sessionId === id && state.page === "session";
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => state;
export function controlPermission(): ComputerPermission | null {
  return state.permission;
}
export function setControlAccess(permission: ComputerPermission | null): void {
  state = { ...state, permission };
  for (const listener of listeners) listener();
}
export const voiceDrafts = new ComposerDraftStore();
export const bindVoiceDraft = (id: string) => voiceDrafts.bind(`session:${id}`);
let toastSink: ((message: string) => void) | undefined;
let settingsOpens = 0;
export const controlSettingsOpens = () => settingsOpens;
export function setControlToastSink(sink?: (message: string) => void) {
  toastSink = sink;
}
function showToast(message: string) {
  if (toastSink) toastSink(message);
  else throw new Error(message);
}
export function setControlFixture(
  sessionId: string | null,
  locale = state.locale,
  layout: Partial<Pick<ControlFixtureState, "page" | "rightSidebarOpen">> = {},
): void {
  if (sessionId !== state.sessionId || (layout.page && layout.page !== state.page))
    navigationRevision++;
  state = { ...state, sessionId, locale, ...layout };
  for (const listener of listeners) listener();
}
export function useSessionMeta() {
  const value = useSyncExternalStore(subscribe, snapshot);
  return {
    activeSessionId: value.sessionId,
    activeSessionFile: null,
    allSessions: [],
    pinnedFiles: [],
    firstUserText: null,
    sessionWorkingDir: null,
    phase: value.sessionId ? "idle" : "empty",
    modelLabel: "Fixture vision",
    modelProvider: null,
    modelId: null,
    processAlive: false,
    ensureSession: async () => {
      const id = state.sessionId ?? "first-session";
      const revision = navigationRevision;
      if (!state.sessionId) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        if (revision === navigationRevision) setControlFixture(id);
      }
      return id;
    },
    readNavigationRevision,
    isSessionInputTarget,
    bindVoiceDraft,
    getSessionFileById: (id: string) => `fixture:${id}`,
    openSessionFile: async (file: string) => {
      const prefix = file.startsWith("fixture:") ? "fixture:" : "pending:";
      setControlFixture(file.slice(prefix.length));
    },
  };
}
export function useUiStore() {
  const value = useSyncExternalStore(subscribe, snapshot);
  return {
    locale: value.locale,
    page: value.page,
    rightSidebarOpen: value.rightSidebarOpen,
    navCollapsed: true,
    thinkingAnimation: "pi",
    shortcuts: {},
    showToast,
    navigate: (page: ControlFixtureState["page"]) =>
      setControlFixture(state.sessionId, state.locale, { page }),
    openSettings: () => {
      settingsOpens++;
    },
  };
}

export function useSessionContextUsage() {
  return { sessionStats: null, contextWindow: null, autoCompactionEnabled: false };
}

export function isPendingFile(): boolean {
  return false;
}

export function useComposerStore() {
  return {
    drafts: voiceDrafts,
    thinkingLevel: "medium",
    thinkingLevels: ["low", "medium", "high"],
    setThinkingLevel: () => {},
  };
}

export function useExtensionViewStore() {
  const value = useSyncExternalStore(subscribe, snapshot);
  return {
    headerLeft: null,
    headerCenter: null,
    headerRight: null,
    accessModeRows: [],
    accessModeSelection:
      value.permission === null
        ? "unresolved"
        : value.permission === "read"
          ? "confirmed-extension"
          : "confirmed-full",
    modeTransitioning: value.permission === null,
    accessModeChip: { title: value.permission === "read" ? "Plan mode" : "Full access" },
  };
}
