import { defineMessages } from "../types";

export const nativeQuestionsMessages = defineMessages({
  "nativeQuestions.title": { "zh-CN": "回答问题", "en-US": "Answer questions" },
  "nativeQuestions.description": {
    "zh-CN":
      "需求不明确且必须由用户决定时，一次提问 1–4 题。每题给出 2–4 个选项及说明，可设置 multiSelect。用户可以直接输入答案，或给所选项补充说明。不要添加保留选项 Other、Type something. 或 Next。",
    "en-US":
      "When a decision is needed to clarify requirements, ask 1–4 questions together. Provide 2–4 options with descriptions per question. Set multiSelect to allow several choices. Users can type an answer or supplement a selection. Do not add the reserved options Other, Type something. or Next.",
  },
  "nativeQuestions.multi": { "zh-CN": "可多选", "en-US": "Select all that apply" },
  "nativeQuestions.input": { "zh-CN": "自由输入（可选）", "en-US": "Your text (optional)" },
  "nativeQuestions.placeholder": {
    "zh-CN": "没有合适选项时直接输入答案；已选选项时作为补充说明",
    "en-US": "Type an answer, or add a note to your selection",
  },
  "nativeQuestions.next": { "zh-CN": "下一题", "en-US": "Next question" },
  "nativeQuestions.review": { "zh-CN": "复核", "en-US": "Review" },
  "nativeQuestions.progress": {
    "zh-CN": "已答 {count} / {total}",
    "en-US": "Answered {count} of {total}",
  },
  "nativeQuestions.unanswered": { "zh-CN": "未作答", "en-US": "Unanswered" },
  "nativeQuestions.summary": { "zh-CN": "{header}：{answer}", "en-US": "{header}: {answer}" },
  "nativeQuestions.separator": { "zh-CN": "、", "en-US": ", " },
  "nativeQuestions.notes": { "zh-CN": "（补充：{notes}）", "en-US": " (Note: {notes})" },
  "nativeQuestions.edit": { "zh-CN": "修改", "en-US": "Edit" },
  "nativeQuestions.submit": { "zh-CN": "提交", "en-US": "Submit" },
  "nativeQuestions.cancelAgain": { "zh-CN": "再按一次确认取消", "en-US": "Press again to cancel" },
  "nativeQuestions.no_ui": {
    "zh-CN": "问卷界面不可用，未收到用户答复。请直接在对话中提问，不要视作用户拒绝。",
    "en-US":
      "The questionnaire is unavailable. No reply was received. Ask in plain chat instead; do not treat this as a decline.",
  },
  "nativeQuestions.no_questions": {
    "zh-CN": "请至少提供一个问题。",
    "en-US": "At least one question is required.",
  },
  "nativeQuestions.too_many_questions": {
    "zh-CN": "一次最多提问 4 题。",
    "en-US": "Ask at most 4 questions at a time.",
  },
  "nativeQuestions.duplicate_question": {
    "zh-CN": "问题内容不能重复。",
    "en-US": "Questions must be distinct.",
  },
  "nativeQuestions.empty_options": {
    "zh-CN": "每题至少需要 2 个选项。",
    "en-US": "Each question needs at least 2 options.",
  },
  "nativeQuestions.reserved_label": {
    "zh-CN": "选项不能使用保留名称 Other、Type something. 或 Next。",
    "en-US": "The option labels Other, Type something. and Next are reserved.",
  },
  "nativeQuestions.duplicate_option_label": {
    "zh-CN": "同一题的选项名称不能重复。",
    "en-US": "Option labels must be distinct within each question.",
  },
  "nativeQuestions.invalid_question": {
    "zh-CN":
      "请提供非空的标题、问题和选项名称。每题最多 4 个选项，标题最多 16 个字符，选项名称最多 60 个字符。",
    "en-US":
      "Provide nonempty headers, questions and option labels. Use at most 4 options, 16 characters per header and 60 characters per label.",
  },
});
