import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { PiAgentEvent } from "../../shared/ipc";
import {
  ControlError,
  fail,
  parseQuestionnaireReply,
  type QuestionnaireReply,
  type RemoteQuestion,
} from "../../shared/remote";
import type { ExtensionViewState, ViewEvent, ViewResult } from "../../shared/view";
import { projectQuestionnaire, questionFingerprint, questionnaireValues } from "./questionnaire";

interface Entry {
  id: string;
  sessionId: string;
  view: ExtensionViewState;
  send: (event: ViewEvent) => boolean;
  fingerprint?: string;
  questions?: RemoteQuestion[];
  submitted?: boolean;
  complete?: (result?: ViewResult) => void;
}

const calls = new Map<string, Map<string, string>>();
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

/** Changes invalidate the authorized catalog, never forward a View or a local draft. */
export function subscribeInteractionViews(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function changed() {
  for (const listener of listeners) listener();
}

/** Session events and View messages use separate transports and either can arrive first. */
export function observeQuestionTool(sessionId: string, event: PiAgentEvent): void {
  if (event.type === "tool_execution_start" && event.toolName === "ask_user_question") {
    const fingerprint = questionFingerprint(event.args);
    if (!fingerprint) return;
    const active = calls.get(sessionId) ?? new Map<string, string>();
    active.set(event.toolCallId, fingerprint);
    calls.set(sessionId, active);
  } else if (event.type === "tool_execution_end") {
    const active = calls.get(sessionId);
    if (!active?.delete(event.toolCallId)) return;
    if (!active.size) calls.delete(sessionId);
  } else if (event.type === "agent_settled") {
    if (!calls.delete(sessionId)) return;
  } else return;
  for (const entry of entries.values()) {
    if (entry.sessionId === sessionId) updateInteractionView(entry.view, entry.send);
  }
}

/** Only the authenticated session owner may register a blocking View. */
export function updateInteractionView(view: ExtensionViewState, send: Entry["send"]): void {
  const previous = entries.get(view.id);
  if (previous?.submitted) return;
  if (
    !view.sessionId ||
    !(view.placement === "modal" || (view.placement === "widget" && view.placementHint?.floating))
  ) {
    removeInteractionView(view.id);
    return;
  }
  const active = calls.get(view.sessionId);
  const projection =
    active && view.placement === "widget" && view.placementHint?.side === "aboveEditor"
      ? projectQuestionnaire(view.root, view.actions)
      : null;
  const verified =
    projection && active && [...active.values()].includes(projection.fingerprint)
      ? projection
      : null;
  // Tab, review and local input updates change neither the question nor the mobile request.
  if (previous && previous.view === view && previous.fingerprint === verified?.fingerprint) return;
  entries.set(view.id, {
    id: `view_${randomUUID()}`,
    sessionId: view.sessionId,
    view,
    send,
    ...verified,
  });
  changed();
}

/** Removal, replacement and transport loss invalidate outstanding mobile request ids. */
export function removeInteractionView(viewId: string, result?: ViewResult): void {
  const entry = entries.get(viewId);
  if (!entry) return;
  entries.delete(viewId);
  entry.complete?.(result);
  changed();
}

/** Clear the runtime binding on abort, exit or disposal. */
export function clearQuestionTools(sessionId: string): void {
  calls.delete(sessionId);
  for (const entry of entries.values()) {
    if (entry.sessionId === sessionId && entry.questions) removeInteractionView(entry.view.id);
  }
}

/** Both the desktop IPC and remote submission go through this synchronous guard. */
export function acceptLocalViewEvent(viewId: string, event: ViewEvent): boolean {
  const entry = entries.get(viewId);
  if (!entry?.questions) return true;
  if (entry.submitted) return false;
  if (event.type === "action" && event.actionId === "submit") {
    entry.submitted = true;
    changed();
  }
  return true;
}

/** A desktop-only reminder never includes the extension title, controls or actions. */
export function pendingInteractionViews(sessionId: string) {
  return [...entries.values()]
    .filter((entry) => entry.sessionId === sessionId && !entry.submitted)
    .map(({ id, questions }) =>
      questions
        ? {
            id,
            kind: "questionnaire" as const,
            questions,
            title: questions[0].header,
            description: "",
          }
        : { id, kind: "desktop" as const, title: "", description: "" },
    );
}

/** The only remotely executable events are a complete validated submission and explicit dismissal. */
export async function answerInteractionView(
  sessionId: string,
  id: string,
  raw: QuestionnaireReply,
): Promise<boolean> {
  const entry = [...entries.values()].find(
    (item) => item.sessionId === sessionId && item.id === id,
  );
  if (!entry?.questions || entry.submitted) return false;
  const reply = parseQuestionnaireReply(raw, entry.questions);
  if ("cancelled" in reply) {
    if (!entry.send({ type: "dismiss" })) fail("RESULT_UNCERTAIN");
    return true;
  }
  const values = questionnaireValues(entry.questions, reply.answers);
  entry.submitted = true;
  changed();
  // SDK submit completes via client.close({action:"submit", values}). A socket write alone
  // cannot tell us whether the extension accepted the answer or was interrupted.
  return new Promise<boolean>((resolve, reject) => {
    const timer = setTimeout(() => entry.complete?.(), 5_000);
    entry.complete = (result) => {
      clearTimeout(timer);
      entry.complete = undefined;
      if (result?.action === "submit" && isDeepStrictEqual(result.values, values)) resolve(true);
      else reject(new ControlError("RESULT_UNCERTAIN"));
    };
    if (!entry.send({ type: "action", actionId: "submit", values })) entry.complete();
  });
}
