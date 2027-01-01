/**
 * 扩展 View 协议 Host（docs/design/08）。
 *
 * 多连接模型（P1 定稿）：
 * - 本进程共享一条 pipe/socket；多扩展可共用一条连接并按视图 id 多路复用。
 * - 扩展 SDK 也可每扩展开一条连接；Host 一视同仁，widget/panel 槽按 connection 隔离。
 * - 认证：首行 `{ token }`；通过后 Host 推送 `hello`（已实现 placements）。
 * - 主进程只做传输与会话表，不执行扩展代码。
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
  isNotificationScenarioId,
  isNotificationSoundId,
  NOTIFICATION_IPC,
  type NotificationPushMessage,
  type NotificationScenarioId,
  type NotificationSoundId,
  SDK_NOTIFICATION_SCENARIOS,
} from "../../shared/notification";
import type {
  ExtensionViewPush,
  HeaderSide,
  ViewAction,
  ViewClosedReason,
  ViewClosePayload,
  ViewEnvelope,
  ViewErrorCode,
  ViewEvent,
  ViewHelloPayload,
  ViewLayoutPayload,
  ViewModeDescriptor,
  ViewNode,
  ViewNotifiedPayload,
  ViewNotifyPayload,
  ViewOpenPayload,
  ViewPatchPayload,
  ViewPlacement,
  ViewPlacementHint,
  ViewUpdatePayload,
} from "../../shared/view";
import {
  IMPLEMENTED_VIEW_PLACEMENTS,
  SLOTTED_VIEW_PLACEMENTS,
  VIEW_HOST_CAPABILITIES,
  VIEW_IPC,
  VIEW_LIMITS,
  VIEW_PROTOCOL_VERSION,
} from "../../shared/view";
import { showSystemToast } from "../notification/toastService";
import { publishSessionActivity } from "../session/sessionActivity";
import { getSettings } from "../settings/settings";
import { getMainWindow } from "../window/createMainWindow";
import {
  acceptLocalViewEvent,
  removeInteractionView,
  updateInteractionView,
} from "./interactionViews";
import {
  applyPatch,
  buildOpenedPayload,
  resolveHeaderSide,
  resolvePanelId,
  resolvePlacement,
  sanitizeActions,
  sanitizePanelBadge,
  sanitizePanelHeader,
  sanitizeTree,
  slotKey,
  truncateString,
} from "./viewHostProtocol";

/** 注入给 pi 扩展的握手环境变量。 */
export interface ViewHostEnv {
  endpoint: string;
  token: string;
  protocol: string;
  /**
   * 稳定 rendezvous 文件路径（docs/design/15 P0-1）。
   * Host 重启后 pipe 名随 Electron pid 变化，pi 子进程 env 里的旧 endpoint 会失效；
   * SDK 重连时优先读该文件拿到当前 endpoint/token。
   */
  rendezvousPath?: string;
}

interface OpenView {
  id: string;
  connectionId: string;
  /** 归属的 pi 会话运行时实例 id（多会话并行时按此回收视图）。 */
  sessionId?: string;
  placement: ViewPlacement;
  title?: string;
  root: ViewNode;
  actions: ViewAction[];
  placementHint?: ViewPlacementHint;
  /** A legacy mode action also requires a fresh explicit extension acknowledgement. */
  modePending?: boolean;
  /** panel/sidebar/settings：Host 分配的稳定槽位 id。 */
  panelId?: string;
  /** Catalog 稳定 key（docs/design/16）；legacy 为 undefined。 */
  contributionKey?: string;
  timeoutHandle?: NodeJS.Timeout;
}

interface ViewConnection {
  id: string;
  socket: net.Socket;
  authenticated: boolean;
  /** auth/open 透传的会话归属；缺省为 undefined（进程外连接）。 */
  sessionId?: string;
  /** 连接角色：Extension Worker 不得绑定 access-mode / session widget（docs/design/16 §9）。 */
  role?: "session" | "worker";
  /** 每连接同时最多一个 widget 槽；新 open 顶替旧的。 */
  widgetViewId: string | null;
  /** access-mode：每连接最多一个模式注册；新 open 顶替旧的（docs/design/14）。 */
  accessModeViewId: string | null;
  /** panel/sidebar/settings：slotId → viewId（同槽位顶替）。 */
  slotViews: Map<string, string>;
  /** header：每侧最多一个（与顶栏左/中/右三端对齐）。 */
  headerLeftViewId: string | null;
  headerCenterViewId: string | null;
  headerRightViewId: string | null;
}

function headerSideViewKey(
  side: HeaderSide,
): "headerLeftViewId" | "headerCenterViewId" | "headerRightViewId" {
  if (side === "center") return "headerCenterViewId";
  if (side === "right") return "headerRightViewId";
  return "headerLeftViewId";
}

let server: net.Server | null = null;
let hostEnv: ViewHostEnv | null = null;
let starting: Promise<ViewHostEnv> | null = null;
let nextConnectionId = 0;

// Four maximum-sized frames allow brief bursts while bounding memory for a stalled client.
const SOCKET_WRITE_HIGH_WATER_BYTES = 4 * VIEW_LIMITS.maxMessageBytes;

/** tmpdir 里 rendezvous 文件的命名前缀/后缀（`pidesk-view-host-<pid>.json`，含旧版固定名）。 */
const RENDEZVOUS_PREFIX = "pidesk-view-host";
const RENDEZVOUS_SUFFIX = ".json";
/** 解析不出 pid 的 rendezvous 只保留这么久：原子写走 rename，正常读不到半截文件。 */
const RENDEZVOUS_UNPARSABLE_MAX_AGE_MS = 60_000;

