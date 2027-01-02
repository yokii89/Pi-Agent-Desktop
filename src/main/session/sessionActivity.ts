import type { PromptOrigin } from "../../shared/agent/inputOrigin";

/** Synchronous revocation precedes writing to the Runtime. No prompt bodies enter this channel. */
export type SessionActivity =
  | { sessionId: string; kind: "access"; token?: never }
  | { sessionId: string; token: object; kind: "input"; origin: PromptOrigin }
  | { sessionId: string; token: object; kind: "accepted"; inputId: string; disposition: string }
  | { sessionId: string; token: object; kind: "abort" | "settled" | "reload" | "exit" | "model" };
const listeners = new Set<(event: SessionActivity) => void>();

/** Host-owned proof that one accepted local input is currently executing this exact SDK tool. */
export interface SessionComputerWait {
  inputId: string;
  callId: string;
  accessRevision: number;
  signal: AbortSignal;
  toolName?: string;
}
interface ComputerInput {
  token: object;
  origin: PromptOrigin;
  accepted: boolean;
  accessRevision: number;
  calls: Map<string, { wait: SessionComputerWait; abort: AbortController }>;
}
const computerInputs = new Map<string, ComputerInput>();
let accessRevision = 0;
function clearCalls(input: ComputerInput): void {
  for (const call of input.calls.values()) call.abort.abort();
  input.calls.clear();
}

/** Record only tool identity; arguments, window metadata and question text never enter this registry. */
export function noteSessionComputerTool(
  sessionId: string,
  token: object,
  callId: string,
  toolName?: string,
): void {
  const input = computerInputs.get(sessionId);
  if (!input || input.token !== token) return;
  if (
    [
      "computer_windows",
      "computer_select_window",
      "computer_observe",
      "computer_locate",
      "computer_act",
      "computer_finish",
    ].includes(toolName ?? "") &&
    input.accepted &&
    input.origin.source === "local"
  ) {
    if (input.calls.has(callId)) return;
    const abort = new AbortController();
    input.calls.set(callId, {
      abort,
      wait: {
        inputId: input.origin.id,
        callId,
        accessRevision: input.accessRevision,
        signal: abort.signal,
        toolName,
      },
    });
  } else if (toolName === undefined) {
    input.calls.get(callId)?.abort.abort();
    input.calls.delete(callId);
  }
}
export function getSessionComputerWait(
  sessionId: string,
  token: object,
  inputId: string,
  callId: string,
): SessionComputerWait | null {
  const input = computerInputs.get(sessionId);
  if (
    !input ||
    input.token !== token ||
    !input.accepted ||
    input.origin.source !== "local" ||
    input.origin.id !== inputId
  )
    return null;
  return input.calls.get(callId)?.wait ?? null;
}
/** Runtime-generated follow-ups and cancelled input cannot keep the original physical input's proof. */
export function revokeSessionComputerInput(
  sessionId: string,
  token: object,
  inputId: string,
): void {
  const input = computerInputs.get(sessionId);
  if (input?.token !== token || input.origin.id !== inputId) return;
  computerInputs.delete(sessionId);
  clearCalls(input);
}

export function publishSessionActivity(event: SessionActivity): void {
  const prior = computerInputs.get(event.sessionId);
  if (event.kind === "access") {
    if (prior) {
      prior.accessRevision = ++accessRevision;
      clearCalls(prior);
    }
  } else if (event.kind === "input") {
    if (prior) clearCalls(prior);
    computerInputs.set(event.sessionId, {
      token: event.token,
      origin: { ...event.origin },
      accepted: false,
      accessRevision: ++accessRevision,
      calls: new Map(),
    });
  } else if (prior?.token === event.token) {
    if (
      event.kind === "accepted" &&
      event.inputId === prior.origin.id &&
      event.disposition === "started"
    ) {
      prior.accepted = true;
    } else {
      computerInputs.delete(event.sessionId);
      clearCalls(prior);
    }
  }
  for (const listener of listeners) listener(event);
}
export function subscribeSessionActivity(listener: (event: SessionActivity) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
