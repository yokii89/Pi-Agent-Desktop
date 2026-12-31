// Desktop sessions cannot start a separate Pi CLI.
import { UI_COMMANDS, UI_TOAST } from "./ui-copy.js";

export const TELEGRAM_SPAWN_CALLBACK_CONFIRM = "spawn:confirm";
export const TELEGRAM_SPAWN_CALLBACK_CANCEL = "spawn:cancel";
export const TELEGRAM_SPAWN_MIN_INTERVAL_MS = 30_000;

export interface TelegramSpawnReplyMarkup {
  inline_keyboard: { text: string; callback_data: string }[][];
}

export interface TelegramSpawnGateInput {
  isThreadedModeAvailable: boolean;
  nowMs: number;
  lastSpawnAtMs?: number;
  minIntervalMs?: number;
}

export type TelegramSpawnGateResult = { ok: true } | { ok: false; message: string };

export interface TelegramSpawnRunResult {
  ok: boolean;
  message: string;
  code?: number | null;
}

export interface TelegramSpawnRateLimitState {
  lastSpawnAtMs?: number;
}

export function evaluateTelegramSpawnGate(_input: TelegramSpawnGateInput): TelegramSpawnGateResult {
  return { ok: false, message: "/spawn is unavailable in PiDesk" };
}
export async function runTelegramSpawnScript(_input: {
  cwd: string;
}): Promise<TelegramSpawnRunResult> {
  return { ok: false, message: "/spawn is unavailable in PiDesk" };
}
export function buildTelegramSpawnConfirmationReplyMarkup(): TelegramSpawnReplyMarkup {
  return {
    inline_keyboard: [
      [
        {
          text: UI_COMMANDS.spawnYes,
          callback_data: TELEGRAM_SPAWN_CALLBACK_CONFIRM,
        },
        {
          text: UI_COMMANDS.spawnNo,
          callback_data: TELEGRAM_SPAWN_CALLBACK_CANCEL,
        },
      ],
    ],
  };
}

export function getTelegramSpawnConfirmationHtml(): string {
  return UI_COMMANDS.spawnQuestion;
}

export function createTelegramSpawnRateLimitState(): TelegramSpawnRateLimitState {
  return {};
}

export function markTelegramSpawnAttempt(state: TelegramSpawnRateLimitState, nowMs: number): void {
  state.lastSpawnAtMs = nowMs;
}

export interface TelegramSpawnConfirmationDeps {
  sendInteractiveMessage: (
    chatId: number,
    text: string,
    parseMode: "html" | "plain",
    replyMarkup: TelegramSpawnReplyMarkup,
    options?: { target?: { chatId: number; threadId?: number } },
  ) => Promise<unknown>;
}

export async function openTelegramSpawnConfirmation(
  target: { chatId: number; threadId?: number; replyToMessageId?: number },
  deps: TelegramSpawnConfirmationDeps,
): Promise<void> {
  await deps.sendInteractiveMessage(
    target.chatId,
    getTelegramSpawnConfirmationHtml(),
    "html",
    buildTelegramSpawnConfirmationReplyMarkup(),
    target.threadId !== undefined
      ? { target: { chatId: target.chatId, threadId: target.threadId } }
      : undefined,
  );
}

export interface TelegramSpawnConfirmationCallbackQuery {
  id: string;
  data?: string;
  message?: {
    chat?: { id?: number };
    message_id?: number;
    message_thread_id?: number;
  };
}

export interface TelegramSpawnConfirmationCallbackDeps {
  answerCallbackQuery: (id: string, text?: string) => Promise<unknown>;
  editInteractiveMessage: (
    chatId: number,
    messageId: number,
    text: string,
    parseMode: "html" | "plain",
    replyMarkup: TelegramSpawnReplyMarkup,
  ) => Promise<unknown>;
  runSpawn: () => Promise<TelegramSpawnRunResult>;
  recordRuntimeEvent?: (
    category: string,
    error: unknown,
    details?: Record<string, unknown>,
  ) => void;
}