const connections = new Map<string, ViewConnection>();
const views = new Map<string, OpenView>();
/** sessionId + contributionKey → live viewId（docs/design/16 §7.1）。 */
const contributionIndex = new Map<string, string>();
/** waitForContribution 等待队列。 */
const contributionWaiters = new Map<
  string,
  Array<{
    resolve: (viewId: string) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }>
>();

function contributionIndexKey(sessionId: string | undefined, contributionKey: string): string {
  return `${sessionId ?? ""}::${contributionKey}`;
}

function sanitizeContributionKey(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return undefined;
  return trimmed;
}

function registerContribution(view: OpenView): void {
  if (!view.contributionKey) return;
  const key = contributionIndexKey(view.sessionId, view.contributionKey);
  contributionIndex.set(key, view.id);
  const waiters = contributionWaiters.get(key);
  if (waiters && waiters.length > 0) {
    contributionWaiters.delete(key);
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve(view.id);
    }
  }
}

function clearContribution(view: OpenView): void {
  if (!view.contributionKey) return;
  const key = contributionIndexKey(view.sessionId, view.contributionKey);
  if (contributionIndex.get(key) === view.id) {
    contributionIndex.delete(key);
  }
}

/**
 * 等待 sessionId + contributionKey 的 live View 注册。
 * 覆盖「先注册后等待」与「先等待后注册」两种时序。
 */
export function waitForContribution(opts: {
  sessionId: string;
  contributionKey: string;
  timeoutMs: number;
}): Promise<string> {
  const key = contributionIndexKey(opts.sessionId, opts.contributionKey);
  const existing = contributionIndex.get(key);
  if (existing && views.has(existing)) {
    return Promise.resolve(existing);
  }
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      const list = contributionWaiters.get(key) ?? [];
      contributionWaiters.set(
        key,
        list.filter((w) => w.timer !== timer),
      );
      reject(new Error("contribution-not-registered"));
    }, opts.timeoutMs);
    const list = contributionWaiters.get(key) ?? [];
    list.push({ resolve, reject, timer });
    contributionWaiters.set(key, list);
  });
}

/** 当前 live viewId（若存在）。 */
export function getContributionViewId(sessionId: string, contributionKey: string): string | null {
  const id = contributionIndex.get(contributionIndexKey(sessionId, contributionKey));
  return id && views.has(id) ? id : null;
}

/** 读取 live 视图的 access-mode 状态（激活确认用）。 */
export function getViewModeState(viewId: string): {
  active: boolean;
  detail?: string;
  modeId?: string;
} | null {
  const view = views.get(viewId);
  if (!view) return null;
  const mode = view.placementHint?.mode;
  if (!mode) return { active: false };
  return {
    active: mode.active === true,
    detail: mode.detail,
    modeId: mode.id,
  };
}

/** Private host check of live registrations; labels and package names never grant access. */
export function areSessionAccessModesConfirmed(
  sessionId: string,
  catalogKeys: readonly string[],
): boolean {
  const modes = [...views.values()].filter((view) => {
    const conn = connections.get(view.connectionId);
    return (
      view.placement === "access-mode" &&
      view.sessionId === sessionId &&
      conn?.authenticated &&
      conn.role !== "worker" &&
      conn.sessionId === sessionId
    );
  });
  const active = modes.filter((view) => view.placementHint?.mode?.active === true);
  if (modes.some((view) => view.modePending)) return false;
  if (active.length > 1) return false;
  if (active.length === 1) return true;
  if (modes.some((view) => typeof view.placementHint?.mode?.active !== "boolean")) return false;
  return catalogKeys.every((key) =>
    modes.some(
      (view) =>
        view.contributionKey === key && typeof view.placementHint?.mode?.active === "boolean",
    ),
  );
}

function invalidateModeSharing(view: OpenView): void {
  if (view.placement === "access-mode" && view.sessionId)
    publishSessionActivity({ sessionId: view.sessionId, kind: "access" });
}

function updatePlacementHint(view: OpenView, raw: unknown): void {
  const hint = sanitizePlacementHint(raw);
  const confirmed = view.modePending && typeof hint?.mode?.active === "boolean";
  if (confirmed || JSON.stringify(view.placementHint?.mode) !== JSON.stringify(hint?.mode))
    invalidateModeSharing(view);
  if (confirmed) view.modePending = false;
  view.placementHint = hint;
}

function push(message: ExtensionViewPush): void {
  getMainWindow()?.webContents.send(VIEW_IPC.output, message);
}

function sendEnvelope(conn: ViewConnection, envelope: Omit<ViewEnvelope, "v">): boolean {
  if (conn.socket.destroyed || !conn.socket.writable) return false;
  const frame = `${JSON.stringify({ v: VIEW_PROTOCOL_VERSION, ...envelope })}\n`;
  if (
    conn.socket.writableLength + Buffer.byteLength(frame, "utf8") >
    SOCKET_WRITE_HIGH_WATER_BYTES
  ) {
    conn.socket.destroy();
    return false;
  }
  try {
    conn.socket.write(frame);
    return true;
  } catch {
    conn.socket.destroy();
    return false;
  }
}

function syncInteraction(view: OpenView, conn: ViewConnection): void {
  if (
    !conn.authenticated ||
    conn.role === "worker" ||
    !conn.sessionId ||
    conn.sessionId !== view.sessionId
  )
    return;
  updateInteractionView(view, (event) => {
    if (views.get(view.id) !== view || connections.get(conn.id) !== conn) return false;
    return deliverViewEvent(view, conn, event);
  });
}

function sendError(conn: ViewConnection, id: string, message: string, code: ViewErrorCode): void {
  sendEnvelope(conn, { id, type: "error", payload: { message, code } });
}

