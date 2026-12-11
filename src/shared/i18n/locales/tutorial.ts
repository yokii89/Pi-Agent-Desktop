import { defineMessages } from "../types";

export const tutorialMessages = defineMessages({
  "tutorial.eyebrow": { "zh-CN": "新手功能教程", "en-US": "Quick-start guide" },
  "tutorial.title": {
    "zh-CN": "找回并引用以前的讨论",
    "en-US": "Find and quote past discussions",
  },
  "tutorial.close": { "zh-CN": "关闭教程", "en-US": "Close guide" },
  "tutorial.intro": {
    "zh-CN": "从同一个命令浮窗出发，搜索历史正文、查看原消息，再把需要的内容带回草稿。",
    "en-US":
      "Search saved conversations from the command palette, open the original message, and bring useful text into a draft.",
  },
  "tutorial.steps": { "zh-CN": "教程步骤", "en-US": "Guide steps" },
  "tutorial.progress": { "zh-CN": "第 {step} / {total} 步", "en-US": "Step {step} of {total}" },
  "tutorial.open.label": { "zh-CN": "打开浮窗", "en-US": "Open" },
  "tutorial.open.title": {
    "zh-CN": "先选项目，再打开命令面板",
    "en-US": "Choose a project and open the palette",
  },
  "tutorial.open.body": {
    "zh-CN":
      "选择要查找的项目，或打开该项目里的会话，然后按 {shortcut}。命令、会话、文件和正文搜索都在这个浮窗中。",
    "en-US":
      "Select the project you want to search, or open one of its conversations, then press {shortcut}. Commands, sessions, files, and message text share this panel.",
  },
  "tutorial.open.tip": {
    "zh-CN":
      "快捷键以你在设置中的绑定为准。按 Esc 可关闭浮窗；以后也能从命令面板搜索“新手教程”重新查看。",
    "en-US":
      "The shortcut follows your current settings. Press Esc to close the palette. Search for “quick-start guide” in the palette to revisit this tutorial.",
  },
  "tutorial.search.label": { "zh-CN": "搜索正文", "en-US": "Search" },
  "tutorial.search.title": {
    "zh-CN": "用记得的一段词句查找",
    "en-US": "Search for a phrase you remember",
  },
  "tutorial.search.body": {
    "zh-CN":
      "点击“正文”，或在输入框输入 ? 加关键词。搜索会按完整词句匹配当前项目已保存的用户与助手正文，不区分大小写；勾选“包含已归档会话”可扩大范围。",
    "en-US":
      "Choose Message text, or type ? followed by your query. Search matches the phrase in saved user and assistant text in this project, regardless of case. Enable Include archived conversations to widen the search.",
  },
  "tutorial.search.tip": {
    "zh-CN":
      "找不到时试试更短的词句，并核对浮窗里的项目名称。搜索包含更早的记录和已保存的分支，不查工具输出或思考内容。",
    "en-US":
      "If nothing matches, try a shorter phrase and check the project shown in the panel. Search includes older records and saved branches; tool output and thinking are excluded.",
  },
  "tutorial.locate.label": { "zh-CN": "定位原文", "en-US": "Locate" },
  "tutorial.locate.title": {
    "zh-CN": "回到原消息，连同上下文一起看",
    "en-US": "Open the original message in context",
  },
  "tutorial.locate.body": {
    "zh-CN":
      "点击结果，或用 ↑↓ 选择后按 Enter。会话区会打开历史正文，标出原消息；可继续查看更早、后续的消息，长消息也能分段阅读。",
    "en-US":
      "Click a result, or use ↑↓ and Enter. The conversation area opens saved history with the source message marked. Browse earlier or later messages, and read long messages in sections.",
  },
  "tutorial.locate.tip": {
    "zh-CN": "查看历史不会切换会话分支。点击“返回最新对话”可回到该会话的正常消息流。",
    "en-US":
      "Viewing history does not switch the conversation branch. Select Return to latest conversation to resume the normal message stream for that session.",
  },
  "tutorial.quote.label": { "zh-CN": "引用到草稿", "en-US": "Quote" },
  "tutorial.quote.title": {
    "zh-CN": "选好内容，再选择引用去向",
    "en-US": "Choose the text and its destination",
  },
  "tutorial.quote.body": {
    "zh-CN":
      "点击搜索结果旁或原消息上的“引用…”。在引用窗口中划选需要的文字；不划选时使用当前显示的正文。选择当前草稿、新任务或其他会话，再点“添加引用”。",
    "en-US":
      "Select Quote beside a result or on the original message. In the quote dialog, select a passage or use all text currently shown. Choose the current draft, a new task, or another conversation, then select Add quote.",
  },
  "tutorial.quote.tip": {
    "zh-CN":
      "引用会追加到目标草稿，保留已有文字和附件，并附上可返回原消息的来源链接。添加引用不会自动发送；发送前仍可修改。",
    "en-US":
      "The quote is appended to the destination draft, preserving existing text and attachments, with a link back to its source. It is not sent automatically; you can edit it before sending.",
  },
  "tutorial.sample.label": {
    "zh-CN": "操作示例 · 以下为演示内容",
    "en-US": "Example · sample content",
  },
  "tutorial.sample.keyword": { "zh-CN": "部署方案", "en-US": "deployment plan" },
  "tutorial.sample.before": { "zh-CN": "我们之前确定的", "en-US": "The agreed " },
  "tutorial.sample.after": {
    "zh-CN": "是先在测试环境验证，再逐步上线。",
    "en-US": " is to validate in staging before rolling out gradually.",
  },
  "tutorial.sample.project": { "zh-CN": "示例项目", "en-US": "Example project" },
  "tutorial.sample.session": { "zh-CN": "讨论发布安排", "en-US": "Release planning" },
  "tutorial.sample.scopeHint": {
    "zh-CN": "切换上方的范围，或用 > 命令 · # 会话 · @ 文件 · ? 正文。",
    "en-US": "Choose a scope above, or use > commands · # sessions · @ files · ? message text.",
  },
  "tutorial.sample.context": { "zh-CN": "原消息前后的讨论…", "en-US": "Surrounding discussion…" },
  "tutorial.previous": { "zh-CN": "上一步", "en-US": "Back" },
  "tutorial.next": { "zh-CN": "下一步", "en-US": "Next" },
  "tutorial.tryNow": { "zh-CN": "开始正文搜索", "en-US": "Start searching" },
  "tutorial.open": { "zh-CN": "打开新手教程", "en-US": "Open quick-start guide" },
});
