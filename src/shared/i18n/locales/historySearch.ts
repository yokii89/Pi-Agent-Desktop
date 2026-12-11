import { defineMessages } from "../types";

export const historySearchMessages = defineMessages({
  "history.title": { "zh-CN": "搜索历史正文", "en-US": "Search conversation history" },
  "history.close": { "zh-CN": "关闭", "en-US": "Close" },
  "history.placeholder": {
    "zh-CN": "输入关键词，查找以前的讨论…",
    "en-US": "Search for something you discussed…",
  },
  "history.includeArchived": {
    "zh-CN": "包含已归档会话",
    "en-US": "Include archived conversations",
  },
  "history.noProject": {
    "zh-CN": "请先选择项目或打开一个会话。",
    "en-US": "Select a project or open a conversation first.",
  },
  "history.hint": {
    "zh-CN":
      "搜索当前项目已保存的用户与助手正文，包含更早的记录及已保存的分支。输入完整词句可缩小范围。",
    "en-US":
      "Search saved user and assistant text in this project, including older records and saved branches. Use a phrase to narrow the results.",
  },
  "history.searching": { "zh-CN": "正在搜索历史正文…", "en-US": "Searching conversation history…" },
  "history.searchFailed": {
    "zh-CN": "搜索失败，请重试。",
    "en-US": "Search failed. Please try again.",
  },
  "history.retry": { "zh-CN": "重试", "en-US": "Retry" },
  "history.noResults": { "zh-CN": "没有匹配的历史正文", "en-US": "No matching messages" },
  "history.resultCount": {
    "zh-CN": "已显示 {shown} / {total} 条匹配消息",
    "en-US": "Showing {shown} of {total} matching messages",
  },
  "history.resultsUpdated": {
    "zh-CN": "历史记录有更新，已从第一页重新显示结果。",
    "en-US": "History changed. Results have been refreshed from the first page.",
  },
  "history.partial": {
    "zh-CN": "有 {count} 个记录文件暂时无法完整读取，可重试以更新结果。",
    "en-US": "{count} history files could not be fully read. Retry to refresh the results.",
  },
  "history.user": { "zh-CN": "用户", "en-US": "User" },
  "history.assistant": { "zh-CN": "助手", "en-US": "Assistant" },
  "history.archived": { "zh-CN": "已归档", "en-US": "Archived" },
  "history.openSource": { "zh-CN": "定位原消息", "en-US": "Go to message" },
  "history.quote": { "zh-CN": "引用…", "en-US": "Quote…" },
  "history.more": { "zh-CN": "显示更多结果", "en-US": "Show more results" },
  "history.loading": { "zh-CN": "正在读取…", "en-US": "Loading…" },
  "history.sourceMissing": {
    "zh-CN": "原消息已不存在，或来源记录已被替换。",
    "en-US": "The source message is missing or its history has been replaced.",
  },
  "history.locateFailed": {
    "zh-CN": "无法读取原消息，请重试。",
    "en-US": "Could not load the source message. Please try again.",
  },
  "history.windowTitle": { "zh-CN": "历史正文", "en-US": "Historical messages" },
  "history.windowHint": {
    "zh-CN": "正在查看已保存的原消息及前后正文。",
    "en-US": "Viewing the saved message and surrounding conversation text.",
  },
  "history.returnLatest": { "zh-CN": "返回最新对话", "en-US": "Return to latest conversation" },
  "history.earlier": { "zh-CN": "查看更早正文", "en-US": "View earlier messages" },
  "history.later": { "zh-CN": "查看后续正文", "en-US": "View later messages" },
  "history.truncated": {
    "zh-CN": "这条消息过长，当前展示部分正文。",
    "en-US": "This message is very long. Only part of its text is shown.",
  },
  "history.rawExcerpt": {
    "zh-CN": "长消息分段按原文显示，保留代码与 Markdown 标记。",
    "en-US":
      "Long messages are shown as source text in sections, preserving code and Markdown markers.",
  },
  "history.previousText": { "zh-CN": "上一段正文", "en-US": "Previous text section" },
  "history.nextText": { "zh-CN": "下一段正文", "en-US": "Next text section" },
  "history.textPage": {
    "zh-CN": "当前显示第 {start}–{end} 个字符，共 {total} 个字符",
    "en-US": "Showing characters {start}–{end} of {total}",
  },
  "history.sourceLink": { "zh-CN": "查看原消息", "en-US": "View source message" },
  "history.quoteTitle": { "zh-CN": "引用历史讨论", "en-US": "Quote a past discussion" },
  "history.quoteSelectionHint": {
    "zh-CN": "选中要引用的文字；未选择时引用以下整段正文。",
    "en-US": "Select the text to quote, or use the entire message below.",
  },
  "history.quoteText": { "zh-CN": "来源正文", "en-US": "Source text" },
  "history.quoteSelected": {
    "zh-CN": "将引用选中的 {count} 个字符",
    "en-US": "Quote the {count} selected characters",
  },
  "history.quoteAll": { "zh-CN": "将引用当前显示的正文", "en-US": "Quote the text shown above" },
  "history.destination": { "zh-CN": "引用到", "en-US": "Quote into" },
  "history.currentDraft": { "zh-CN": "当前草稿", "en-US": "Current draft" },
  "history.newTask": { "zh-CN": "新任务", "en-US": "New task" },
  "history.draftHint": {
    "zh-CN": "引用将追加到目标草稿，保留已有文字和附件，并附上原消息链接。",
    "en-US":
      "The quote and a source link will be appended, preserving the destination draft and attachments.",
  },
  "history.insertQuote": { "zh-CN": "添加引用", "en-US": "Add quote" },
  "history.quoted": {
    "zh-CN": "已添加引用，原草稿已保留",
    "en-US": "Quote added. Existing draft preserved.",
  },
  "history.quoteFailed": {
    "zh-CN": "未能打开目标会话，请重试。",
    "en-US": "Could not open the destination conversation. Please try again.",
  },
  "history.sourceLabel": { "zh-CN": "来源：{title}", "en-US": "Source: {title}" },
});