function sendNotified(conn: ViewConnection, id: string, payload: ViewNotifiedPayload): void {
  sendEnvelope(conn, { id, type: "notified", payload });
}

/**
 * 扩展 SDK 系统提示音 + 可选桌面 toast（docs/design/18、24）。
 * Host 做 scenario/sound/toast 白名单与设置门禁；声音推送渲染层，toast 主进程直弹。
 */
function handleNotify(conn: ViewConnection, id: string, raw: unknown): void {
  const payload = (raw && typeof raw === "object" ? raw : {}) as ViewNotifyPayload;
  const settings = getSettings().notification;

  let scenario: NotificationScenarioId = "custom";
  if (payload.scenario !== undefined) {
    if (
      !isNotificationScenarioId(payload.scenario) ||
      !(SDK_NOTIFICATION_SCENARIOS as readonly string[]).includes(payload.scenario)
    ) {
      sendNotified(conn, id, { ok: false, reason: "rejected" });
      return;
    }
    scenario = payload.scenario;
  }

  let sound: NotificationSoundId | undefined;
  if (payload.sound !== undefined) {
    if (!isNotificationSoundId(payload.sound)) {
      sendNotified(conn, id, { ok: false, reason: "rejected" });
      return;
    }
    sound = payload.sound;
  }

  let toastTitle: string | undefined;
  let toastBody: string | undefined;
  if (payload.toast !== undefined) {
    const toast = payload.toast;
    if (
      !toast ||
      typeof toast !== "object" ||
      typeof toast.title !== "string" ||
      toast.title.trim().length === 0 ||
      toast.title.length > 500 ||
      (toast.body !== undefined && (typeof toast.body !== "string" || toast.body.length > 2000))
    ) {
      sendNotified(conn, id, { ok: false, reason: "rejected" });
      return;
    }
    toastTitle = toast.title;
    toastBody = toast.body;
  }

  if (!settings.scenarios[scenario]?.enabled) {
    sendNotified(conn, id, { ok: false, reason: "disabled" });
    return;
  }
  const wantSound = settings.enabled;
  const wantToast = toastTitle !== undefined && settings.systemToast;
  if (!wantSound && !(toastTitle !== undefined)) {
    // 场景开着但声音总开关关且本次没请求 toast → 无事可做
    sendNotified(conn, id, { ok: false, reason: "disabled" });
    return;
  }
  if (!wantSound && toastTitle !== undefined && !settings.systemToast) {
    // 请求了 toast 但桌面通知关、声音也关
    sendNotified(conn, id, { ok: false, reason: "disabled" });
    return;
  }

  const mainWindow = getMainWindow();
  if (!mainWindow) {
    // 无窗口可送达时不能伪成功（SDK 准则：运行时确认）
    sendNotified(conn, id, { ok: false, reason: "rejected" });
    return;
  }

  const sessionId =
    typeof payload.sessionId === "string" && payload.sessionId.length > 0
      ? payload.sessionId
      : conn.sessionId;

  if (wantToast && toastTitle !== undefined) {
    // 聚焦 / 门禁失败时静默抑制，不改 ack（见 docs/design/24 §5）
    showSystemToast({ title: toastTitle, body: toastBody, sessionId });
  }

  if (wantSound) {
    const message: NotificationPushMessage = {
      scenario,
      sound,
      sessionId,
      reason: typeof payload.reason === "string" ? payload.reason.slice(0, 200) : undefined,
      source: "sdk",
      gated: true,
    };
    mainWindow.webContents.send(NOTIFICATION_IPC.output, message);
  }

  sendNotified(conn, id, { ok: true });
}

function clearViewTimeout(view: OpenView): void {
  if (view.timeoutHandle) {
    clearTimeout(view.timeoutHandle);
    view.timeoutHandle = undefined;
  }
}

function destroyView(
  view: OpenView,
  reason?: ViewClosedReason | string,
  notifyClient = true,
  result?: ViewClosePayload["result"],
): void {
  if (views.get(view.id) !== view) return;
  clearViewTimeout(view);
  removeInteractionView(view.id, result);
  views.delete(view.id);
  invalidateModeSharing(view);
  clearContribution(view);
  const conn = connections.get(view.connectionId);
  if (conn) {
    if (conn.widgetViewId === view.id) conn.widgetViewId = null;
    if (conn.accessModeViewId === view.id) conn.accessModeViewId = null;
    if (conn.headerLeftViewId === view.id) conn.headerLeftViewId = null;
    if (conn.headerCenterViewId === view.id) conn.headerCenterViewId = null;
    if (conn.headerRightViewId === view.id) conn.headerRightViewId = null;
    if (view.panelId) {
      const key = slotKey(view.placement, view.panelId);
      const mapped = conn.slotViews.get(key);
      if (mapped === view.id) conn.slotViews.delete(key);
    }
    if (notifyClient) {
      sendEnvelope(conn, { id: view.id, type: "closed", payload: { reason } });
    }
  }
  push({ type: "closed", id: view.id, reason, contributionKey: view.contributionKey });
}

