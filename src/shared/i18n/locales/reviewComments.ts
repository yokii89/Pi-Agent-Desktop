import { defineMessages } from "../types";

/** Diff 批注与回填提示共用一套文案，回填文本同样跟随界面语言。 */
export const reviewCommentMessages = defineMessages({
  "ui.review.comments.selectionChanged": {
    "zh-CN": "Diff 已刷新，请重新选择需要批注的代码。",
    "en-US": "The diff was refreshed. Select the code again to comment.",
  },
  "ui.review.comments.add": { "zh-CN": "添加批注", "en-US": "Add comment" },
  "ui.review.comments.addAtLine": { "zh-CN": "批注：{location}", "en-US": "Comment on {location}" },
  "ui.review.comments.selectionHint": {
    "zh-CN": "点击行旁图标添加批注，选中多行后右键可批注选区。",
    "en-US": "Use the line icon to comment, or select lines and right-click.",
  },
  "ui.review.comments.selectionTooLarge": {
    "zh-CN": "每条批注最多选择 {count} 行、24,000 个字符，请缩小选区。",
    "en-US": "Select up to {count} lines and 24,000 characters per comment.",
  },
  "ui.review.comments.limit": {
    "zh-CN": "每个会话最多保留 {count} 条待回传批注，请先回填或删除部分批注。",
    "en-US": "Keep up to {count} pending comments per session. Transfer or remove some first.",
  },
  "ui.review.comments.oldRange": {
    "zh-CN": "原第 {start}–{end} 行",
    "en-US": "Original lines {start}–{end}",
  },
  "ui.review.comments.newRange": {
    "zh-CN": "现第 {start}–{end} 行",
    "en-US": "New lines {start}–{end}",
  },
  "ui.review.comments.editorLabel": { "zh-CN": "批注意见", "en-US": "Review comment" },
  "ui.review.comments.placeholder": {
    "zh-CN": "说明需要如何修改…",
    "en-US": "Describe what should change…",
  },
  "ui.review.comments.localHint": {
    "zh-CN": "保存后可继续批注其他文件，最后统一添加到输入栏。Ctrl+Enter 保存。",
    "en-US": "Save, review more files, then add all comments to the composer. Ctrl+Enter to save.",
  },
  "ui.review.comments.saveFailed": {
    "zh-CN": "批注未保存，请检查选区大小及批注数量后重试。",
    "en-US": "Comment was not saved. Check the selection size and pending comment limit.",
  },
  "ui.review.comments.save": { "zh-CN": "保存批注", "en-US": "Save comment" },
  "ui.review.comments.title": { "zh-CN": "审查批注", "en-US": "Review comments" },
  "ui.review.comments.count": { "zh-CN": "{count} 条批注", "en-US": "Comments ({count})" },
  "ui.review.comments.transfer": { "zh-CN": "添加到输入栏", "en-US": "Add to composer" },
  "ui.review.comments.checking": { "zh-CN": "核对中…", "en-US": "Checking…" },
  "ui.review.comments.emptyText": {
    "zh-CN": "请填写批注意见后再添加。",
    "en-US": "Fill in each comment before adding to the composer.",
  },
  "ui.review.comments.draftHint": {
    "zh-CN": "批注仅保留在本次应用运行期间；添加到输入栏后由你确认发送。",
    "en-US":
      "Comments stay in memory until the app closes. Review them in the composer before sending.",
  },
  "ui.review.comments.remove": { "zh-CN": "删除批注", "en-US": "Remove comment" },
  "ui.review.comments.removeItem": {
    "zh-CN": "删除第 {index} 条批注",
    "en-US": "Remove comment {index}",
  },
  "ui.review.comments.editItem": {
    "zh-CN": "编辑第 {index} 条批注",
    "en-US": "Edit comment {index}",
  },
  "ui.review.comments.snapshot": { "zh-CN": "本轮快照", "en-US": "Turn snapshot" },
  "ui.review.comments.oldLines": { "zh-CN": "旧行 {range}", "en-US": "Old lines {range}" },
  "ui.review.comments.newLines": { "zh-CN": "新行 {range}", "en-US": "New lines {range}" },
  "ui.review.comments.changed": {
    "zh-CN": "代码已变化，请重新核对位置。",
    "en-US": "Code has changed. Check the location again.",
  },
  "ui.review.comments.unavailable": {
    "zh-CN": "无法确认当前代码，保留原批注片段。",
    "en-US": "Current code could not be verified. The original excerpt is preserved.",
  },
  "ui.review.comments.targetChanged": {
    "zh-CN": "会话、项目或批注已变化，请重新添加。",
    "en-US": "The session, project, or comments changed. Add them again.",
  },
  "ui.review.comments.added": {
    "zh-CN": "已将 {count} 条批注添加到输入栏",
    "en-US": "Added {count} comments to the composer",
  },
  "ui.review.comments.transferFailed": {
    "zh-CN": "添加失败，批注已保留，请重试。",
    "en-US": "Could not add comments. They are preserved; please try again.",
  },
  "ui.review.comments.confirmTitle": {
    "zh-CN": "部分批注需要重新核对",
    "en-US": "Some comments need another look",
  },
  "ui.review.comments.confirmMessage": {
    "zh-CN":
      "有 {count} 条批注的代码已变化或无法核对。仍添加时会附上原代码片段和警告，请让 AI 先核对当前文件。",
    "en-US":
      "Code for {count} comments has changed or could not be verified. Adding them includes the original excerpts and warnings so the AI can check the current files first.",
  },
  "ui.review.comments.confirmTransfer": {
    "zh-CN": "仍添加到输入栏",
    "en-US": "Add to composer anyway",
  },
  "ui.review.comments.promptIntro": {
    "zh-CN":
      "请根据以下 {count} 条代码审查批注修改代码。代码片段和行号来自批注创建时的 Diff，请先核对当前文件；带有变化或无法核对警告的批注尤其需要重新定位。",
    "en-US":
      "Please address these {count} code review comments. Excerpts and line numbers come from the diff captured when each comment was created. Check the current files first, especially for comments marked changed or unverified.",
  },
  "ui.review.comments.promptRepository": { "zh-CN": "仓库：{path}", "en-US": "Repository: {path}" },
  "ui.review.comments.promptItem": {
    "zh-CN": "### 批注 {index}：{path}",
    "en-US": "### Comment {index}: {path}",
  },
  "ui.review.comments.promptOldPath": {
    "zh-CN": "原路径：{path}",
    "en-US": "Original path: {path}",
  },
  "ui.review.comments.promptOldLines": {
    "zh-CN": "旧文件行号：{range}",
    "en-US": "Old file lines: {range}",
  },
  "ui.review.comments.promptNewLines": {
    "zh-CN": "新文件行号：{range}",
    "en-US": "New file lines: {range}",
  },
  "ui.review.comments.promptLayer": {
    "zh-CN": "Diff 范围：{layer}",
    "en-US": "Diff layer: {layer}",
  },
  "ui.review.comments.promptSnapshot": {
    "zh-CN": "本轮快照：{before} → {after}",
    "en-US": "Turn snapshots: {before} → {after}",
  },
  "ui.review.comments.promptChanged": {
    "zh-CN": "注意：对应 Diff 或工作区内容已变化。以下是原始片段，请重新定位后再修改。",
    "en-US":
      "Warning: the corresponding diff or worktree has changed. This is the original excerpt; locate the current code before editing.",
  },
  "ui.review.comments.promptUnavailable": {
    "zh-CN": "注意：无法确认当前代码与批注时一致。以下是原始片段，请先读取当前文件核对。",
    "en-US":
      "Warning: the current code could not be verified against this comment. Read the current file before acting on this original excerpt.",
  },
  "ui.review.comments.promptComment": { "zh-CN": "批注意见：", "en-US": "Review comment:" },
  "ui.review.comments.promptGap": {
    "zh-CN": "中间行已省略",
    "en-US": "intermediate lines omitted",
  },
});
