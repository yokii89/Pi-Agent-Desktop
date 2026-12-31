/**
 * Resident PiDesk Telegram inbox lifecycle and navigation.
 * Zones: telegram, desktop, orchestration
 * The injected SDK owns IPC and frame coalescing; panel dismissal never stops
 * Telegram. Events and delayed opens are fenced to the session that owns them.
 */
import type { ViewFrameScheduler, ViewLimits } from "../../desktop.js";
import {
  projectTelegramPanel,
  TELEGRAM_DRAFT_PREVIEWS_ID,
  TELEGRAM_PANEL_ACTIONS,
  TELEGRAM_PANEL_ID,
  TELEGRAM_PANEL_TITLE,
  TELEGRAM_THREAD_LIST_ID,
  type TelegramPanelAction,
  type TelegramPanelProjection,
  type TelegramPanelSource,
  type TelegramPanelViewState,
} from "./desktop-view.js";

export const PANEL_POLL_INTERVAL_MS = 1000;

export interface TelegramPanelEvent {
  type: string;
  actionId?: string;
  nodeId?: string;
  value?: unknown;
  width?: number;
  height?: number;
  error?: { message: string; code: string };
}

export interface TelegramPanelSdk {
  connect(): TelegramPanelClient | null | Promise<TelegramPanelClient | null>;
  limits?(client: TelegramPanelClient): ViewLimits | Promise<ViewLimits>;
  openPanel(
    client: TelegramPanelClient,
    options: {
      panelId: string;
      title?: string;
      root: unknown;
      actions: unknown;
      onEvent(event: TelegramPanelEvent): void;
    },
  ): Promise<TelegramPanelSession | null>;
}

export interface TelegramPanelClient {
  dispose?: () => void;
}

export interface TelegramPanelSession {
  update(payload: { root: unknown; actions: unknown }): void;
  close(): void;
  closed: Promise<{ reason?: string } | null>;
  createFrameScheduler(options: {
    intervalMs?: number;
    send(): Promise<void> | void;
  }): ViewFrameScheduler;
}

export interface TelegramPanelRuntimeOptions<TContext = unknown> {
  source: TelegramPanelSource;
  actions: {
    configure(context: TContext): void | Promise<void>;
    setDraftPreviewsEnabled(enabled: boolean): Promise<void>;
  };
  getSessionContext?: () => TContext | undefined;
  sdk?: TelegramPanelSdk | null;
  client?: TelegramPanelClient | null;
  pollIntervalMs?: number;
  frameIntervalMs?: number;
  recordRuntimeEvent?: (
    category: string,
    error: unknown,
    details?: Record<string, unknown>,
  ) => void;
}

export interface TelegramPanelRuntime {
  open(): Promise<boolean>;
  close(): void;
  refresh(): void;
  dispose(): void;
  readonly isOpen: boolean;
}