function sanitizePlacementHint(raw: unknown): ViewPlacementHint | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as {
    afterEntryId?: unknown;
    side?: unknown;
    floating?: unknown;
    panelId?: unknown;
    panelCloseButton?: unknown;
    headerSide?: unknown;
    panelBadge?: unknown;
    panelHeader?: unknown;
    mode?: unknown;
  };
  const hint: ViewPlacementHint = {};
  if (typeof record.afterEntryId === "string") {
    hint.afterEntryId = truncateString(record.afterEntryId);
  }
  if (record.side === "aboveEditor" || record.side === "belowEditor") hint.side = record.side;
  if (record.floating === true) hint.floating = true;
  if (typeof record.panelId === "string") hint.panelId = truncateString(record.panelId);
  if (typeof record.panelCloseButton === "boolean") hint.panelCloseButton = record.panelCloseButton;
  if (
    record.headerSide === "left" ||
    record.headerSide === "center" ||
    record.headerSide === "right"
  ) {
    hint.headerSide = record.headerSide;
  }
  const panelBadge = sanitizePanelBadge(record.panelBadge);
  if (panelBadge) hint.panelBadge = panelBadge;
  const panelHeader = sanitizePanelHeader(record.panelHeader);
  if (panelHeader) hint.panelHeader = panelHeader;
  if (record.mode && typeof record.mode === "object") {
    const mode = sanitizeModeDescriptor(record.mode);
    if (mode) hint.mode = mode;
  }
  return Object.keys(hint).length > 0 ? hint : undefined;
}

/** access-mode 模式描述符清洗（docs/design/14）：id/title 必填，其余逐项校验。 */
function sanitizeModeDescriptor(raw: unknown): ViewModeDescriptor | undefined {
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" ? truncateString(record.id) : "";
  const title = typeof record.title === "string" ? truncateString(record.title) : "";
  if (!id || !title) return undefined;
  const mode: ViewModeDescriptor = { id, title };
  if (typeof record.description === "string") {
    mode.description = truncateString(record.description);
  }
  if (typeof record.icon === "string") mode.icon = truncateString(record.icon);
  if (
    record.accent === "default" ||
    record.accent === "warning" ||
    record.accent === "success" ||
    record.accent === "danger"
  ) {
    mode.accent = record.accent;
  }
  if (typeof record.active === "boolean") mode.active = record.active;
  if (typeof record.detail === "string") mode.detail = truncateString(record.detail);
  return mode;
}

async function handleOpen(conn: ViewConnection, id: string, payload: unknown): Promise<void> {
  if (!payload || typeof payload !== "object") {
    sendError(conn, id, "open payload 无效", "protocol");
    return;
  }
  const open = payload as ViewOpenPayload & Record<string, unknown>;
  const resolved = resolvePlacement(open.placement, open.placementRequired);
  if (!resolved.ok) {
    sendError(conn, id, resolved.message, "placement");
    sendEnvelope(conn, { id, type: "closed", payload: { reason: "placement" } });
    return;
  }

  // Extension Worker 只允许全局、安全声明能力（settings 等）；
  // access-mode / widget 属于会话真值，拒绝绑定（docs/design/16 §9.1）。
  if (conn.role === "worker") {
    if (resolved.placement !== "settings") {
      sendError(conn, id, "Extension Worker 不允许注册会话级 View", "placement");
      sendEnvelope(conn, { id, type: "closed", payload: { reason: "placement" } });
      return;
    }
  }

  // access-mode：每 connection 最多一个注册；先顶替旧的再计入打开数上限，
  // 否则满额连接重注册会撞 limit 而不是顶替（docs/design/14）。
  if (resolved.placement === "access-mode" && conn.accessModeViewId) {
    const old = views.get(conn.accessModeViewId);
    if (old) destroyView(old, "replaced", true);
  }

  // Per-connection open-view cap (docs/design/08 §8).
  let openOnConnection = 0;
  for (const v of views.values()) {
    if (v.connectionId === conn.id) openOnConnection += 1;
  }
  if (openOnConnection >= VIEW_LIMITS.maxOpenViewsPerConnection) {
    sendError(conn, id, `打开中视图数超过上限 ${VIEW_LIMITS.maxOpenViewsPerConnection}`, "limit");
    sendEnvelope(conn, { id, type: "closed", payload: { reason: "limit" } });
    return;
  }

  if (views.has(id)) {
    const existing = views.get(id);
    // 跨连接 id 冲突：不得静默销毁另一会话的视图（多 pi 并行时客户端 id 可能撞车）
    if (existing && existing.connectionId !== conn.id) {
      sendError(conn, id, "视图 id 与其它会话冲突，请重试", "protocol");
      sendEnvelope(conn, { id, type: "closed", payload: { reason: "protocol" } });
      return;
    }
    if (existing) destroyView(existing, "dispose", false);
  }

  const tree = sanitizeTree(open.root);
  if ("error" in tree) {
    sendError(conn, id, tree.error, "limit");
    sendEnvelope(conn, { id, type: "closed", payload: { reason: "limit" } });
    return;
  }

  const placement = resolved.placement;
  const placementHint = sanitizePlacementHint(open.placementHint);
  const actions = sanitizeActions(open.actions);

  if (placement === "widget" && conn.widgetViewId) {
    const old = views.get(conn.widgetViewId);
    if (old) destroyView(old, "replaced", true);
  }

  // header：每 connection 每侧最多一个；新 open 顶替
  if (placement === "header") {
    const sideKey = headerSideViewKey(resolveHeaderSide(placementHint?.headerSide));
    const prevId = conn[sideKey];
    if (prevId) {
      const old = views.get(prevId);
      if (old) destroyView(old, "replaced", true);
    }
  }

  // panel/sidebar/settings：稳定 slotId 复用同一格；缺省 ext-<viewId>；同格顶替。
  // 槽位按 placement 命名空间隔离：panel「cfg」与 settings「cfg」互不顶替。
  let panelId: string | undefined;
  let slot: string | undefined;
  if (SLOTTED_VIEW_PLACEMENTS.has(placement)) {
    panelId = resolvePanelId(id, placementHint?.panelId);
    slot = slotKey(placement, panelId);
    const oldViewId = conn.slotViews.get(slot);
    if (oldViewId) {
      const old = views.get(oldViewId);
      if (old) destroyView(old, "replaced", true);
    }
  }

  // 归属优先连接 auth 的 sessionId（spawn 时注入，与 start 返回值一致）；
  // open payload 仅在连接未绑定时兜底，避免 payload 与进程 env 不一致导致串会话。
  const openSessionId =
    conn.sessionId ??
    (typeof open.sessionId === "string" && open.sessionId.length > 0 ? open.sessionId : undefined);

  const rawContributionKey = sanitizeContributionKey(open.contributionKey);
  let contributionKey: string | undefined;
  try {
    const { getCatalogSnapshot } = await import("../extension/contributionCatalog.js");
    const { getSessionCwd } = await import("../session/sessionCwdRegistry.js");
    const { resolveContributionBinding } = await import("./contributionBinding.js");
    const { listRuntimeSnapshots } = await import("../session/runtimeCoordinator.js");
    const stale = listRuntimeSnapshots().some(
      (runtime) => runtime.sessionId === openSessionId && runtime.staleExtension,
    );
    if (stale && rawContributionKey) throw new Error("扩展配置待重载，当前进程无法绑定新目录");
    if (open.contributionKey !== undefined && !rawContributionKey)
      throw new Error("无效的 contributionKey");
    contributionKey = resolveContributionBinding({
      entries: stale ? [] : getCatalogSnapshot(getSessionCwd(openSessionId)).entries,
      contributionKey: rawContributionKey,
      placement,
      hint: placementHint,
      worker: conn.role === "worker",
    });
    // await 期间连接可能已经断开，禁止复活已关闭连接上的 View。
    if (!connections.has(conn.id)) return;
  } catch (error) {
    sendError(conn, id, error instanceof Error ? error.message : "扩展能力绑定失败", "protocol");
    sendEnvelope(conn, { id, type: "closed", payload: { reason: "protocol" } });
    return;
  }

  const view: OpenView = {
    id,
    connectionId: conn.id,
    sessionId: openSessionId,
    placement,
    title: typeof open.title === "string" ? truncateString(open.title) : undefined,
    root: tree.root,
    actions,
    placementHint,
    panelId,
    contributionKey,
  };

  const timeoutMs = typeof open.timeoutMs === "number" ? open.timeoutMs : undefined;
  if (timeoutMs && timeoutMs > 0) {
    view.timeoutHandle = setTimeout(
      () => {
        destroyView(view, "timeout", true);
      },
      Math.min(timeoutMs, 24 * 60 * 60 * 1000),
    );
  }

  views.set(id, view);
  invalidateModeSharing(view);
  if (placement === "widget") conn.widgetViewId = id;
  if (placement === "access-mode") conn.accessModeViewId = id;
  if (placement === "header") {
    conn[headerSideViewKey(resolveHeaderSide(placementHint?.headerSide))] = id;
  }
  if (slot) conn.slotViews.set(slot, id);
  registerContribution(view);
  syncInteraction(view, conn);

  push({
    type: "open",
    id,
    sessionId: view.sessionId,
    title: view.title,
    root: view.root,
    actions: view.actions,
    placement,
    placementHint: view.placementHint,
    panelId,
    timeoutMs,
    contributionKey: view.contributionKey,
  });

  // Open ack：Client 可读最终 placement（降级后的真实槽位）。
  // 老 SDK 忽略此消息；协议向后兼容。header 槽附带最终 side。
  sendEnvelope(conn, {
    id,
    type: "opened",
    payload: buildOpenedPayload(
      placement,
      panelId,
      placement === "header" ? resolveHeaderSide(placementHint?.headerSide) : undefined,
    ),
  });
}

