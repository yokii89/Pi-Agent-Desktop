/**
 * Lazy production SDK adapter for the native Telegram sidebar.
 * Zones: telegram, desktop
 * This is the package's only SDK runtime consumer. An unavailable desktop host
 * leaves terminal commands and the Telegram transport untouched.
 */
import type { DesktopViewClient, LiveViewSession, openPanel } from "../../desktop.js";
import type { TelegramPanelSdk } from "./desktop-panel.js";

async function loadViewSdk() {
  try {
    return await import("../../desktop.js");
  } catch {
    return null;
  }
}

export function createTelegramPanelSdk(): TelegramPanelSdk {
  return {
    async connect() {
      const sdk = await loadViewSdk();
      return sdk?.connectDesktopView() ?? null;
    },
    async limits(client) {
      const desktop = client as DesktopViewClient;
      await desktop.ensureConnected();
      return desktop.limits;
    },
    async openPanel(client, options) {
      const sdk = await loadViewSdk();
      if (!sdk) return null;
      const session: LiveViewSession | null = await sdk.openPanel(client as DesktopViewClient, {
        panelId: options.panelId,
        title: options.title,
        contributionKey: sdk.resolveContributionKey?.(options.panelId),
        root: options.root as Parameters<typeof openPanel>[1]["root"],
        actions: options.actions as Parameters<typeof openPanel>[1]["actions"],
        onEvent(event) {
          options.onEvent({
            type: event.type,
            ...(event.type === "change" ? { nodeId: event.nodeId, value: event.value } : {}),
            ...(event.type === "action" ? { actionId: event.actionId } : {}),
            ...(event.type === "layout" ? { width: event.width, height: event.height } : {}),
            ...(event.type === "error" ? { error: event.error } : {}),
          });
        },
      });
      if (!session) return null;
      // Additive host metadata travels through older SDKs; tab closing still hides the panel.
      const placementHint = { panelId: options.panelId, panelCloseButton: false };
      session.update({ placementHint });
      return {
        update: (payload) => session.update(payload as Parameters<typeof session.update>[0]),
        close: () => session.close(),
        closed: session.closed as Promise<{ reason?: string } | null>,
        createFrameScheduler: (schedulerOptions) => sdk.createViewFrameScheduler(schedulerOptions),
      };
    },
  };
}
