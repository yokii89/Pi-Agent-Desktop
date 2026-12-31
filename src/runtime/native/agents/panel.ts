import { t } from "../../../shared/i18n";
import { NATIVE_PANEL_IDS } from "../../../shared/nativeFeatures";
import {
  acquireProcessViewClient,
  type LiveViewSession,
  openPanelResult,
  releaseProcessViewClient,
  resolveContributionKey,
  superviseSlot,
  supportsAgentWorkspace,
  type ViewAgentWorkspaceNode,
} from "../desktop";
import type { AgentRegistry } from "./registry";

export function createAgentPanel(registry: AgentRegistry) {
  const client = acquireProcessViewClient();
  if (!client) return;
  let selected: string | undefined;
  let disposed = false;
  function frame(): ViewAgentWorkspaceNode {
    const runs = [...registry.runs.values()];
    const run = (selected ? registry.runs.get(selected) : undefined) ?? runs.at(-1);
    return {
      type: "agent-workspace",
      id: "agents",
      agents: runs.map((item) => ({
        id: item.id,
        label: item.task.name || item.task.subagent_type || "Agent",
        description: item.task.description,
        state: item.state,
        kind: "agent",
      })),
      value: run?.id,
      streamAgentId: run?.id,
      events: run?.events.slice(-12) ?? [],
      emptyText: t("nativeAgents.empty"),
    };
  }
  const slot = superviseSlot<LiveViewSession>({
    client,
    leaseKey: "pidesk:agents",
    getSession: (handle) => handle,
    async register(desktop) {
      if (!(await desktop.ensureConnected())) return { ok: false, reason: "no-host" };
      if (disposed || !supportsAgentWorkspace(desktop)) return { ok: false, reason: "invalid" };
      const opened = await openPanelResult(desktop, {
        panelId: NATIVE_PANEL_IDS.agents,
        title: t("native.agents"),
        contributionKey: resolveContributionKey(NATIVE_PANEL_IDS.agents),
        root: frame(),
        onEvent(event, session) {
          if (
            event.type === "change" &&
            event.nodeId === "agents" &&
            typeof event.value === "string" &&
            registry.runs.has(event.value)
          ) {
            selected = event.value;
            session.update({ root: frame() });
          }
        },
      });
      if (!opened.ok) return { ok: false, reason: "invalid" };
      return { ok: true, handle: opened.session };
    },
    onRegistered: (session) => {
      session.update({ root: frame() });
    },
  });
  void slot.ensure().catch(() => undefined);
  return {
    refresh() {
      slot.handle?.update({ root: frame() });
    },
    dispose() {
      disposed = true;
      slot.stop();
      releaseProcessViewClient();
    },
  };
}