function handleUpdate(conn: ViewConnection, id: string, payload: unknown): void {
  const view = views.get(id);
  if (!view || view.connectionId !== conn.id) {
    sendError(conn, id, "视图不存在或已关闭", "protocol");
    return;
  }
  if (!payload || typeof payload !== "object") {
    sendError(conn, id, "update payload 无效", "protocol");
    return;
  }
  const update = payload as ViewUpdatePayload;
  const message: Extract<ExtensionViewPush, { type: "update" }> = { type: "update", id };

  if (update.root !== undefined) {
    const tree = sanitizeTree(update.root);
    if ("error" in tree) {
      sendError(conn, id, tree.error, "limit");
      return;
    }
    view.root = tree.root;
    message.root = tree.root;
  }
  if (typeof update.title === "string") {
    view.title = truncateString(update.title);
    message.title = view.title;
  }
  if (update.actions !== undefined) {
    view.actions = sanitizeActions(update.actions);
    message.actions = view.actions;
  }
  if (update.placementHint !== undefined) {
    updatePlacementHint(view, update.placementHint);
    message.placementHint = view.placementHint;
  }
  if (view.contributionKey) {
    message.contributionKey = view.contributionKey;
  }

  syncInteraction(view, conn);
  push(message);
}

/**
 * patch（docs/design/19 §10.3）：在当前树上按 path 替换子树，整树 sanitize
 * 通过后向渲染层推**合并结果**的全量 update。失败整次拒绝、树不变。
 */
