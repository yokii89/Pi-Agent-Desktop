/**
 * Session-local received-message history for the PiDesk Telegram panel.
 * Zones: telegram, desktop
 * Observes owner messages without changing routing, queueing, or transport state.
 */
import { extractTelegramMessageText, type TelegramMediaMessage } from "./media.js";
import { getTelegramTargetKey, type TelegramTarget } from "./target.js";
import type { TelegramUpdateMessage } from "./updates.js";

export const INBOX_MAX_THREADS = 50;
export const INBOX_MAX_MESSAGES = 100;

type InboxMessage = TelegramUpdateMessage & TelegramMediaMessage & { date?: number };

export interface TelegramInboxMessage {
  id: number;
  text: string;
  at: number;
}

export interface TelegramInboxThread {
  key: string;
  target: TelegramTarget;
  messages: TelegramInboxMessage[];
  droppedMessages: number;
}

export interface TelegramInboxSnapshot {
  /** Contains only profile/bot/owner identity, never a bot token. */
  scopeKey: string;
  threads: TelegramInboxThread[];
  droppedThreads: number;
}

export interface TelegramInboxRuntimeDeps {
  getConfig(): { botId?: number; allowedUserId?: number };
  getActiveProfileName(): string | undefined;
  now?: () => number;
}

/** History is intentionally ephemeral: Bot API cannot fetch past conversations. */
export function createTelegramInboxRuntime(deps: TelegramInboxRuntimeDeps) {
  let scopeKey = "";
  const threads = new Map<string, TelegramInboxThread>();
  let droppedThreads = 0;

  function syncScope(): void {
    const config = deps.getConfig();
    const next = JSON.stringify([
      deps.getActiveProfileName() ?? "default",
      config.botId,
      config.allowedUserId,
    ]);
    if (scopeKey === next) return;
    scopeKey = next;
    threads.clear();
    droppedThreads = 0;
  }

  return {
    observeUpdate(update: { message?: InboxMessage; edited_message?: InboxMessage }): void {
      syncScope();
      const message = update.message ?? update.edited_message;
      const owner = deps.getConfig().allowedUserId;
      if (
        !message ||
        owner === undefined ||
        message.from?.id !== owner ||
        message.from.is_bot ||
        message.chat.type !== "private" ||
        !Number.isSafeInteger(message.chat.id) ||
        !Number.isSafeInteger(message.message_id)
      )
        return;
      const text =
        extractTelegramMessageText(message) ||
        (message.voice
          ? "[语音消息]"
          : message.audio
            ? "[音频消息]"
            : message.photo?.length
              ? "[图片]"
              : message.video
                ? "[视频]"
                : message.document
                  ? `[文件] ${message.document.file_name ?? "附件"}`
                  : message.animation
                    ? "[动画]"
                    : message.sticker
                      ? "[贴纸]"
                      : "");
      // Service/lifecycle events are not user messages.
      if (!text) return;
      const target: TelegramTarget = {
        chatId: message.chat.id!,
        ...(message.message_thread_id !== undefined ? { threadId: message.message_thread_id } : {}),
      };
      const key = getTelegramTargetKey(target);
      let thread = threads.get(key);
      if (!thread) {
        thread = { key, target, messages: [], droppedMessages: 0 };
        threads.set(key, thread);
      }
      const existing = thread.messages.find((item) => item.id === message.message_id);
      if (existing) {
        existing.text = text;
      } else {
        thread.messages.push({
          id: message.message_id,
          text,
          at:
            typeof message.date === "number" && Number.isFinite(message.date) && message.date > 0
              ? message.date * 1000
              : (deps.now ?? Date.now)(),
        });
        thread.messages.sort((a, b) => a.at - b.at || a.id - b.id);
        if (thread.messages.length > INBOX_MAX_MESSAGES) {
          thread.droppedMessages += thread.messages.length - INBOX_MAX_MESSAGES;
          thread.messages.splice(0, thread.messages.length - INBOX_MAX_MESSAGES);
        }
      }
      if (threads.size > INBOX_MAX_THREADS) {
        const oldest = [...threads.values()].sort(
          (a, b) => (a.messages.at(-1)?.at ?? 0) - (b.messages.at(-1)?.at ?? 0),
        )[0];
        if (oldest) threads.delete(oldest.key);
        droppedThreads += 1;
      }
    },
    getSnapshot(): TelegramInboxSnapshot {
      syncScope();
      return {
        scopeKey,
        droppedThreads,
        threads: [...threads.values()].map((thread) => ({
          ...thread,
          target: { ...thread.target },
          messages: thread.messages.map((message) => ({ ...message })),
        })),
      };
    },
  };
}
