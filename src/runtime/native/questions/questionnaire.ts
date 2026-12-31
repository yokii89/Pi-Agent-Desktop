import { t } from "../../../shared/i18n";
import type {
  ViewEvent,
  ViewListOption,
  ViewNode,
  ViewResult,
  ViewSpec,
  ViewTab,
} from "../desktop";
import type { Answer, Question } from "./contract";

interface Field {
  index: number;
  question: Question;
  id: string;
  custom: string;
  items: ViewListOption[];
  selected: ViewListOption[];
  text: string;
}

function answered(field: Field) {
  return field.selected.length > 0 || field.text.trim() !== "";
}

function selection(field: Field) {
  const values = field.selected.map((item) => item.value);
  return field.question.multiSelect ? values : (values[0] ?? "");
}

function readField(field: Field, values: ViewResult["values"]) {
  const text = values[field.custom];
  if (typeof text === "string") field.text = text;
  const raw = values[field.id];
  if (raw === undefined) return;
  const keys = field.question.multiSelect && Array.isArray(raw) ? raw : [raw];
  // value 必须属于这一题，不能只看 opt: 后最后一段下标。
  field.selected = [...new Set(keys)].flatMap((key) => {
    const item = field.items.find((option) => option.value === key);
    return item ? [item] : [];
  });
}

function answer(field: Field): Answer {
  const base = { questionIndex: field.index, question: field.question.question };
  const text = field.text.trim();
  if (!field.selected.length) return { ...base, kind: "custom", answer: text };
  const notes = text ? { notes: text } : {};
  const selected = field.selected.map((item) => item.label);
  return field.question.multiSelect
    ? { ...base, kind: "multi", answer: null, selected, ...notes }
    : { ...base, kind: "option", answer: selected[0], ...notes };
}

// 卡片、页签、控件顺序与 ID 属于 main/view/questionnaire 的手机投影契约。
function controls(field: Field): ViewNode[] {
  const nodes: ViewNode[] = [{ type: "text", variant: "body", content: field.question.question }];
  if (field.question.multiSelect) {
    nodes.push({
      type: "text",
      variant: "caption",
      tone: "muted",
      content: t("nativeQuestions.multi"),
    });
  }
  nodes.push(
    {
      type: "list",
      id: field.id,
      items: field.items,
      multiple: field.question.multiSelect === true,
      value: selection(field),
    },
    {
      type: "input",
      id: field.custom,
      label: t("nativeQuestions.input"),
      placeholder: t("nativeQuestions.placeholder"),
      value: field.text,
    },
  );
  return nodes;
}

function reviewRow(field: Field): ViewNode {
  const { answer: text, selected, notes } = answer(field);
  const summary = selected?.join(t("nativeQuestions.separator")) ?? text;
  return {
    type: "row",
    gap: 8,
    children: [
      {
        type: "text",
        variant: "body",
        tone: summary ? undefined : "warning",
        content: t("nativeQuestions.summary", {
          header: field.question.header,
          answer:
            (summary || t("nativeQuestions.unanswered")) +
            (notes ? t("nativeQuestions.notes", { notes }) : ""),
        }),
      },
      {
        type: "button",
        id: `goto:${field.index}`,
        label: t("nativeQuestions.edit"),
        variant: "ghost",
      },
    ],
  };
}

function tree(fields: Field[], activeTab: string): ViewNode {
  if (fields.length === 1) {
    const [field] = fields;
    return {
      type: "column",
      children: [{ type: "card", title: field.question.header, children: controls(field) }],
    };
  }
  const tabs: ViewTab[] = fields.map((field) => ({
    id: field.id,
    label: field.question.header,
    status: answered(field) ? "answered" : undefined,
    children: controls(field),
  }));
  const count = fields.filter(answered).length;
  tabs.push({
    id: "review",
    label: t("nativeQuestions.review"),
    status: count === fields.length ? "answered" : "attention",
    children: [
      { type: "text", content: t("nativeQuestions.progress", { count, total: fields.length }) },
      ...fields.map(reviewRow),
    ],
  });
  return { type: "tabs", id: "questionnaire-tabs", activeTab, tabs };
}

/** 每次调用独占一份草稿；页签和取消确认属于视图状态，不进入提交值。 */
export function createQuestionnaire(questions: Question[]) {
  const fields: Field[] = questions.map((question, index) => ({
    question,
    index,
    id: `q${index}`,
    custom: `q${index}-custom`,
    items: question.options.map(({ label, description }, i) => ({
      label,
      description,
      value: `opt:${index}:${i}`,
    })),
    selected: [],
    text: "",
  }));
  let active: Field | undefined = fields[0];
  let cancelArmed = false;

  function next() {
    return fields.find((field) => field.index > (active?.index ?? -1) && !answered(field));
  }

  function spec(): ViewSpec {
    const submit = fields.length === 1 || !active;
    const target = submit ? undefined : next();
    return {
      title: t("nativeQuestions.title"),
      placement: "widget",
      placementRequired: true,
      placementHint: { side: "aboveEditor", floating: true },
      root: tree(fields, active?.id ?? "review"),
      actions: [
        {
          id: "cancel",
          label: t(cancelArmed ? "nativeQuestions.cancelAgain" : "common.cancel"),
          kind: "submit",
          variant: cancelArmed ? "danger" : "ghost",
        },
        {
          id: submit ? "submit" : `goto:${target?.index ?? "review"}`,
          label: t(
            submit
              ? "nativeQuestions.submit"
              : target
                ? "nativeQuestions.next"
                : "nativeQuestions.review",
          ),
          kind: "submit",
          variant: "primary",
        },
      ],
    };
  }

  function handle(event: ViewEvent): ViewResult | undefined {
    if (event.type === "dismiss") return { action: "cancel", values: {} };
    if (event.type === "change") {
      const field = fields.find((f) => f.id === event.nodeId || f.custom === event.nodeId);
      if (!field) return;
      const wasAnswered = answered(field);
      readField(field, { [event.nodeId]: event.value });
      cancelArmed = false;
      active = field;
      // 回改答案、有补充草稿或多选时不抢走焦点。
      if (
        fields.length > 1 &&
        !field.question.multiSelect &&
        !wasAnswered &&
        field.selected.length
      ) {
        active = next();
      }
      return;
    }

    // action 快照优先于防抖的 change。手机提交会显式传入所有空值，必须覆盖本地草稿。
    if (event.values) for (const field of fields) readField(field, event.values);
    const action = event.actionId;
    if (action === "cancel") {
      if (cancelArmed || !fields.some(answered)) return { action, values: {} };
      cancelArmed = true;
      return;
    }
    cancelArmed = false;
    if (action === "submit") {
      const values: ViewResult["values"] = {};
      for (const field of fields) {
        values[field.id] = selection(field);
        values[field.custom] = field.text;
      }
      return { action, values };
    }
    if (action === "goto:review" || action === "tab:review") active = undefined;
    else {
      const target = fields.find((f) => action === `goto:${f.index}` || action === `tab:${f.id}`);
      if (target) active = target;
    }
  }

  return { spec, handle, answers: () => fields.filter(answered).map(answer) };
}