function handlePatch(conn: ViewConnection, id: string, payload: unknown): void {
  const view = views.get(id);
  if (!view || view.connectionId !== conn.id) {
    sendError(conn, id, "视图不存在或已关闭", "protocol");
    return;
  }
  if (!payload || typeof payload !== "object") {
    sendError(conn, id, "patch payload 无效", "protocol");
    return;
  }
  const patch = payload as ViewPatchPayload;
  if (!Array.isArray(patch.ops) || patch.ops.length === 0) {
    sendError(conn, id, "patch.ops 必须是非空数组", "protocol");
    return;
  }
  if (patch.ops.length > VIEW_LIMITS.maxPatchOps) {
    sendError(conn, id, `patch.ops 超过上限 ${VIEW_LIMITS.maxPatchOps}`, "limit");
    return;
  }

  const applied = applyPatch(view.root, patch.ops);
  if ("error" in applied) {
    sendError(conn, id, applied.error, "protocol");
    return;
  }
  const tree = sanitizeTree(applied.root);
  if ("error" in tree) {
    sendError(conn, id, tree.error, "limit");
    return;
  }

  view.root = tree.root;
  const message: Extract<ExtensionViewPush, { type: "update" }> = {
    type: "update",
    id,
    root: tree.root,
  };
  if (typeof patch.title === "string") {
    view.title = truncateString(patch.title);
    message.title = view.title;
  }
  if (patch.actions !== undefined) {
    view.actions = sanitizeActions(patch.actions);
    message.actions = view.actions;
  }
  if (patch.placementHint !== undefined) {
    updatePlacementHint(view, patch.placementHint);
    message.placementHint = view.placementHint;
  }
  if (view.contributionKey) {
    message.contributionKey = view.contributionKey;
  }
  syncInteraction(view, conn);
  push(message);
}

function handleClose(conn: ViewConnection, id: string, payload?: ViewClosePayload): void {
  const view = views.get(id);
  if (!view || view.connectionId !== conn.id) return;
  destroyView(view, undefined, false, payload?.result);
}

function handleEnvelope(conn: ViewConnection, line: string): void {
  if (!line) return;
  if (Buffer.byteLength(line, "utf8") > VIEW_LIMITS.maxMessageBytes) {
    sendError(conn, "", "消息超过大小上限", "limit");
    conn.socket.destroy();
    return;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    sendError(conn, "", "JSON 解析失败", "protocol");
    return;
  }
  if (!parsed || typeof parsed !== "object") {
    sendError(conn, "", "消息必须是 JSON 对象", "protocol");
    return;
  }

  if (!conn.authenticated) {
    const token = (parsed as { token?: unknown }).token;
    if (typeof token !== "string" || token !== hostEnv?.token) {
      conn.socket.destroy();
      return;
    }
    conn.authenticated = true;
    // 多会话：子进程 env PIDESK_VIEW_SESSION 经 SDK 在 auth 行透传；缺失时不绑定（兼容旧 SDK）
    const authSessionId = (parsed as { sessionId?: unknown }).sessionId;
    if (typeof authSessionId === "string" && authSessionId.length > 0) {
      conn.sessionId = authSessionId;
    }
    const authRole = (parsed as { role?: unknown }).role;
    if (authRole === "worker") conn.role = "worker";
    else if (authRole === "session") conn.role = "session";
    // capability 广告：便于扩展决定是否 placementRequired / contribution binding
    const hello: ViewHelloPayload = {
      protocol: VIEW_PROTOCOL_VERSION,
      placements: [...IMPLEMENTED_VIEW_PLACEMENTS],
      capabilities: [...VIEW_HOST_CAPABILITIES],
      // 真实运行时预算随 hello 下发，扩展不再抄一份 README 里的数字（docs/design/20 O3）
      limits: VIEW_LIMITS,
    };
    sendEnvelope(conn, { id: "", type: "hello", payload: hello });
    return;
  }

  const envelope = parsed as Partial<ViewEnvelope>;
  if (envelope.v !== VIEW_PROTOCOL_VERSION) {
    sendError(
      conn,
      typeof envelope.id === "string" ? envelope.id : "",
      "协议版本不匹配",
      "protocol",
    );
    return;
  }
  const id = typeof envelope.id === "string" ? envelope.id : "";
  const type = envelope.type;
  if (!id || !type) {
    sendError(conn, id, "envelope 缺少 id/type", "protocol");
    return;
  }

  switch (type) {
    case "open":
      void handleOpen(conn, id, envelope.payload).catch(() => {
        sendError(conn, id, "open 处理失败", "internal");
      });
      return;
    case "update":
      handleUpdate(conn, id, envelope.payload);
      return;
    case "patch":
      handlePatch(conn, id, envelope.payload);
      return;
    case "close":
      handleClose(conn, id, envelope.payload as ViewClosePayload | undefined);
      return;
    case "notify":
      handleNotify(conn, id, envelope.payload);
      return;
    default:
      // event/hello/opened/notified/layout 为 Host→Client；其余未知类型不断开整条 pipe
      if (
        type !== "event" &&
        type !== "hello" &&
        type !== "opened" &&
        type !== "notified" &&
        type !== "layout"
      ) {
        sendError(conn, id, `未知消息类型 ${String(type)}`, "protocol");
      }
  }
}

function onConnection(socket: net.Socket): void {
  const conn: ViewConnection = {
    id: `vc-${++nextConnectionId}`,
    socket,
    authenticated: false,
    widgetViewId: null,
    accessModeViewId: null,
    slotViews: new Map(),
    headerLeftViewId: null,
    headerCenterViewId: null,
    headerRightViewId: null,
  };
  connections.set(conn.id, conn);

  const decoder = new StringDecoder("utf8");
  let lineBuffer = "";
  socket.on("data", (chunk: Buffer) => {
    if (socket.destroyed) return;
    lineBuffer += decoder.write(chunk);
    let newlineAt = lineBuffer.indexOf("\n");
    while (newlineAt !== -1) {
      const line = lineBuffer.slice(0, newlineAt).replace(/\r$/, "");
      lineBuffer = lineBuffer.slice(newlineAt + 1);
      handleEnvelope(conn, line);
      if (socket.destroyed) return;
      newlineAt = lineBuffer.indexOf("\n");
    }
    // A trailing CR may be the first half of a split CRLF delimiter.
    const pendingBytes =
      Buffer.byteLength(lineBuffer, "utf8") - (lineBuffer.endsWith("\r") ? 1 : 0);
    if (pendingBytes > VIEW_LIMITS.maxMessageBytes) {
      socket.destroy();
    }
  });

  const cleanup = (): void => {
    if (!connections.has(conn.id)) return;
    connections.delete(conn.id);
    for (const view of [...views.values()]) {
      if (view.connectionId === conn.id) destroyView(view, "session", false);
    }
  };
  socket.on("error", cleanup);
  socket.on("close", cleanup);
}