export function createTelegramPanelRuntime<TContext = unknown>(
  options: TelegramPanelRuntimeOptions<TContext>,
): TelegramPanelRuntime {
  const sdk = options.sdk ?? null;
  const ownsClient = options.client === undefined;
  let client = options.client ?? null;
  let session: TelegramPanelSession | null = null;
  let scheduler: ViewFrameScheduler | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  let generation = 0;
  let opening: { owner: number; promise: Promise<boolean> } | null = null;
  let actionQueue: Promise<void> = Promise.resolve();
  let width: number | undefined;
  let limits: ViewLimits | undefined;
  let scopeKey = "";
  let viewState: TelegramPanelViewState = { threadPage: 0, messagePage: 0 };

  function project(): TelegramPanelProjection {
    const currentScope = options.source.getInbox().scopeKey;
    if (scopeKey !== currentScope) {
      scopeKey = currentScope;
      viewState = { threadPage: 0, messagePage: 0 };
    }
    const projection = projectTelegramPanel(options.source, { viewState, width, limits });
    viewState = projection.viewState;
    return projection;
  }

  function sendFrame(): void {
    if (!session) return;
    const projection = project();
    session.update({ root: projection.root, actions: projection.actions });
  }

  function markDirty(): void {
    if (!disposed) scheduler?.markDirty();
  }

  function stopObserving(): void {
    if (timer) clearInterval(timer);
    timer = null;
    scheduler?.stop();
    scheduler = null;
  }

  async function handleAction(actionId: string, owner: number, value?: unknown): Promise<void> {
    await scheduler?.flush();
    if (disposed || owner !== generation || !session) return;
    const projection = project();
    if (actionId === TELEGRAM_DRAFT_PREVIEWS_ID) {
      if (!projection.viewState.settingsOpen || typeof value !== "boolean") return;
      await options.actions.setDraftPreviewsEnabled(value);
      if (owner === generation) await scheduler?.flushNow();
      return;
    }
    if (!projection.actionIds.includes(actionId as TelegramPanelAction)) return;
    switch (actionId) {
      case TELEGRAM_PANEL_ACTIONS.settings:
        viewState.settingsOpen = true;
        break;
      case TELEGRAM_PANEL_ACTIONS.closeSettings:
        viewState.settingsOpen = false;
        break;
      case TELEGRAM_PANEL_ACTIONS.configure: {
        const context = options.getSessionContext?.();
        if (context === undefined) throw new Error("no live session context");
        await options.actions.configure(context);
        break;
      }
      case TELEGRAM_PANEL_ACTIONS.back:
        viewState.selectedThreadKey = undefined;
        viewState.messagePage = 0;
        break;
      case TELEGRAM_PANEL_ACTIONS.previousThreads:
        viewState.threadPage -= 1;
        break;
      case TELEGRAM_PANEL_ACTIONS.nextThreads:
        viewState.threadPage += 1;
        break;
      case TELEGRAM_PANEL_ACTIONS.earlier:
        viewState.messagePage += 1;
        break;
      case TELEGRAM_PANEL_ACTIONS.later:
        viewState.messagePage -= 1;
        break;
    }
    if (owner === generation) await scheduler?.flushNow();
  }

  function onEvent(event: TelegramPanelEvent, owner: number): void {
    if (disposed || owner !== generation) return;
    if (event.type === "error") {
      options.recordRuntimeEvent?.(
        "desktop-panel",
        new Error(event.error?.message ?? "desktop host error"),
        {
          phase: "host",
          code: event.error?.code,
        },
      );
      return;
    }
    if (event.type === "layout") {
      if (typeof event.width === "number" && Number.isFinite(event.width) && event.width > 0) {
        width = event.width;
        markDirty();
      }
      return;
    }
    if (!session) return;
    if (
      event.type === "change" &&
      event.nodeId === TELEGRAM_THREAD_LIST_ID &&
      typeof event.value === "string" &&
      project().threadKeys.includes(event.value)
    ) {
      viewState.selectedThreadKey = event.value;
      viewState.messagePage = 0;
      void scheduler?.flushNow();
    } else if (event.type === "change" && event.nodeId === TELEGRAM_DRAFT_PREVIEWS_ID) {
      actionQueue = actionQueue
        .then(() => handleAction(TELEGRAM_DRAFT_PREVIEWS_ID, owner, event.value))
        .catch((error) => {
          options.recordRuntimeEvent?.("desktop-panel", error, { phase: "settings" });
          if (owner === generation) markDirty();
        });
    } else if (event.type === "action" && event.actionId) {
      const actionId = event.actionId;
      actionQueue = actionQueue
        .then(() => handleAction(actionId, owner))
        .catch((error) => {
          options.recordRuntimeEvent?.("desktop-panel", error, { phase: "action", actionId });
        });
    }
  }

  async function doOpen(owner: number): Promise<boolean> {
    if (!sdk || disposed) return false;
    if (!client) {
      const connected = await sdk.connect();
      if (disposed || owner !== generation) {
        if (ownsClient) connected?.dispose?.();
        return false;
      }
      client = connected;
    }
    if (!client || disposed || owner !== generation) return false;
    limits = await sdk.limits?.(client);
    if (disposed || owner !== generation) return false;
    const initial = project();
    const opened = await sdk.openPanel(client, {
      panelId: TELEGRAM_PANEL_ID,
      title: TELEGRAM_PANEL_TITLE,
      root: initial.root,
      actions: initial.actions,
      onEvent: (event) => onEvent(event, owner),
    });
    if (!opened) return false;
    if (disposed || owner !== generation) {
      opened.close();
      return false;
    }
    session = opened;
    scheduler = opened.createFrameScheduler({
      intervalMs: options.frameIntervalMs,
      send: sendFrame,
    });
    const interval = options.pollIntervalMs ?? PANEL_POLL_INTERVAL_MS;
    if (interval > 0) {
      timer = setInterval(markDirty, interval);
      timer.unref?.();
    }
    void scheduler.flushNow();
    void opened.closed.then((payload) => {
      if (session !== opened) return;
      generation += 1;
      stopObserving();
      session = null;
      width = undefined;
      if (payload?.reason === "replaced" || payload?.reason === "session") {
        options.recordRuntimeEvent?.(
          "desktop-panel",
          new Error(`panel closed: ${payload.reason}`),
          {
            reason: payload.reason,
          },
        );
      }
    });
    return true;
  }

  function close(): void {
    generation += 1;
    stopObserving();
    const current = session;
    session = null;
    width = undefined;
    current?.close();
  }

  return {
    async open() {
      if (disposed) return false;
      if (session) return true;
      const owner = generation;
      while (opening) {
        if (opening.owner === owner) return opening.promise;
        await opening.promise;
        if (disposed || owner !== generation) return false;
        if (session) return true;
      }
      const pending = { owner, promise: Promise.resolve(false) };
      opening = pending;
      pending.promise = doOpen(owner)
        .catch((error) => {
          options.recordRuntimeEvent?.("desktop-panel", error, { phase: "open" });
          return false;
        })
        .finally(() => {
          if (opening === pending) opening = null;
        });
      return pending.promise;
    },
    close,
    refresh: markDirty,
    dispose() {
      if (disposed) return;
      disposed = true;
      close();
      if (ownsClient) client?.dispose?.();
      client = null;
    },
    get isOpen() {
      return session !== null;
    },
  };
}
