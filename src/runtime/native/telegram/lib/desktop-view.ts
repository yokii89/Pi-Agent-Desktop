/**
 * Native PiDesk Telegram sidebar projection.
 * Zones: telegram, desktop
 * Implements docs/design/10-telegram-pidesk侧栏精简设计稿.html using host-owned
 * lists, buttons and message cards so typography and themes match the sidebar.
 * SDK imports remain type-only; credentials never enter a view tree.
 */
import { NATIVE_PANEL_IDS } from "../../../../shared/nativeFeatures";
import type { ViewAction, ViewLimits, ViewNode } from "../../desktop.js";
import type { TelegramInboxMessage, TelegramInboxSnapshot } from "./desktop-inbox.js";
import type { TelegramBridgeStatusLineState } from "./status.js";
import { getTelegramTargetKey } from "./target.js";
import type { TelegramTopicTargetRecord } from "./threads.js";

export const TELEGRAM_PANEL_ID = NATIVE_PANEL_IDS.telegram;
export const TELEGRAM_PANEL_TITLE = "Telegram";
export const TELEGRAM_THREAD_LIST_ID = "tg:threads";
export const PANEL_THREAD_PAGE_SIZE = 20;
export const PANEL_MESSAGE_PAGE_SIZE = 10;
export const TELEGRAM_DRAFT_PREVIEWS_ID = "tg:draft-previews";
export const TELEGRAM_PANEL_ACTIONS = {
  settings: "tg:settings",
  closeSettings: "tg:settings:back",
  configure: "tg:configure",
  back: "tg:back",
  previousThreads: "tg:threads:previous",
  nextThreads: "tg:threads:next",
  earlier: "tg:messages:earlier",
  later: "tg:messages:later",
} as const;
export type TelegramPanelAction =
  (typeof TELEGRAM_PANEL_ACTIONS)[keyof typeof TELEGRAM_PANEL_ACTIONS];

export interface TelegramPanelSource {
  getStatusState(): TelegramBridgeStatusLineState;
  listThreads(): TelegramTopicTargetRecord[];
  getInbox(): TelegramInboxSnapshot;
  areDraftPreviewsEnabled(): boolean;
}

export interface TelegramPanelViewState {
  settingsOpen?: boolean;
  selectedThreadKey?: string;
  threadPage: number;
  messagePage: number;
}

export interface TelegramPanelProjectionOptions {
  nowMs?: number;
  width?: number;
  viewState?: TelegramPanelViewState;
  limits?: ViewLimits;
}

export interface TelegramPanelProjection {
  root: ViewNode;
  /** No footer toolbar: navigation and settings live beside their content. */
  actions: ViewAction[];
  /** Only advertised, enabled inline buttons may produce effects. */
  actionIds: TelegramPanelAction[];
  threadKeys: string[];
  /** Canonical pages after retention/removal; the runtime stores this state. */
  viewState: TelegramPanelViewState;
}

export interface TelegramPanelThread {
  key: string;
  name: string;
  messages: TelegramInboxMessage[];
  droppedMessages: number;
}

export function listTelegramPanelThreads(source: TelegramPanelSource): TelegramPanelThread[] {
  const inbox = source.getInbox();
  const threads = new Map<string, TelegramPanelThread>();
  for (const thread of inbox.threads) {
    threads.set(thread.key, {
      key: thread.key,
      name: thread.target.threadId === undefined ? "私聊" : `线程 ${thread.target.threadId}`,
      messages: thread.messages,
      droppedMessages: thread.droppedMessages,
    });
  }
  for (const record of source.listThreads()) {
    const key = getTelegramTargetKey(record.target);
    const existing = threads.get(key);
    threads.set(key, {
      key,
      name:
        record.threadName?.trim() ||
        record.slot ||
        existing?.name ||
        (record.target.threadId === undefined ? "私聊" : `线程 ${record.target.threadId}`),
      messages: existing?.messages ?? [],
      droppedMessages: existing?.droppedMessages ?? 0,
    });
  }
  return [...threads.values()].sort(
    (a, b) =>
      (b.messages.at(-1)?.at ?? 0) - (a.messages.at(-1)?.at ?? 0) || a.name.localeCompare(b.name),
  );
}

function text(content: string, variant: "body" | "caption" | "heading" = "body"): ViewNode {
  return {
    type: "text",
    content,
    variant,
    ...(variant === "caption" ? { tone: "muted" as const } : {}),
  };
}