function listenAsync(srv: net.Server, pathOrPort: string | number, host?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error): void => {
      srv.removeListener("listening", onListening);
      reject(err);
    };
    const onListening = (): void => {
      srv.removeListener("error", onError);
      resolve();
    };
    srv.once("error", onError);
    srv.once("listening", onListening);
    if (typeof pathOrPort === "number") srv.listen(pathOrPort, host ?? "127.0.0.1");
    else srv.listen(pathOrPort);
  });
}

/**
 * 稳定 rendezvous 路径：**绑本实例 pid**。
 *
 * 旧实现用 tmpdir 固定名（`pidesk-view-host.json`），前提是「单机单 PiDesk 实例」。该
 * 前提已被真实场景打破：dev 实例与安装包实例同时开着时，后启动者覆盖同名文件，先启
 * 动者的所有会话在下次 connect 时被劫持到别人的 pipe 上（Windows 上 `connect EPERM`），
 * 扩展侧只能静默回落——`ask_user_question` 的桌面问卷就是这么消失的。
 *
 * 路径经 spawn env（`PIDESK_VIEW_RENDEZVOUS`）注入，所以旧 SDK 也各读各家的文件；
 * Host 重启（pid 变化）留下的陈旧文件由 {@link pruneStaleRendezvous} 按 pid 存活回收。
 */
export function getViewHostRendezvousPath(): string {
  return path.join(os.tmpdir(), `${RENDEZVOUS_PREFIX}-${process.pid}${RENDEZVOUS_SUFFIX}`);
}

/** pid 可 signal（0 号信号）即视为存活；EPERM 是「存在但没权限」，同样算存活。 */
function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * 回收陈旧 rendezvous（含旧版固定名文件）：只删「文件里写的 pid 已经不在」的那些。
 *
 * 按 mtime 判活会误删长期运行实例的文件，按 pid 判活不会。解析不出 pid 的文件
 * （半截/手写/未来格式）只在超过 {@link RENDEZVOUS_UNPARSABLE_MAX_AGE_MS} 后才删，
 * 避免和正在写入的实例抢。返回删除条数，失败一律静默（tmp 目录不是功能前提）。
 */
export function pruneStaleRendezvous(dir = os.tmpdir(), now = Date.now()): number {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    if (!name.startsWith(RENDEZVOUS_PREFIX) || !name.endsWith(RENDEZVOUS_SUFFIX)) continue;
    const file = path.join(dir, name);
    let pid: unknown;
    try {
      pid = (JSON.parse(fs.readFileSync(file, "utf8")) as { pid?: unknown }).pid;
    } catch {
      pid = undefined;
    }
    if (typeof pid === "number") {
      if (isPidAlive(pid)) continue;
    } else {
      try {
        if (now - fs.statSync(file).mtimeMs < RENDEZVOUS_UNPARSABLE_MAX_AGE_MS) continue;
      } catch {
        continue;
      }
    }
    try {
      fs.unlinkSync(file);
      removed += 1;
    } catch {
      // 别的实例刚抢了写锁或文件已消失
    }
  }
  return removed;
}

function writeViewHostRendezvous(env: {
  endpoint: string;
  token: string;
  protocol: string;
}): string {
  const file = getViewHostRendezvousPath();
  const payload = JSON.stringify({
    endpoint: env.endpoint,
    token: env.token,
    protocol: env.protocol,
    pid: process.pid,
    updatedAt: Date.now(),
  });
  // 原子写：避免 SDK 在 Host 重启窗口读到半截 JSON
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, payload, "utf8");
  fs.renameSync(tmp, file);
  pruneStaleRendezvous(path.dirname(file));
  return file;
}

function clearViewHostRendezvous(): void {
  try {
    fs.unlinkSync(getViewHostRendezvousPath());
  } catch {
    // 已删除或从未写入
  }
}

function sealHostEnv(endpoint: string, token: string, protocol: string): ViewHostEnv {
  const rendezvousPath = writeViewHostRendezvous({ endpoint, token, protocol });
  return { endpoint, token, protocol, rendezvousPath };
}

async function startServer(): Promise<ViewHostEnv> {
  const token = randomBytes(24).toString("hex");
  const protocol = VIEW_PROTOCOL_VERSION;

  if (process.platform === "win32") {
    const pipePath = `\\\\.\\pipe\\pidesk-view-${process.pid}`;
    const pipeServer = net.createServer(onConnection);
    try {
      await listenAsync(pipeServer, pipePath);
      server = pipeServer;
      hostEnv = sealHostEnv(pipePath, token, protocol);
      pipeServer.on("error", () => {
        if (server === pipeServer) {
          server = null;
          hostEnv = null;
        }
      });
      return hostEnv;
    } catch {
      // named pipe 不可用时回退 TCP
    }
  } else {
    const sockPath = `${os.tmpdir()}/pidesk-view-${process.pid}.sock`;
    try {
      const sockServer = net.createServer(onConnection);
      await listenAsync(sockServer, sockPath);
      server = sockServer;
      hostEnv = sealHostEnv(sockPath, token, protocol);
      return hostEnv;
    } catch {
      // 回退 TCP
    }
  }

  const tcpServer = net.createServer(onConnection);
  await listenAsync(tcpServer, 0, "127.0.0.1");
  const address = tcpServer.address();
  const port = typeof address === "object" && address ? address.port : 0;
  server = tcpServer;
  hostEnv = sealHostEnv(`http://127.0.0.1:${port}`, token, protocol);
  tcpServer.on("error", () => {
    if (server === tcpServer) {
      server = null;
      hostEnv = null;
    }
  });
  return hostEnv;
}

