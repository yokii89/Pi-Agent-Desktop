import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { choose, GLYPH_SUCCESS, GLYPH_WARNING } from "../ui";
export type NewApiCommandAction =
  | "panel"
  | "status"
  | "model"
  | "refresh"
  | "test"
  | "clear"
  | "login"
  | "usage";

const COMMAND_ALIASES: Record<string, NewApiCommandAction> = {
  "": "panel",
  menu: "panel",
  open: "panel",
  panel: "panel",
  status: "status",
  info: "status",
  model: "model",
  models: "model",
  switch: "model",
  refresh: "refresh",
  reload: "refresh",
  test: "test",
  ping: "test",
  clear: "clear",
  reset: "clear",
  login: "login",
  import: "login",
};

/** Parse /newapi subcommand args; unknown input maps to "usage". */
export function parseNewApiArgs(args: string): NewApiCommandAction {
  return COMMAND_ALIASES[args.trim().toLowerCase()] ?? "usage";
}

/** Mask an API key for display: keep only the trailing 4 chars. */
export function maskKey(key: string): string {
  return key.length > 4 ? `****${key.slice(-4)}` : "****";
}

/** Human-friendly cache age: "just now", "5m ago", "3h ago", "2d ago". */
export function formatCacheAge(fetchedAt: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - fetchedAt) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export type NewApiStatusInfo = {
  configured: boolean;
  endpoint?: string;
  api: string;
  source: "auth.json" | "env" | "none";
  keyMask?: string;
  modelCount: number;
  cacheAge?: string;
  current?: string;
  thinking?: string;
  lastError?: string;
};

export type StatusRow = { label: string; value: string; tone: "normal" | "warning" | "muted" };

const LABEL_WIDTH = 10;

/** Structured status rows shared by the colored panel and the plain echo. */
export function buildStatusRows(info: NewApiStatusInfo): StatusRow[] {
  const rows: StatusRow[] = [];
  rows.push(
    info.endpoint
      ? { label: "endpoint", value: `${info.endpoint} · ${info.api}`, tone: "normal" }
      : { label: "endpoint", value: "not configured — /newapi login", tone: "warning" },
  );
  rows.push(
    info.keyMask
      ? { label: "auth", value: `${info.keyMask} · ${info.source}`, tone: "normal" }
      : { label: "auth", value: info.source, tone: "warning" },
  );
  rows.push(
    info.modelCount > 0
      ? {
          label: "models",
          value: `${info.modelCount} cached${info.cacheAge ? ` · ${info.cacheAge}` : ""}`,
          tone: "normal",
        }
      : { label: "models", value: "no cache", tone: "warning" },
  );
  const current = [info.current, info.thinking ? `thinking ${info.thinking}` : undefined]
    .filter(Boolean)
    .join(" · ");
  rows.push(
    info.current
      ? { label: "current", value: current, tone: "normal" }
      : { label: "current", value: "—", tone: "muted" },
  );
  if (info.lastError) {
    rows.push({ label: "error", value: `${GLYPH_WARNING} ${info.lastError}`, tone: "warning" });
  }
  return rows;
}

/** Plain-text status lines for ctx.ui.notify (no theme rendering there). */
export function formatStatusPlain(info: NewApiStatusInfo): string[] {
  const lines = [
    `${info.configured ? GLYPH_SUCCESS : GLYPH_WARNING} New API · ${info.endpoint ?? "not configured"} · ${info.api}`,
  ];
  for (const row of buildStatusRows(info)) {
    lines.push(`  ${row.label.padEnd(LABEL_WIDTH - 2)}${row.value}`);
  }
  return lines;
}

export type PanelActionId = "model" | "refresh" | "test" | "clear" | "login" | "close";

export type PanelActionResult = { ok: boolean; message: string };

export const PANEL_ACTION_LABELS: Record<PanelActionId, string> = {
  model: "Switch model",
  refresh: "Refresh models (re-discover)",
  test: "Test connection",
  clear: "Clear model cache",
  login: "Login… (Manual / Import from Codex)",
  close: "Close",
};
export function buildMenuItems(info: NewApiStatusInfo): PanelActionId[] {
  // Unconfigured: login first — it is the only action that unblocks the rest.
  return info.configured
    ? ["model", "refresh", "test", "clear", "login", "close"]
    : ["login", "model", "refresh", "test", "clear", "close"];
}
export type PickerItem = { id: string; name: string };
/** Open the control panel. Resolves with the action that requested a follow-up. */
export async function openNewApiPanel(
  _pi: ExtensionAPI,
  ctx: ExtensionContext,
  actions: {
    getInfo: () => Promise<NewApiStatusInfo>;
    runAction: (id: PanelActionId) => Promise<PanelActionResult>;
  },
): Promise<PanelActionId | undefined> {
  const info = await actions.getInfo();
  const id = await choose(
    ctx,
    formatStatusPlain(info).join("\n"),
    buildMenuItems(info),
    (key) => PANEL_ACTION_LABELS[key],
  );
  if (!id || id === "close" || id === "login" || id === "model") return id;
  const result = await actions.runAction(id);
  ctx.ui.notify(result.message, result.ok ? "info" : "error");
}
export function openNewApiModelPicker(
  _pi: ExtensionAPI,
  ctx: ExtensionContext,
  items: PickerItem[],
) {
  return choose(
    ctx,
    "New API",
    items.map((item) => item.id),
    (id) => id,
  );
}