function day(at: number): string {
  return new Date(at).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

function time(at: number): string {
  return new Date(at).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function preview(value: string, width?: number): string {
  const limit = Math.min(160, Math.max(80, Math.round((80 * (width ?? 300)) / 300)));
  const flat = value.replace(/\s+/g, " ");
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}

function pageIndex(value: number, length: number, pageSize: number): number {
  return Math.min(
    Math.max(0, Number.isFinite(value) ? Math.floor(value) : 0),
    Math.max(0, Math.ceil(length / pageSize) - 1),
  );
}

function utf8Chunks(content: string, maxBytes = Infinity): string[] {
  const bytes = Buffer.from(content);
  const result: string[] = [];
  for (let start = 0; start < bytes.length; ) {
    let end = Math.min(bytes.length, start + maxBytes);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    if (end <= start) throw new Error("View text budget cannot fit a Unicode character");
    result.push(bytes.subarray(start, end).toString("utf8"));
    start = end;
  }
  return result;
}

function boundedText(content: string, maxBytes = Infinity): string {
  if (Buffer.byteLength(content) <= maxBytes) return content;
  return `${utf8Chunks(content, maxBytes - Buffer.byteLength("…"))[0]}…`;
}

function paginate<T>(
  items: T[],
  maxItems: number,
  maxBytes: number,
  size: (item: T) => number,
): T[][] {
  const pages: T[][] = [];
  let page: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const itemBytes = size(item);
    if (page.length && (page.length >= maxItems || bytes + itemBytes > maxBytes)) {
      pages.push(page);
      page = [];
      bytes = 0;
    }
    page.push(item);
    bytes += itemBytes;
  }
  if (page.length) pages.push(page);
  return pages;
}

function messagePages(
  messages: TelegramInboxMessage[],
  limits?: ViewLimits,
): TelegramInboxMessage[][] {
  // A long single message must also span frames. Leave room for JSON escaping
  // (up to six bytes per ASCII control character) and the surrounding UI.
  const maxPartBytes = Math.min(
    limits?.maxStringBytes ?? Infinity,
    Math.floor((limits?.maxMessageBytes ?? Infinity) / 16),
  );
  const fragments = messages.flatMap((message) =>
    utf8Chunks(message.text, maxPartBytes).map((part) => ({ ...message, text: part })),
  );
  return paginate(
    fragments.reverse(),
    PANEL_MESSAGE_PAGE_SIZE,
    (limits?.maxMessageBytes ?? Infinity) / 2,
    (message) => Buffer.byteLength(JSON.stringify(message.text)) + 1024,
  ).map((page) => page.reverse());
}

/** Plain text preserves user-authored Markdown/code literally and cannot inject a view node. */
export function projectTelegramPanel(
  source: TelegramPanelSource,
  options: TelegramPanelProjectionOptions = {},
): TelegramPanelProjection {
  const requestedState = options.viewState ?? { threadPage: 0, messagePage: 0 };
  const threads = listTelegramPanelThreads(source);
  const maxStringBytes = options.limits?.maxStringBytes;
  const threadRows = threads.map((thread) => {
    const last = thread.messages.at(-1);
    return {
      value: thread.key,
      label: boundedText(
        last
          ? `${thread.name} · ${day(last.at) === day(options.nowMs ?? Date.now()) ? time(last.at) : day(last.at)}`
          : thread.name,
        maxStringBytes,
      ),
      description: boundedText(
        last ? preview(last.text, options.width) : "暂无收到的用户消息",
        maxStringBytes,
      ),
    };
  });
  const threadPages = paginate(
    threadRows,
    Math.max(1, Math.min(PANEL_THREAD_PAGE_SIZE, options.limits?.maxOptionItems ?? Infinity)),
    (options.limits?.maxMessageBytes ?? Infinity) / 2,
    (item) => Buffer.byteLength(JSON.stringify(item)) + 128,
  );
  const selected = threads.find((thread) => thread.key === requestedState.selectedThreadKey);
  const pages = messagePages(selected?.messages ?? [], options.limits);
  const state: TelegramPanelViewState = {
    settingsOpen: requestedState.settingsOpen,
    selectedThreadKey: selected?.key,
    threadPage: pageIndex(requestedState.threadPage, threadPages.length, 1),
    messagePage: pageIndex(requestedState.messagePage, pages.length, 1),
  };
  const actionIds: TelegramPanelAction[] = [];
  const button = (
    id: TelegramPanelAction,
    label: string,
    icon?: "settings" | "arrow-left",
    variant: "ghost" | "primary" = "ghost",
  ): ViewNode => {
    actionIds.push(id);
    // Keep labels for tooltips, accessibility and older hosts without icon support.
    return { type: "button", id, label, variant, ...(icon ? { icon, iconOnly: true } : {}) };
  };
  const children: ViewNode[] = [
    {
      type: "row",
      gap: 8,
      children: [
        text(TELEGRAM_PANEL_TITLE, "heading"),
        button(TELEGRAM_PANEL_ACTIONS.settings, "设置", "settings"),
      ],
    },
  ];
  const threadKeys: string[] = [];

  if (state.settingsOpen) {
    actionIds.length = 0;
    children.splice(
      0,
      children.length,
      {
        type: "row",
        gap: 8,
        children: [
          button(TELEGRAM_PANEL_ACTIONS.closeSettings, "返回", "arrow-left"),
          text("Telegram 设置", "heading"),
        ],
      },
      {
        type: "card",
        title: "回复显示",
        children: [
          {
            type: "checkbox",
            id: TELEGRAM_DRAFT_PREVIEWS_ID,
            label: "流式预览 · Rich Draft",
            checked: source.areDraftPreviewsEnabled(),
          },
          text("在 Telegram 中边生成边预览回答。关闭后，仅发送完整回答。", "caption"),
          text("所有 Bot 共用此设置，修改后自动保存。", "caption"),
        ],
      },
      {
        type: "card",
        title: "Bot 连接",
        children: [
          text(
            source.getStatusState().hasBotToken
              ? "已配置 Bot，可更新连接凭证。"
              : "配置 Bot 后，即可从 Telegram 继续对话。",
            "caption",
          ),
          {
            type: "row",
            gap: 8,
            children: [button(TELEGRAM_PANEL_ACTIONS.configure, "配置 Bot", undefined, "primary")],
          },
        ],
      },
    );
  } else if (!selected) {
    children.push(text("对话线程", "caption"));
    if (threads.length === 0) {
      const status = source.getStatusState();
      children.push(text(status.hasBotToken ? "暂无收到的消息" : "尚未配置 Telegram", "heading"));
      children.push(
        text(
          status.hasBotToken
            ? status.pollingActive
              ? "发送消息给 Bot 后，对话会显示在这里。"
              : "运行 /telegram-connect 连接后，收到的消息会显示在这里。"
            : "打开设置，配置 Bot Token 后开始接收消息。",
          "caption",
        ),
      );
    } else {
      const page = state.threadPage;
      const shown = threadPages[page];
      threadKeys.push(...shown.map((thread) => thread.value));
      children.push({ type: "list", id: TELEGRAM_THREAD_LIST_ID, items: shown });
      if (threadPages.length > 1) {
        const navigation: ViewNode[] = [];
        if (page > 0) navigation.push(button(TELEGRAM_PANEL_ACTIONS.previousThreads, "上一页"));
        navigation.push(text(`${page + 1} / ${threadPages.length}`, "caption"));
        if (page < threadPages.length - 1)
          navigation.push(button(TELEGRAM_PANEL_ACTIONS.nextThreads, "下一页"));
        children.push({ type: "row", gap: 8, children: navigation });
      }
    }
    const dropped = source.getInbox().droppedThreads;
    if (dropped > 0)
      children.push(text(`另有 ${dropped} 个较早对话已移出本次接收记录。`, "caption"));
  } else {
    children.push({
      type: "row",
      gap: 8,
      children: [
        button(TELEGRAM_PANEL_ACTIONS.back, "返回线程", "arrow-left"),
        text(boundedText(selected.name, maxStringBytes), "heading"),
      ],
    });
    if (selected.messages.length === 0) {
      children.push(
        text("暂无收到的用户消息", "heading"),
        text("连接后收到的消息会显示在这里。", "caption"),
      );
    } else {
      const page = state.messagePage;
      if (page < pages.length - 1)
        children.push(button(TELEGRAM_PANEL_ACTIONS.earlier, "更早的消息"));
      else if (selected.droppedMessages > 0)
        children.push(
          text(
            `仅保留最近 ${selected.messages.length} 条，另有 ${selected.droppedMessages} 条较早消息已移出记录。`,
            "caption",
          ),
        );
      let previousDay = "";
      let previousMessageId: number | undefined;
      let card: Extract<ViewNode, { type: "card" }> | undefined;
      for (const message of pages[page]) {
        const date = day(message.at);
        if (date !== previousDay) {
          children.push(text(date === day(options.nowMs ?? Date.now()) ? "今天" : date, "caption"));
          previousDay = date;
        }
        if (!card || previousMessageId !== message.id) {
          card = { type: "card", children: [text(time(message.at), "caption")] };
          children.push(card);
          previousMessageId = message.id;
        }
        card.children.splice(card.children.length - 1, 0, text(message.text));
      }
      if (page > 0) children.push(button(TELEGRAM_PANEL_ACTIONS.later, "较新的消息"));
    }
  }
  return {
    root: { type: "column", gap: 10, children },
    actions: [],
    actionIds,
    threadKeys,
    viewState: state,
  };
}
