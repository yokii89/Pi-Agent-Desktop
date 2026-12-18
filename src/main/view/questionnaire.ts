import { createHash } from "node:crypto";
import { parseQuestions, type QuestionAnswer, type RemoteQuestion } from "../../shared/remote";
import type { ViewAction, ViewNode } from "../../shared/view";
import { sanitizeRemoteText } from "../remote/sanitize";

/** Stable across tab switches and local edits. No form values enter the projection. */
function fingerprint(questions: RemoteQuestion[]): string {
  return createHash("sha256").update(JSON.stringify(questions)).digest("hex");
}

/** Only match a widget against the arguments of a currently executing ask_user_question. */
export function questionFingerprint(args: unknown): string | null {
  if (!args || typeof args !== "object" || !("questions" in args)) return null;
  const raw = args.questions;
  if (!Array.isArray(raw) || raw.length > 4) return null;
  try {
    return fingerprint(
      parseQuestions(
        raw.map((q, i) => ({
          question: q.question,
          header: q.header || `问题 ${i + 1}`,
          options: q.options,
          multiSelect: q.multiSelect ?? false,
        })),
      ),
    );
  } catch {
    return null;
  }
}

function readQuestion(
  header: string | undefined,
  children: ViewNode[],
  index: number,
): RemoteQuestion | null {
  const [prompt, ...controls] = children;
  const list = controls.at(-2);
  const custom = controls.at(-1);
  if (
    !header ||
    prompt?.type !== "text" ||
    list?.type !== "list" ||
    list.readonly ||
    list.id !== `q${index}` ||
    custom?.type !== "input" ||
    custom.id !== `q${index}-custom` ||
    controls.length !== (list.multiple ? 3 : 2) ||
    (list.multiple && (controls[0].type !== "text" || controls[0].variant !== "caption")) ||
    list.items.length < 2 ||
    list.items.length > 4 ||
    list.items.some((item, j) => item.value !== `opt:${index}:${j}` || item.preview !== undefined)
  )
    return null;
  return {
    header,
    question: prompt.content,
    multiSelect: list.multiple === true,
    options: list.items.map(({ label, description }) => ({
      label,
      description: description ?? "",
    })),
  };
}

/** Accept only the single card or the question tabs of the supported Yoki widget. */
export function projectQuestionnaire(root: ViewNode, actions: ViewAction[]) {
  const [cancel, primary] = actions;
  if (
    actions.length !== 2 ||
    cancel.id !== "cancel" ||
    cancel.disabled ||
    primary.disabled ||
    actions.some((action) => action.kind !== "submit") ||
    primary.variant !== "primary"
  )
    return null;
  let rows: (RemoteQuestion | null)[];
  if (
    root.type === "column" &&
    root.children.length === 1 &&
    root.children[0].type === "card" &&
    primary.id === "submit"
  ) {
    const card = root.children[0];
    rows = [readQuestion(card.title, card.children, 0)];
  } else if (
    root.type === "tabs" &&
    root.id === "questionnaire-tabs" &&
    root.tabs.length >= 3 &&
    root.tabs.length <= 5 &&
    root.tabs.at(-1)?.id === "review" &&
    /^(submit|goto:(review|[0-3]))$/.test(primary.id)
  ) {
    rows = root.tabs
      .slice(0, -1)
      .map((tab, i) => (tab.id === `q${i}` ? readQuestion(tab.label, tab.children, i) : null));
  } else return null;
  if (rows.some((row) => !row)) return null;
  try {
    const original = parseQuestions(rows);
    const questions = parseQuestions(
      original.map((q) => ({
        header: sanitizeRemoteText(q.header),
        question: sanitizeRemoteText(q.question),
        multiSelect: q.multiSelect,
        options: q.options.map((option) => ({
          label: sanitizeRemoteText(option.label),
          description: sanitizeRemoteText(option.description),
        })),
      })),
    );
    return { fingerprint: fingerprint(original), questions };
  } catch {
    // The desktop remains usable for oversized and ambiguous forms.
    return null;
  }
}

/** Include even blank fields so the extension cannot merge an unsubmitted desktop draft. */
export function questionnaireValues(questions: RemoteQuestion[], answers: QuestionAnswer[]) {
  const values: Record<string, string | string[]> = {};
  answers.forEach(({ selected, text }, i) => {
    const options = selected.map((index) => `opt:${i}:${index}`);
    values[`q${i}`] = questions[i].multiSelect ? options : (options[0] ?? "");
    values[`q${i}-custom`] = text;
  });
  return values;
}