/** 确保旁路 Host 已监听；返回注入 pi 的环境变量。幂等。 */
export function ensureViewHost(): Promise<ViewHostEnv> {
  if (hostEnv) return Promise.resolve(hostEnv);
  if (starting) return starting;
  starting = startServer()
    .then((env) => {
      starting = null;
      return env;
    })
    .catch((err: unknown) => {
      starting = null;
      throw err instanceof Error ? err : new Error("View Host 启动失败");
    });
  return starting;
}

/**
 * 渲染层回传面板内容盒尺寸（docs/06 R5）→ `layout` envelope。
 * 只对打开中的视图发：去抖窗口里的最后一帧可能晚于关闭到达，静默丢弃。
 * 数值在 IPC 与这里各校验一次——渲染层报告不是可信输入。
 */
export function reportViewLayout(viewId: string, width: unknown, height?: unknown): void {
  const view = views.get(viewId);
  if (!view) return;
  const conn = connections.get(view.connectionId);
  if (!conn?.authenticated) return;
  const bodyWidth = typeof width === "number" ? Math.round(width) : Number.NaN;
  if (!Number.isFinite(bodyWidth) || bodyWidth <= 0 || bodyWidth > 10000) return;
  const payload: ViewLayoutPayload = { viewId, bodyWidth };
  if (typeof height === "number" && Number.isFinite(height)) {
    const bodyHeight = Math.round(height);
    if (bodyHeight > 0 && bodyHeight <= 10000) payload.bodyHeight = bodyHeight;
  }
  sendEnvelope(conn, { id: viewId, type: "layout", payload });
}

/** Resolve diagnostics against the live authenticated owner, never renderer-supplied PIDs or paths. */
export function getBashJobContext(
  viewId: string,
  jobId: string,
): {
  sessionId: string;
  job: import("../../shared/view").ViewBashJob;
} {
  const view = views.get(viewId);
  const connection = view ? connections.get(view.connectionId) : undefined;
  if (
    !view?.sessionId ||
    !connection?.authenticated ||
    connection.role === "worker" ||
    connection.sessionId !== view.sessionId ||
    view.root.type !== "bash-workspace"
  ) {
    throw new Error("Bash workspace is no longer available");
  }
  const job = view.root.jobs.find((item) => item.id === jobId);
  if (!job) throw new Error("Job is not present in this workspace");
  return { sessionId: view.sessionId, job };
}

/** 渲染层用户事件 → 对应连接上的 Client；dismiss 会同步销毁视图。 */
export function sendViewEvent(viewId: string, event: ViewEvent): void {
  const view = views.get(viewId);
  if (!view) return;
  const conn = connections.get(view.connectionId);
  if (!conn?.authenticated || !acceptLocalViewEvent(viewId, event)) return;
  deliverViewEvent(view, conn, event);
}

function deliverViewEvent(view: OpenView, conn: ViewConnection, event: ViewEvent): boolean {
  if (event.type === "action" && view.placement === "access-mode") {
    view.modePending = true;
    invalidateModeSharing(view);
  }
  const sent = sendEnvelope(conn, { id: view.id, type: "event", payload: event });
  if (event.type === "dismiss") destroyView(view, "user", true);
  return sent;
}

/**
 * 会话结束：按 sessionId 回收该会话打开中的会话型视图；
 * `"all"` 用于退出清理。settings 偏设置态，跨会话保留（docs/design/08 §5.3.4）。
 * dispose A 不会关闭 B 的 stream/widget/panel。
 */
export function closeSessionViews(
  sessionId: string | "all",
  reason: ViewClosedReason = "session",
  includeSettings = false,
): void {
  for (const view of [...views.values()]) {
    if (view.placement === "settings" && !includeSettings) continue;
    if (sessionId === "all" || view.sessionId === sessionId) {
      destroyView(view, reason, true);
    }
  }
}

/** View 弹窗与 SDK 对话框分属两个通道，自动回收必须同时保护。 */
export function hasSessionModal(sessionId: string): boolean {
  for (const view of views.values()) {
    if (
      view.sessionId === sessionId &&
      (view.placement === "modal" || (view.placement === "widget" && view.placementHint?.floating))
    )
      return true;
  }
  return false;
}

/**
 * 仅保留 liveIds 中的会话视图（settings / 无 sessionId 的全局视图不动）。
 * 用于清理「主进程已不认识、但 Host 上仍挂着」的孤儿扩展视图，
 * 避免表单 sessionId 与当前 active 永远对不上。
 */
export function retainSessionViews(
  liveIds: ReadonlySet<string>,
  reason: ViewClosedReason = "session",
): void {
  for (const view of [...views.values()]) {
    if (view.placement === "settings") continue;
    if (!view.sessionId) continue;
    if (!liveIds.has(view.sessionId)) {
      destroyView(view, reason, true);
    }
  }
}

/** 应用退出：发 closed 并断开全部连接。 */
export function disposeViewHost(): void {
  for (const view of [...views.values()]) {
    destroyView(view, "dispose", true);
  }
  for (const conn of [...connections.values()]) {
    try {
      conn.socket.destroy();
    } catch {
      // 已断开
    }
  }
  connections.clear();
  const srv = server;
  server = null;
  hostEnv = null;
  starting = null;
  srv?.close();
  clearViewHostRendezvous();
}
