import {
  createTelegramPollingOffsetPersister,
  type TelegramConfigStore,
} from "../../runtime/native/telegram/lib/config";
import { createTelegramPollLoopRunner } from "../../runtime/native/telegram/lib/polling";
import {
  createDefaultTelegramBridgeApiRuntime,
  type TelegramBridgeApiRuntime,
  type TelegramUpdate,
} from "../../runtime/native/telegram/lib/telegram-api";
import type { TelegramSnapshot } from "../../shared/nativeServices";

/** Only a paired sender may cause a cold start. Initial pairing remains a live, explicit setup flow. */
export function authorizedUpdate(update: TelegramUpdate, user: number) {
  const sender =
    update.message?.from ??
    update.edited_message?.from ??
    update.callback_query?.from ??
    update.message_reaction?.user ??
    update.guest_message?.from;
  return !!sender && !sender.is_bot && sender.id === user;
}
export type TelegramDelivery = (
  update: TelegramUpdate,
  batch: TelegramUpdate[] | undefined,
  signal: AbortSignal,
) => Promise<void>;
export class TelegramTransport {
  private controller = new AbortController();
  private task?: Promise<void>;
  state: TelegramSnapshot["state"] = "off";
  constructor(
    private readonly store: TelegramConfigStore,
    private readonly deliver: TelegramDelivery,
    private readonly api: Pick<
      TelegramBridgeApiRuntime,
      "getUpdates" | "deleteWebhook"
    > = createDefaultTelegramBridgeApiRuntime({
      getBotToken: store.getBotToken,
      recordRuntimeEvent: () => {},
    }),
  ) {}
  start() {
    if (this.task || this.controller.signal.aborted) return;
    const signal = this.controller.signal;
    this.state = "starting";
    let batch: TelegramUpdate[] | undefined;
    const persist = createTelegramPollingOffsetPersister(this.store);
    const run = createTelegramPollLoopRunner<TelegramUpdate>({
      getConfig: this.store.get,
      deleteWebhook: this.api.deleteWebhook,
      getUpdates: async (body, abort) => {
        const updates = await this.api.getUpdates(body, abort);
        abort.throwIfAborted();
        this.state = "online";
        return updates;
      },
      prepareUpdateBatch: (updates) => {
        batch = [...updates];
      },
      handleUpdate: async (update) => {
        signal.throwIfAborted();
        const user = this.store.getAllowedUserId();
        if (user !== undefined && !authorizedUpdate(update, user)) return;
        const allowed = batch?.filter((item) => user === undefined || authorizedUpdate(item, user));
        await this.deliver(update, allowed, signal);
        batch = undefined;
      },
      persistConfig: async (config) => {
        signal.throwIfAborted();
        await persist(config);
      },
      // A sleeping or busy desktop session must not cause an accepted update to be silently skipped.
      maxUpdateFailures: Number.MAX_SAFE_INTEGER,
      updateStatus: (_ctx, message) => {
        if (message && !signal.aborted) this.state = "retrying";
      },
      recordRuntimeEvent: () => {
        if (!signal.aborted) this.state = "retrying";
      },
    });
    this.task = run(undefined, signal).catch(() => {
      if (!signal.aborted) this.state = "retrying";
    });
  }
  stop() {
    this.controller.abort();
    this.state = "off";
  }
}
