import { type Static, Type } from "typebox";
import { t } from "../../../shared/i18n";

const maxQuestions = 4;
const maxHeader = 16;
const maxLabel = 60;
const minOptions = 2;
const maxOptions = 4;
const reserved = ["Other", "Type something.", "Next"];

const option = Type.Object(
  {
    label: Type.String({
      minLength: 1,
      maxLength: maxLabel,
      description: "Concise choice, 1–5 words",
    }),
    description: Type.String({ description: "What choosing this option means or its trade-offs" }),
  },
  { additionalProperties: false },
);
const question = Type.Object({
  question: Type.String({ minLength: 1, description: "The full question to ask the user" }),
  header: Type.String({ minLength: 1, maxLength: maxHeader, description: "Short tab label" }),
  options: Type.Array(option, { minItems: minOptions, maxItems: maxOptions }),
  multiSelect: Type.Optional(Type.Boolean({ default: false })),
});

export const parameters = Type.Object({
  questions: Type.Array(question, { minItems: 1, maxItems: maxQuestions }),
});
export type Question = Static<typeof question>;

/** Pi 先按 schema 校验；另检查去空白后的歧义和保留项，不改写用于手机核对的原文。 */
export function validateQuestions(questions: Question[]) {
  if (!questions.length) return "no_questions";
  if (questions.length > maxQuestions) return "too_many_questions";
  const prompts = new Set<string>();
  for (const q of questions) {
    if (!q.question.trim() || !q.header.trim() || [...q.header].length > maxHeader)
      return "invalid_question";
    if (prompts.has(q.question.trim())) return "duplicate_question";
    prompts.add(q.question.trim());
    if (q.options.length < minOptions) return "empty_options";
    if (q.options.length > maxOptions) return "invalid_question";
    const labels = new Set<string>();
    for (const { label } of q.options) {
      const key = label.trim();
      if (!key || [...label].length > maxLabel) return "invalid_question";
      if (reserved.includes(key)) return "reserved_label";
      if (labels.has(key)) return "duplicate_option_label";
      labels.add(key);
    }
  }
}

export interface Answer {
  questionIndex: number;
  question: string;
  kind: "option" | "multi" | "custom";
  answer: string | null;
  selected?: string[];
  notes?: string;
}

/** 保留原工具的模型回执与结构化 details；取消和空提交均不得返回草稿。 */
export function response(
  answers: Answer[],
  error?: ReturnType<typeof validateQuestions> | "no_ui",
) {
  const segments = answers.map(({ question, answer, selected, notes }) => {
    const value = selected?.join(", ") ?? answer;
    return `"${question}"="${value}".${notes ? ` user notes: ${notes}.` : ""}`;
  });
  const text = error
    ? `Error: ${t(`nativeQuestions.${error}`)}`
    : segments.length
      ? `User has answered your questions: ${segments.join(" ")} You can now continue with the user's answers in mind.`
      : "User declined to answer questions";
  return {
    content: [{ type: "text" as const, text }],
    details: { answers, cancelled: !answers.length, ...(error ? { error } : {}) },
  };
}