export async function handleTelegramSpawnConfirmationCallback(
  query: TelegramSpawnConfirmationCallbackQuery,
  deps: TelegramSpawnConfirmationCallbackDeps,
): Promise<boolean> {
  if (
    query.data !== TELEGRAM_SPAWN_CALLBACK_CONFIRM &&
    query.data !== TELEGRAM_SPAWN_CALLBACK_CANCEL
  ) {
    return false;
  }
  const callbackMessage = query.message;
  const chatId = callbackMessage?.chat?.id;
  const messageId = callbackMessage?.message_id;
  if (typeof chatId !== "number" || typeof messageId !== "number") {
    await deps.answerCallbackQuery(query.id, UI_TOAST.interactiveExpired);
    return true;
  }
  if (query.data === TELEGRAM_SPAWN_CALLBACK_CANCEL) {
    await deps.editInteractiveMessage(chatId, messageId, UI_COMMANDS.spawnCancelled, "plain", {
      inline_keyboard: [],
    });
    await deps.answerCallbackQuery(query.id);
    return true;
  }
  await deps.editInteractiveMessage(chatId, messageId, UI_COMMANDS.spawnRunning, "plain", {
    inline_keyboard: [],
  });
  await deps.answerCallbackQuery(query.id);
  try {
    const result = await deps.runSpawn();
    await deps.editInteractiveMessage(chatId, messageId, result.message, "plain", {
      inline_keyboard: [],
    });
    if (!result.ok) {
      deps.recordRuntimeEvent?.("spawn", result.message, {
        phase: "spawn-failed",
      });
    } else {
      deps.recordRuntimeEvent?.("spawn", result.message, {
        phase: "spawn-started",
      });
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    deps.recordRuntimeEvent?.("spawn", error, { phase: "spawn-error" });
    await deps.editInteractiveMessage(chatId, messageId, UI_COMMANDS.spawnFailed(detail), "plain", {
      inline_keyboard: [],
    });
  }
  return true;
}

export interface TelegramSpawnCommandDeps {
  isThreadedModeAvailable: () => boolean;
  getCwd: () => string;
  getNowMs?: () => number;
  rateLimitState: TelegramSpawnRateLimitState;
  sendTextReply: (text: string) => Promise<void>;
  sendInteractiveMessage?: TelegramSpawnConfirmationDeps["sendInteractiveMessage"];
  target: { chatId: number; threadId?: number };
  recordRuntimeEvent?: (
    category: string,
    error: unknown,
    details?: Record<string, unknown>,
  ) => void;
  runSpawn?: () => Promise<TelegramSpawnRunResult>;
}

export async function handleTelegramSpawnCommand(deps: TelegramSpawnCommandDeps): Promise<void> {
  const nowMs = deps.getNowMs?.() ?? Date.now();
  const gate = evaluateTelegramSpawnGate({
    isThreadedModeAvailable: deps.isThreadedModeAvailable(),
    nowMs,
    lastSpawnAtMs: deps.rateLimitState.lastSpawnAtMs,
  });
  if (!gate.ok) {
    await deps.sendTextReply(gate.message);
    return;
  }
  if (deps.sendInteractiveMessage) {
    await openTelegramSpawnConfirmation(deps.target, {
      sendInteractiveMessage: deps.sendInteractiveMessage,
    });
    return;
  }
  // Fallback without interactive buttons: run immediately after gate.
  markTelegramSpawnAttempt(deps.rateLimitState, nowMs);
  const run =
    deps.runSpawn ??
    (() =>
      runTelegramSpawnScript({
        cwd: deps.getCwd(),
      }));
  const result = await run();
  await deps.sendTextReply(result.message);
  deps.recordRuntimeEvent?.("spawn", result.message, {
    phase: result.ok ? "spawn-started" : "spawn-failed",
  });
}

export async function confirmAndRunTelegramSpawn(deps: {
  isThreadedModeAvailable: () => boolean;
  getCwd: () => string;
  getNowMs?: () => number;
  rateLimitState: TelegramSpawnRateLimitState;
  runSpawn?: () => Promise<TelegramSpawnRunResult>;
  recordRuntimeEvent?: (
    category: string,
    error: unknown,
    details?: Record<string, unknown>,
  ) => void;
}): Promise<TelegramSpawnRunResult> {
  const nowMs = deps.getNowMs?.() ?? Date.now();
  const gate = evaluateTelegramSpawnGate({
    isThreadedModeAvailable: deps.isThreadedModeAvailable(),
    nowMs,
    lastSpawnAtMs: deps.rateLimitState.lastSpawnAtMs,
  });
  if (!gate.ok) {
    return { ok: false, message: gate.message };
  }
  markTelegramSpawnAttempt(deps.rateLimitState, nowMs);
  const run =
    deps.runSpawn ??
    (() =>
      runTelegramSpawnScript({
        cwd: deps.getCwd(),
      }));
  const result = await run();
  deps.recordRuntimeEvent?.("spawn", result.message, {
    phase: result.ok ? "spawn-started" : "spawn-failed",
  });
  return result;
}
