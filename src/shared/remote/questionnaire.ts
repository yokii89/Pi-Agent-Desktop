import { byteLength, exact, fail, record } from "./contract";

/** Companion projection of one questionnaire, independent of the desktop View protocol. */
export interface RemoteQuestion {
  header: string;
  question: string;
  multiSelect: boolean;
  options: { label: string; description: string }[];
}
export interface RemoteInteraction {
  id: string;
  sessionId: string;
  kind: "confirm" | "select" | "input" | "editor" | "questionnaire" | "desktop";
  title: string;
  description: string;
  options?: string[];
  initialValue?: string;
  placeholder?: string;
  questions?: RemoteQuestion[];
}
export interface QuestionAnswer {
  selected: number[];
  text: string;
}
export type QuestionnaireReply = { answers: QuestionAnswer[] } | { cancelled: true };
export type RemoteInteractionAnswer = string | boolean | QuestionnaireReply;
export const QUESTIONNAIRE_VERSION = 1;
export const MAX_ANSWER_TEXT = 2_000;
export const MAX_QUESTIONNAIRE_BYTES = 24 * 1024;

function text(value: unknown, max: number, required = true): string {
  if (typeof value !== "string" || value.length > max || (required && !value.trim()))
    return fail("INVALID_FRAME");
  return value;
}

/** Never truncate a question or a choice into a different decision. */
export function parseQuestions(value: unknown): RemoteQuestion[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 4) return fail("INVALID_FRAME");
  const questions = value.map((raw) => {
    const q = exact(raw, ["header", "question", "multiSelect", "options"]);
    if (
      typeof q.multiSelect !== "boolean" ||
      !Array.isArray(q.options) ||
      q.options.length < 2 ||
      q.options.length > 4
    )
      return fail("INVALID_FRAME");
    const options = q.options.map((item) => {
      const option = exact(item, ["label", "description"]);
      return {
        label: text(option.label, 120),
        description: text(option.description, 4_000, false),
      };
    });
    if (new Set(options.map((o) => o.label.trim())).size !== options.length) fail("INVALID_FRAME");
    return {
      header: text(q.header, 64),
      question: text(q.question, 4_000),
      multiSelect: q.multiSelect,
      options,
    };
  });
  if (byteLength(JSON.stringify(questions)) > MAX_QUESTIONNAIRE_BYTES) fail("FRAME_TOO_LARGE");
  return questions;
}

/** Validate the wire shape, then match every selection to the current desktop questions. */
export function parseQuestionnaireReply(
  value: unknown,
  questions?: readonly RemoteQuestion[],
): QuestionnaireReply {
  if (record(value).cancelled === true) {
    exact(value, ["cancelled"]);
    return { cancelled: true };
  }
  const { answers } = exact(value, ["answers"]);
  if (
    !Array.isArray(answers) ||
    answers.length < 1 ||
    answers.length > 4 ||
    (questions && questions.length !== answers.length)
  )
    return fail("INVALID_FRAME");
  const rows = answers.map((raw, i) => {
    const { selected, text: input } = exact(raw, ["selected", "text"]);
    const question = questions?.[i];
    if (
      !Array.isArray(selected) ||
      selected.length > 4 ||
      (question && !question.multiSelect && selected.length > 1) ||
      new Set(selected).size !== selected.length ||
      !selected.every(
        (index) => Number.isInteger(index) && index >= 0 && index < (question?.options.length ?? 4),
      )
    )
      return fail("INVALID_FRAME");
    return { selected: selected as number[], text: text(input, MAX_ANSWER_TEXT, false).trim() };
  });
  if (!rows.some((row) => row.selected.length || row.text)) fail("INVALID_FRAME");
  return { answers: rows };
}
