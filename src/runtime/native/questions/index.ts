import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { t } from "../../../shared/i18n";
import { connectDesktopView } from "../desktop";
import { type Answer, parameters, type Question, response, validateQuestions } from "./contract";
import { presentViaAskUserHosts } from "./host";
import { createQuestionnaire } from "./questionnaire";
import { registerAskUserQuestionReconciler } from "./reconcile";

async function present(questions: Question[], signal?: AbortSignal) {
  const client = connectDesktopView();
  if (!client) return;
  try {
    const form = createQuestionnaire(questions);
    const result = await client.open(form.spec(), {
      signal,
      onEvent(event, session) {
        if (event.type !== "change" && event.type !== "action" && event.type !== "dismiss") return;
        const outcome = form.handle(event);
        if (outcome) session.close(outcome);
        else session.update(form.spec());
      },
    });
    return result?.action === "submit" && !signal?.aborted ? form.answers() : [];
  } finally {
    client.dispose();
  }
}

async function fallback(ctx: ExtensionContext, questions: Question[], signal?: AbortSignal) {
  const answers: Answer[] = [];
  for (const [questionIndex, q] of questions.entries()) {
    const selected: string[] = [];
    const other = t("nativeQuestions.other"),
      done = t("nativeQuestions.done");
    while (!signal?.aborted) {
      const available = q.options.filter((o) => !selected.includes(o.label));
      const options = available.map(
        (o, i) => String(i + 1) + ". " + o.label + " — " + o.description,
      );
      const choice = await ctx.ui.select(
        q.question,
        [...options, other, ...(selected.length ? [done] : [])],
        { signal },
      );
      if (!choice) return [];
      const base = { questionIndex, question: q.question };
      if (choice === other) {
        const text = (await ctx.ui.input(q.question, undefined, { signal }))?.trim();
        if (!text) return [];
        answers.push(
          selected.length
            ? { ...base, kind: "multi", answer: null, selected, notes: text }
            : { ...base, kind: "custom", answer: text },
        );
        break;
      }
      if (choice !== done) {
        const option = available[options.indexOf(choice)];
        if (!option) return [];
        selected.push(option.label);
        if (q.multiSelect && available.length > 1) continue;
      }
      answers.push(
        q.multiSelect
          ? { ...base, kind: "multi", answer: null, selected }
          : { ...base, kind: "option", answer: selected[0] },
      );
      break;
    }
  }
  return signal?.aborted ? [] : answers;
}

export function register(pi: ExtensionAPI) {
  registerAskUserQuestionReconciler(pi);
  pi.registerTool({
    name: "ask_user_question",
    label: t("nativeQuestions.title"),
    description: t("nativeQuestions.description"),
    parameters,
    async execute(toolCallId, params, signal, _update, ctx) {
      const issue = validateQuestions(params.questions);
      if (issue) return response([], issue);
      if (signal?.aborted) return response([]);
      pi.events.emit("yoki:ask-user:prompt", {
        questions: params.questions.map((q) => ({ ...q, multiSelect: !!q.multiSelect })),
      });
      const external = await presentViaAskUserHosts(params, { toolCallId, signal, ctx });
      if (external) return response(signal?.aborted || external.cancelled ? [] : external.answers);
      if (!ctx.hasUI) return response([], "no_ui");
      const answers = await present(params.questions, signal).catch(() => undefined);
      return response(answers ?? (await fallback(ctx, params.questions, signal)));
    },
  });
}
