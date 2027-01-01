import { defineMessages } from "../types";

export const sessionMessages = defineMessages({
  "session.recovery.missing": {
    "zh-CN": "原工作目录已失效，当前会话只读",
    "en-US": "Original folder missing. This session is read-only.",
  },
  "session.recovery.choose": { "zh-CN": "选择目标项目", "en-US": "Choose a project" },
  "session.recovery.fork": { "zh-CN": "分支到所选项目", "en-US": "Fork to selected project" },
  "session.recovery.progress": { "zh-CN": "正在创建分支…", "en-US": "Creating fork…" },
  "session.recovery.explain": {
    "zh-CN":
      "原会话和文件将保留。新会话会复制完整历史，并沿用目标项目的访问权限。获准访问该项目的已配对设备也能读取这份历史。",
    "en-US":
      "The original session and its file will be kept. The fork copies the full history and uses the destination project's permissions. Paired devices with access to that project can also read this history.",
  },
  "session.recovery.noProjects": {
    "zh-CN": "请先在侧栏添加一个有效项目，再打开这条历史。",
    "en-US": "Add an available project in the sidebar, then reopen this session.",
  },
  "session.recovery.invalidProject": {
    "zh-CN": "目标项目已更改或目录不可用，请重新选择。",
    "en-US": "The destination changed or is unavailable. Choose another project.",
  },
  "session.recovery.invalidSource": {
    "zh-CN": "原会话状态已变化或正在使用，请重新打开历史。",
    "en-US": "The source changed or is in use. Reopen it from history.",
  },
  "session.recovery.failed": {
    "zh-CN": "无法确认分支。请检查 pi 配置和存活会话数量，重试前先查看目标项目的历史。",
    "en-US":
      "Could not verify the fork. Check pi settings, the live session limit and the destination history before retrying.",
  },
  "session.restoring": {
    "zh-CN": "正在恢复会话…",
    "en-US": "Restoring session…",
  },
  "session.restoringShort": {
    "zh-CN": "正在恢复会话",
    "en-US": "Restoring session",
  },
  "session.blockedByOverlay": {
    "zh-CN": "请先关闭浮层",
    "en-US": "Close the overlay first",
  },
  "session.welcome.headline": {
    "zh-CN": "接下来交给我吧",
    "en-US": "I'll take it from here",
  },
  "session.emptySession": { "zh-CN": "空会话", "en-US": "Empty session" },
  "session.newSession": { "zh-CN": "新会话", "en-US": "New session" },
  "session.copyFailed": { "zh-CN": "复制失败", "en-US": "Copy failed" },
  "session.copiedWorkdir": {
    "zh-CN": "已复制工作目录",
    "en-US": "Copied working directory",
  },

  "session.input.placeholder": {
    "zh-CN": "描述你的任务，或用 @ 引用文件、/ 调用能力…",
    "en-US": "Describe a task, or use @ for files and / for skills…",
  },
  "session.input.placeholder.empty": {
    "zh-CN": "接下来交给我吧…",
    "en-US": "I'll take it from here…",
  },
  "session.input.placeholder.ask": {
    "zh-CN": "向 PiDesk 提问，使用 @ 添加上下文，使用 / 选择命令或能力",
    "en-US": "Ask PiDesk. Use @ for context and / for commands or skills",
  },
  "session.input.placeholder.followUp": {
    "zh-CN": "提出后续修改要求",
    "en-US": "Ask for follow-up changes",
  },
  "session.input.placeholder.composer": {
    "zh-CN": "描述任务，输入 / 调用技能",
    "en-US": "Describe a task, type / for skills",
  },
  "session.input.placeholder.runningDraft": {
    "zh-CN": "回车稍后 · /steer 插话",
    "en-US": "Enter queues after this run · /steer to interject",
  },
  "session.input.placeholder.switchingMode": {
    "zh-CN": "正在切换访问模式",
    "en-US": "Switching access mode…",
  },
  "session.input.send": { "zh-CN": "发送", "en-US": "Send" },
  "session.input.stop": { "zh-CN": "停止", "en-US": "Stop" },
  "session.input.more": { "zh-CN": "更多", "en-US": "More" },
  "session.input.attach": { "zh-CN": "添加附件", "en-US": "Add attachment" },
  "session.input.pasteFailed": {
    "zh-CN": "粘贴失败，请重试或使用 Ctrl+V",
    "en-US": "Couldn't paste. Try again or use Ctrl+V",
  },
  "session.input.mention": {
    "zh-CN": "使用 @ 添加上下文",
    "en-US": "Use @ to add context",
  },
  "session.input.slash": {
    "zh-CN": "使用 / 选择能力",
    "en-US": "Use / to pick a skill",
  },
  "session.input.running": { "zh-CN": "pi 运行中", "en-US": "pi is running" },

  "session.input.targetDraftOccupied": {
    "zh-CN": "目标会话已有未发送草稿，请先处理后重试",
    "en-US": "The target session has an unsent draft. Resolve it before trying again.",
  },
  "session.queue.processExited": {
    "zh-CN": "会话进程已退出，排队消息未能保留在运行队列中",
    "en-US": "The session process exited before the queued messages could be retained.",
  },
  "session.queue.recoveredAfterFailure": {
    "zh-CN": "队列操作未完成（{error}）。状态未确认的消息和附件已放回输入栏，请确认后再发送。",
    "en-US":
      "The queue operation did not complete ({error}). Messages and attachments with unconfirmed status are back in the input. Review them before sending again.",
  },
  "session.queue.clearFailed": {
    "zh-CN": "清空队列失败",
    "en-US": "Couldn't clear the queue",
  },
  "session.queue.stopClearFailed": {
    "zh-CN": "已停止；排队消息可能继续执行",
    "en-US": "Stopped; queued messages may still run",
  },
  "session.queue.trayLabel": { "zh-CN": "排队消息", "en-US": "Queued messages" },
  /* 行内种类；切换按钮写的是目标状态（follow-up 行显示「插话」） */
  "session.queue.steerLabel": { "zh-CN": "插话", "en-US": "Steering" },
  "session.queue.followUpLabel": { "zh-CN": "稍后", "en-US": "Follow-up" },
  "session.queue.toSteerHint": {
    "zh-CN": "改为插话：在本轮下一次模型调用前送达",
    "en-US": "Make it steering: delivered before the next model call of this run",
  },
  "session.queue.toFollowUpHint": {
    "zh-CN": "改为稍后：本轮结束后处理",
    "en-US": "Make it a follow-up: handled after this run ends",
  },
  "session.queue.toSteerDone": { "zh-CN": "已改为插话", "en-US": "Changed to steering" },
  "session.queue.toFollowUpDone": { "zh-CN": "已改为稍后", "en-US": "Changed to follow-up" },
  "session.queue.edit": { "zh-CN": "编辑", "en-US": "Edit" },
  "session.queue.editHint": {
    "zh-CN": "编辑：取回这条消息到输入栏重新编辑",
    "en-US": "Edit: take this message back to the input",
  },
  "session.queue.delete": { "zh-CN": "删除", "en-US": "Delete" },
  "session.queue.deleteHint": {
    "zh-CN": "删除这条排队消息（不回到输入栏）",
    "en-US": "Delete this queued message (it won't return to the input)",
  },
  "session.queue.deleted": {
    "zh-CN": "已删除这条排队消息",
    "en-US": "Queued message deleted",
  },
  "session.queue.editingReturned": {
    "zh-CN": "已取回这条排队消息，文字回到输入栏",
    "en-US": "Queued message taken back; its text is back in the input",
  },
  "session.queue.reorder": { "zh-CN": "拖动排序", "en-US": "Reorder" },
  "session.queue.reorderHint": {
    "zh-CN": "拖动调整同类消息的顺序；也可用 ↑ / ↓",
    "en-US": "Drag to reorder messages of the same kind; ↑ / ↓ also work",
  },
  "session.queue.editFailed": {
    "zh-CN": "排队消息未能全部排回，剩余文字已回到输入框",
    "en-US": "Couldn't requeue every message; the leftovers are back in the input",
  },
  "session.queue.stale": {
    "zh-CN": "队列已变化，未改动；文字已回到输入框",
    "en-US": "The queue changed, nothing was changed; the text is back in the input",
  },
  "session.queue.send": { "zh-CN": "排队发送", "en-US": "Queue message" },
  "session.queue.sendHint": {
    "zh-CN": "排队发送：本轮结束后处理；/steer 插话",
    "en-US": "Queue after this run; use /steer to interject",
  },
  "session.queue.steerNeedsText": {
    "zh-CN": "在 /steer 后输入要插话的内容",
    "en-US": "Type the interjection after /steer",
  },
  "session.queue.slashHint": {
    "zh-CN": "运行中：/steer 内容 = 插话；Enter = 本轮结束后处理",
    "en-US": "While running: /steer <text> interjects; Enter queues after this run",
  },
  "session.queue.steerDesc": {
    "zh-CN": "运行中插话：在下一次模型调用前注入",
    "en-US": "While running: interject before the next model call",
  },
  "session.input.filesTitle": {
    "zh-CN": "文件与文件夹",
    "en-US": "Files and folders",
  },
  "session.input.fileSearchHint": {
    "zh-CN": "输入关键字搜索文件或文件夹（支持部分匹配）",
    "en-US": "Type to search files or folders (partial match)",
  },
  "session.input.thinking": { "zh-CN": "思考", "en-US": "Thinking" },
  "session.input.thinkingLevel": {
    "zh-CN": "思考等级",
    "en-US": "Thinking level",
  },
  "session.usage.totals": {
    "zh-CN": "会话累计（全部来源）",
    "en-US": "Session totals (all sources)",
  },
  "session.usage.totalTokens": { "zh-CN": "{count} 个 token", "en-US": "{count} tokens" },
  "session.context.tooltip": {
    "zh-CN": "上下文用量",
    "en-US": "Context usage",
  },
  "session.context.aria": {
    "zh-CN": "上下文用量 {value}",
    "en-US": "Context usage {value}",
  },
  "session.context.auto": { "zh-CN": "(自动压缩)", "en-US": "(auto)" },
  "session.context.usedPct": {
    "zh-CN": "{used}%已用(剩余{remaining}%)",
    "en-US": "{used}% used ({remaining}% left)",
  },
  "session.context.usedTokens": {
    "zh-CN": "已用{used},共{total}",
    "en-US": "{used} of {total} used",
  },
  "session.context.heading": { "zh-CN": "上下文", "en-US": "Context" },
  "session.context.estimated": {
    "zh-CN": "分类占比为本地估算。",
    "en-US": "Category proportions are estimated locally.",
  },
  "session.context.compactNow": { "zh-CN": "立即压缩", "en-US": "Compact now" },
  "session.context.compacting": { "zh-CN": "压缩中…", "en-US": "Compacting…" },
  "session.context.compacted": { "zh-CN": "已压缩", "en-US": "Compacted" },
  "session.context.compactFailed": {
    "zh-CN": "上下文压缩未完成，请在会话空闲时重试。",
    "en-US": "Context compaction did not finish. Try again when the session is idle.",
  },
  "session.context.cache": { "zh-CN": "提示词缓存", "en-US": "Prompt cache" },
  "session.context.cacheHit": { "zh-CN": "缓存命中", "en-US": "Cache hit" },
  "session.context.cacheHitValue": { "zh-CN": "命中 {percent}%", "en-US": "{percent}% hit" },
  "session.context.cacheRead": { "zh-CN": "缓存读取", "en-US": "Cache read" },
  "session.context.uncachedInput": { "zh-CN": "未缓存输入", "en-US": "Uncached input" },
  "session.context.cacheDuration": { "zh-CN": "缓存时长", "en-US": "Cache duration" },
  "session.context.notReported": { "zh-CN": "未上报", "en-US": "Not reported" },
  "session.context.lastRequest": { "zh-CN": "上次请求", "en-US": "Last request" },
  "session.context.cacheNote": {
    "zh-CN": "当前未上报缓存保留时长，无法确认到期时间。缓存策略取决于提供商和请求配置。",
    "en-US":
      "Cache retention is not reported, so its expiry is unknown. Policies depend on the provider and request settings.",
  },
  "session.context.outputSpeed": { "zh-CN": "输出速度", "en-US": "Output speed" },
  "session.context.recentRequests": {
    "zh-CN": "最近 {count} 次请求",
    "en-US": "Last {count} requests",
  },
  "session.context.requestTiming": {
    "zh-CN": "{tokens} token，耗时 {seconds} 秒",
    "en-US": "{tokens} tokens in {seconds} s",
  },

  "session.context.speedChart": {
    "zh-CN": "最近最多 12 次实测请求的输出速度",
    "en-US": "Output speed for up to 12 recent measured requests",
  },
  "session.context.firstToken": { "zh-CN": "首个 token", "en-US": "First token" },
  "session.context.thisTurn": { "zh-CN": "这一轮", "en-US": "This turn" },
  "session.context.thisSession": { "zh-CN": "本会话", "en-US": "This session" },
  "session.context.sessionTokens": {
    "zh-CN": "输入 {input} · 缓存 {cache} · 输出 {output}",
    "en-US": "Input {input} · Cache {cache} · Output {output}",
  },
  "session.context.sessionId": { "zh-CN": "会话 ID", "en-US": "Session ID" },
  "session.context.unknown": { "zh-CN": "用量未知", "en-US": "Usage unknown" },
  "session.context.bucket.user": {
    "zh-CN": "用户消息",
    "en-US": "User messages",
  },
  "session.context.bucket.assistant": {
    "zh-CN": "助手回复",
    "en-US": "Assistant",
  },
  "session.context.bucket.thinking": {
    "zh-CN": "思考内容",
    "en-US": "Thinking",
  },
  "session.context.bucket.toolResult": {
    "zh-CN": "工具结果",
    "en-US": "Tool results",
  },
  "session.context.bucket.summary": { "zh-CN": "摘要", "en-US": "Summaries" },
  "session.context.bucket.skills": {
    "zh-CN": "Skills 元数据",
    "en-US": "Skills metadata",
  },
  "session.context.bucket.other": {
    "zh-CN": "其它 / 开销",
    "en-US": "Other / overhead",
  },
  "session.context.breakdownAria": {
    "zh-CN": "上下文分类占比",
    "en-US": "Context breakdown",
  },
  "session.thinking.off": { "zh-CN": "关闭", "en-US": "Off" },
  "session.thinking.minimal": { "zh-CN": "极低", "en-US": "Minimal" },
  "session.thinking.low": { "zh-CN": "低", "en-US": "Low" },
  "session.thinking.medium": { "zh-CN": "中", "en-US": "Medium" },
  "session.thinking.high": { "zh-CN": "高", "en-US": "High" },
  "session.thinking.xhigh": { "zh-CN": "极高", "en-US": "X-High" },
  "session.thinking.max": { "zh-CN": "最高", "en-US": "Max" },
  "session.thinking.faster": { "zh-CN": "更快", "en-US": "Faster" },
  "session.thinking.smarter": { "zh-CN": "更准", "en-US": "Smarter" },
  "session.thinking.help": {
    "zh-CN": "思考等级越高，回答前思考得越久",
    "en-US": "Higher levels think longer before answering",
  },
  "session.thinking.unavailable": {
    "zh-CN": "当前模型不支持思考",
    "en-US": "This model does not support thinking",
  },
  "session.image.hint": {
    "zh-CN": "模型目录未声明支持图片",
    "en-US": "This model's catalog does not declare image support",
  },
  "session.image.toast": {
    "zh-CN": "模型目录未声明支持图片，若失败可换支持视觉的模型",
    "en-US":
      "This model's catalog does not declare image support; switch to a vision model if it fails",
  },
  "session.image.placeholder": { "zh-CN": "图片", "en-US": "Image" },
  "session.image.copyOne": { "zh-CN": "[图片]", "en-US": "[image]" },
  "session.image.copyMany": {
    "zh-CN": "[图片 ×{count}]",
    "en-US": "[images ×{count}]",
  },
  "session.image.resultAlt": {
    "zh-CN": "工具结果图片",
    "en-US": "Tool result image",
  },
  "session.toolAction.terminal": { "zh-CN": "运行", "en-US": "Run" },
  "session.toolAction.read": { "zh-CN": "已读取", "en-US": "Read" },
  "session.toolAction.write": { "zh-CN": "已写入", "en-US": "Wrote" },
  "session.toolAction.edit": { "zh-CN": "已修改", "en-US": "Edited" },
  "session.toolAction.search": { "zh-CN": "搜索", "en-US": "Search" },
  "session.toolAction.diff": { "zh-CN": "查看变更", "en-US": "View changes" },
  "session.toolAction.generic": { "zh-CN": "调用", "en-US": "Called" },
  "session.error.unknown": { "zh-CN": "未知错误", "en-US": "Unknown error" },
  "session.error.aborted": {
    "zh-CN": "请求已中断",
    "en-US": "Request aborted",
  },
  "session.error.length": {
    "zh-CN": "输出被截断",
    "en-US": "Output truncated",
  },
  "session.error.lengthDetail": {
    "zh-CN": "模型输出在完成前被截断（达到长度上限）。",
    "en-US": "The model output was truncated before finishing (hit the length limit).",
  },
  "session.error.processTitle": { "zh-CN": "pi 进程", "en-US": "pi process" },
  "session.compact.manual": {
    "zh-CN": "手动压缩上下文",
    "en-US": "Manual context compact",
  },
  "session.compact.overflow": {
    "zh-CN": "上下文溢出压缩",
    "en-US": "Context overflow compact",
  },
  "session.compact.threshold": {
    "zh-CN": "上下文阈值压缩",
    "en-US": "Context threshold compact",
  },
  "session.compact.runningSuffix": { "zh-CN": "中…", "en-US": "…" },
  "session.compact.failedSuffix": { "zh-CN": "失败", "en-US": " failed" },
  "session.compact.doneSuffix": { "zh-CN": "完成", "en-US": " done" },
  "session.compact.cancelled": {
    "zh-CN": "已取消上下文压缩，历史已保留",
    "en-US": "Context compaction cancelled; history kept",
  },
  "session.compact.tokenDetail": {
    "zh-CN": "（{before} → 约 {after}）",
    "en-US": " ({before} → ~{after})",
  },
  "session.compact.skipped": {
    "zh-CN": "已跳过压缩（网关响应异常，历史已保留）",
    "en-US": "Compaction skipped (abnormal gateway response; history kept)",
  },
  "session.custom.bashJob": { "zh-CN": "后台作业", "en-US": "Background job" },
  "session.custom.generic": { "zh-CN": "扩展通知", "en-US": "Extension notice" },
  "session.task.label": { "zh-CN": "子任务", "en-US": "Subtask" },
  "session.task.workflow": { "zh-CN": "工作流", "en-US": "Workflow" },
  "session.task.status.complete": { "zh-CN": "已完成", "en-US": "Completed" },
  "session.task.status.partial": { "zh-CN": "达到轮次上限", "en-US": "Turn limit reached" },
  "session.task.status.failed": { "zh-CN": "执行失败", "en-US": "Failed" },
  "session.task.status.stopped": { "zh-CN": "已停止", "en-US": "Stopped" },
  "session.task.result": { "zh-CN": "任务结果", "en-US": "Task result" },
  "session.task.noResult": { "zh-CN": "未提供任务结果", "en-US": "No task result provided" },
  "session.task.copyResult": { "zh-CN": "复制任务结果", "en-US": "Copy task result" },
  "session.task.truncated": {
    "zh-CN": "通知中的结果已截断。",
    "en-US": "The result in this notification is truncated.",
  },
  "session.task.copyPath": { "zh-CN": "复制完整记录路径", "en-US": "Copy full transcript path" },
  "session.task.usage": { "zh-CN": "任务用量", "en-US": "Task usage" },
  "session.task.toolUses": { "zh-CN": "工具 {count} 次", "en-US": "{count} tool calls" },
  "session.task.context": { "zh-CN": "上下文 {value}%", "en-US": "Context {value}%" },
  "session.task.compactions": { "zh-CN": "压缩 {count} 次", "en-US": "{count} compactions" },
  "session.access.mode": { "zh-CN": "访问模式", "en-US": "Access mode" },
  "session.access.activating": {
    "zh-CN": "正在切换：{title}",
    "en-US": "Switching: {title}",
  },
  "session.access.pausedSuffix": { "zh-CN": " · 已暂停", "en-US": " · paused" },
  "image.svgRejected": {
    "zh-CN": "SVG 不能作为视觉附件，请改用位图",
    "en-US": "SVG cannot be used as a visual attachment; use a bitmap instead",
  },
  "image.readFailed": {
    "zh-CN": "读取图片失败",
    "en-US": "Failed to read image",
  },
  "image.empty": { "zh-CN": "图片内容为空", "en-US": "Image is empty" },
  "image.unknownFormat": {
    "zh-CN": "无法识别的图片格式",
    "en-US": "Unrecognized image format",
  },
  "image.gifTooLarge": {
    "zh-CN": "GIF 超过 6MB，请先压缩后再附上",
    "en-US": "GIF is over 6MB; compress it first",
  },
  "image.webpTooLarge": {
    "zh-CN": "WebP 超过 6MB，请先压缩后再附上",
    "en-US": "WebP is over 6MB; compress it first",
  },
  "image.gifTooBigEdge": {
    "zh-CN": "GIF 过大，请先压缩到长边 {maxEdge} 像素以内（缩放会丢动图）",
    "en-US":
      "GIF is too large; compress to ≤{maxEdge}px on the long edge (scaling drops animation)",
  },
  "image.webpTooBigEdge": {
    "zh-CN": "WebP 过大，请先压缩到长边 {maxEdge} 像素以内（缩放会丢动图）",
    "en-US":
      "WebP is too large; compress to ≤{maxEdge}px on the long edge (scaling drops animation)",
  },
  "image.decodeFailed": {
    "zh-CN": "图片无法解码",
    "en-US": "Could not decode image",
  },
  "image.decodeOrFormat": {
    "zh-CN": "图片无法解码或格式不受支持",
    "en-US": "Could not decode image or format is unsupported",
  },
  "image.scaleFailed": {
    "zh-CN": "图片缩放失败",
    "en-US": "Failed to scale image",
  },
  "image.tooLargeAfterScale": {
    "zh-CN": "图片过大，缩放后仍超过 6MB",
    "en-US": "Image is too large; still over 6MB after scaling",
  },
  "image.pngConvertFailed": {
    "zh-CN": "图片转换为 PNG 失败",
    "en-US": "Failed to convert image to PNG",
  },
  "image.tooLargeAfterConvert": {
    "zh-CN": "图片过大，转换后超过 6MB",
    "en-US": "Image is too large; over 6MB after conversion",
  },
  "image.hint.converted": {
    "zh-CN": "已从 {format} 转为 png",
    "en-US": "Converted from {format} to png",
  },
  "image.hint.scaled": {
    "zh-CN": "已缩小到 {width}×{height}",
    "en-US": "Scaled to {width}×{height}",
  },
  "session.input.aria": { "zh-CN": "任务输入", "en-US": "Task input" },
  "session.input.buddy.greet": {
    "zh-CN": "和它打个招呼",
    "en-US": "Say hello to your companion",
  },
  "session.input.buddy.greetWithStatus": {
    "zh-CN": "{status}，点击和它打个招呼",
    "en-US": "{status}. Click to say hello",
  },
  "session.input.buddy.status.running": { "zh-CN": "正在思考", "en-US": "Thinking" },
  "session.input.buddy.status.switching": {
    "zh-CN": "正在切换会话",
    "en-US": "Switching sessions",
  },
  "session.input.buddy.status.alert": { "zh-CN": "需要你留意", "en-US": "Needs your attention" },
  "session.input.buddy.status.success": { "zh-CN": "本轮已完成", "en-US": "Turn completed" },
  "session.input.buddy.status.error": { "zh-CN": "本轮遇到问题", "en-US": "Turn failed" },
  "session.input.buddy.status.interrupted": { "zh-CN": "本轮已中断", "en-US": "Turn interrupted" },
  "session.input.buddy.status.feeding": { "zh-CN": "收到新消息", "en-US": "New message received" },
  "session.input.buddy.status.reading": {
    "zh-CN": "正在查阅资料",
    "en-US": "Reading and searching",
  },
  "session.input.buddy.status.editing": { "zh-CN": "正在修改文件", "en-US": "Editing files" },
  "session.input.buddy.status.working": { "zh-CN": "正在执行工具", "en-US": "Running a tool" },
  "session.input.buddy.status.retrying": { "zh-CN": "正在等待重试", "en-US": "Waiting to retry" },
  "session.input.buddy.status.compacting": {
    "zh-CN": "正在整理上下文",
    "en-US": "Compacting context",
  },
  "session.input.buddy.status.preparing": {
    "zh-CN": "正在准备消息与附件",
    "en-US": "Preparing message and attachments",
  },
  "session.input.buddy.status.toolError": {
    "zh-CN": "刚才的工具遇到问题",
    "en-US": "A tool encountered a problem",
  },
  "session.input.maxImages": {
    "zh-CN": "最多附 {count} 张图片",
    "en-US": "Attach at most {count} images",
  },
  "session.input.tooManyImages": {
    "zh-CN": "每条消息最多发送 {count} 张图片，请移除部分图片后再发送",
    "en-US": "Each message supports at most {count} images. Remove some images before sending.",
  },
  "session.input.loadingSlash": {
    "zh-CN": "正在加载 pi 命令…",
    "en-US": "Loading pi commands…",
  },
  "session.input.coldSlashHint": {
    "zh-CN": "发送消息后可获取完整扩展命令",
    "en-US": "The full extension command list is available after you send a message",
  },
  "session.input.group.commands": { "zh-CN": "命令", "en-US": "Commands" },
  "session.input.group.skills": { "zh-CN": "技能", "en-US": "Skills" },
  "session.input.group.local": { "zh-CN": "输入栏命令", "en-US": "Input bar commands" },
  "session.input.selectWorkspaceFirst": {
    "zh-CN": "请先选择工作区",
    "en-US": "Choose a workspace first",
  },
  "session.input.noSlashCommands": {
    "zh-CN": "pi 未返回可用命令（检查 pi 是否已安装并配置）",
    "en-US": "pi returned no commands (check that pi is installed and configured)",
  },
  "session.input.searchSlashHint": {
    "zh-CN": "输入内容以搜索命令、技能或子智能体",
    "en-US": "Type to search commands, skills, or subagents",
  },
  "session.input.suggestKeysFile": {
    "zh-CN": "↑↓ 选择 · Enter 引用 · Esc 关闭",
    "en-US": "↑↓ to choose · Enter to insert · Esc to close",
  },
  "session.input.suggestKeysSlash": {
    "zh-CN": "↑↓ 选择 · Enter 插入 · Esc 关闭",
    "en-US": "↑↓ to choose · Enter to insert · Esc to close",
  },
  "session.input.staleConfirm": {
    "zh-CN": "{count} 个上下文元素已过期（页面已刷新），仍要发送吗？",
    "en-US": "{count} context elements are stale (page refreshed). Send anyway?",
  },
  "session.input.staleConfirm.send": {
    "zh-CN": "仍要发送",
    "en-US": "Send anyway",
  },
  "session.input.staleConfirm.remove": {
    "zh-CN": "移除过期元素",
    "en-US": "Remove stale elements",
  },
  "session.input.hintTitle": {
    "zh-CN": "仅元数据提示，不阻止发送",
    "en-US": "Metadata hint only — does not block sending",
  },

  "session.reasoning.label": { "zh-CN": "思考过程", "en-US": "Thinking" },
  "session.reasoning.thinking": { "zh-CN": "思考中", "en-US": "Thinking…" },
  "session.reasoning.thinkingMore": {
    "zh-CN": "思考中…",
    "en-US": "Thinking…",
  },
  "session.reasoning.words": {
    "zh-CN": "{count} 词",
    "en-US": "{count} words",
  },

  "session.fileEdits.one": {
    "zh-CN": "已编辑 {count} 个文件",
    "en-US": "Edited {count} file",
  },
  "session.fileEdits.many": {
    "zh-CN": "本轮检测到 {count} 个文件改动",
    "en-US": "Detected changes to {count} files this turn",
  },
  "session.fileEdits.agent": {
    "zh-CN": "已确认 {count} 个文件的工具改动",
    "en-US": "Confirmed tool edits to {count} files",
  },
  "session.fileEdits.incompleteTitle": {
    "zh-CN": "本轮文件改动未能完整统计",
    "en-US": "File changes could not be fully counted this turn",
  },
  "session.fileEdits.partialHint": {
    "zh-CN":
      "完整快照不可用；仅列出成功的文件工具调用，命令或脚本改动可能遗漏，行数为工具记录估算。",
    "en-US":
      "Full snapshots are unavailable. Only successful file tool calls are listed; command or script changes may be missing, and line counts are estimates from tool records.",
  },
  "session.fileEdits.overlapHint": {
    "zh-CN": "同一工作区有并发任务，无法准确区分改动归属；仅列出已确认的工具改动，行数为估算。",
    "en-US":
      "Concurrent tasks in this workspace make attribution uncertain. Only confirmed tool edits are listed, with estimated line counts.",
  },
  "session.fileEdits.baselineHint": {
    "zh-CN":
      "未能在工具执行前记录完整基线；仅列出已确认的工具改动，命令或脚本改动可能遗漏，行数为估算。",
    "en-US":
      "A full baseline was not captured before tools ran. Only confirmed tool edits are listed; command or script changes may be missing, and line counts are estimates.",
  },
  "session.fileEdits.breakdown": {
    "zh-CN": "新增 {added} · 修改 {modified} · 删除 {deleted}",
    "en-US": "{added} added · {modified} modified · {deleted} deleted",
  },
  "session.fileEdits.added": { "zh-CN": "新增", "en-US": "Added" },
  "session.fileEdits.modified": { "zh-CN": "修改", "en-US": "Modified" },
  "session.fileEdits.deleted": { "zh-CN": "删除", "en-US": "Deleted" },
  "session.fileEdits.aria": {
    "zh-CN": "本轮文件编辑汇总",
    "en-US": "Files edited this turn",
  },
  "session.fileEdits.showMore": {
    "zh-CN": "再显示 {count} 个文件",
    "en-US": "Show {count} more files",
  },
  "session.fileEdits.collapse": {
    "zh-CN": "收起文件列表",
    "en-US": "Collapse file list",
  },
  "session.fileEdits.sameAsUndo": {
    "zh-CN": "与撤销范围一致",
    "en-US": "Matches undo scope",
  },
  "session.fileEdits.undo": { "zh-CN": "撤销", "en-US": "Undo" },
  "session.fileEdits.undoing": { "zh-CN": "撤销中…", "en-US": "Undoing…" },
  "session.fileEdits.review": { "zh-CN": "审阅", "en-US": "Review" },
  "session.fileEdits.openReviewTitle": {
    "zh-CN": "{path}（点击在审阅中查看改动 · Ctrl+点击系统打开）",
    "en-US": "{path} (click to see the change in Review · Ctrl+click to open with system)",
  },

  "session.tool.batchRead": {
    "zh-CN": "已读取 {count} 个文件",
    "en-US": "Read {count} files",
  },
  "session.tool.batchSearch": {
    "zh-CN": "已搜索 {count} 次",
    "en-US": "Searched {count} times",
  },
  "session.tool.batchEdit": {
    "zh-CN": "已编辑 {count} 处",
    "en-US": "Edited {count} places",
  },
  "session.tool.batchMore": {
    "zh-CN": "另有 {count} 项操作",
    "en-US": "{count} more actions",
  },
  "session.tool.result": { "zh-CN": "结果", "en-US": "Result" },
  "session.tool.output": { "zh-CN": "输出", "en-US": "Output" },
  "session.tool.args": { "zh-CN": "参数", "en-US": "Arguments" },
  "session.tool.errorLabel": { "zh-CN": "错误", "en-US": "Error" },
  "session.tool.running": { "zh-CN": "运行中", "en-US": "Running" },
  "session.tool.runningEllipsis": { "zh-CN": "运行中…", "en-US": "Running…" },
  "session.tool.executing": { "zh-CN": "执行中", "en-US": "Running" },
  "session.tool.pending": { "zh-CN": "等待中", "en-US": "Pending" },
  "session.tool.waitingResult": {
    "zh-CN": "等待结果…",
    "en-US": "Waiting for result…",
  },
  "session.tool.failed": { "zh-CN": "失败", "en-US": "Failed" },
  "session.tool.interrupted": { "zh-CN": "已中断", "en-US": "Interrupted" },
  "session.tool.success": { "zh-CN": "成功", "en-US": "OK" },
  "session.tool.read": { "zh-CN": "读取", "en-US": "Read" },
  "session.tool.write": { "zh-CN": "写入", "en-US": "Write" },
  "session.tool.edit": { "zh-CN": "编辑", "en-US": "Edit" },
  "session.tool.bash": { "zh-CN": "命令", "en-US": "Command" },
  "session.tool.search": { "zh-CN": "搜索", "en-US": "Search" },
  "session.tool.view": { "zh-CN": "视图", "en-US": "View" },
  "session.tool.change": { "zh-CN": "变更", "en-US": "Change" },
  "session.tool.tool": { "zh-CN": "工具", "en-US": "Tool" },
  "session.tool.mcp": { "zh-CN": "调用", "en-US": "Call" },
  "session.tool.past.read": { "zh-CN": "已读取", "en-US": "Read" },
  "session.tool.past.write": { "zh-CN": "已写入", "en-US": "Wrote" },
  "session.tool.past.edit": { "zh-CN": "已编辑", "en-US": "Edited" },
  "session.tool.past.terminal": {
    "zh-CN": "已执行命令",
    "en-US": "Ran command",
  },
  // pi-bash-jobs 的两个作业工具（docs/design/129 §8.2）：归 terminal 计数，行文案各说各的
  "session.tool.past.jobInspect": {
    "zh-CN": "已读取作业输出",
    "en-US": "Read job output",
  },
  "session.tool.past.jobStop": {
    "zh-CN": "已停止作业",
    "en-US": "Stopped job",
  },
  // pi-bash-jobs 转后台（docs/design/129 P2）：行内徽标 + 结果卡 pill。
  // pill 用时态中立的「转入」——回执是历史事实，作业结束后回看历史不能读成假话
  "session.tool.bgBadge": {
    "zh-CN": "后台 {id}",
    "en-US": "bg {id}",
  },
  "session.tool.bgRunning": {
    "zh-CN": "作业 {id} 转入后台运行",
    "en-US": "Job {id} moved to the background",
  },
  "session.tool.past.search": { "zh-CN": "已搜索", "en-US": "Searched" },
  "session.tool.past.diff": {
    "zh-CN": "已查看变更",
    "en-US": "Viewed changes",
  },
  "session.tool.past.generic": { "zh-CN": "已调用", "en-US": "Called" },
  "session.tool.past.mcp": { "zh-CN": "已调用", "en-US": "Called" },
  "session.tool.past.run": { "zh-CN": "已运行", "en-US": "Ran" },
  "session.tool.past.view": { "zh-CN": "已查看", "en-US": "Viewed" },
  "session.tool.kindFailed": {
    "zh-CN": "{kind}失败",
    "en-US": "{kind} failed",
  },
  "session.tool.notExecuted": {
    "zh-CN": "未执行 · {kind}",
    "en-US": "Not run · {kind}",
  },
  "session.tool.hits": { "zh-CN": "{count} 处命中", "en-US": "{count} hits" },
  "session.tool.lineFrom": { "zh-CN": "L{line}起", "en-US": "From L{line}" },
  "session.tool.unit.files": { "zh-CN": "个文件", "en-US": "files" },
  "session.tool.unit.times": { "zh-CN": "次", "en-US": "times" },
  "session.tool.unit.commands": { "zh-CN": "条命令", "en-US": "commands" },
  "session.tool.errors": {
    "zh-CN": "{count} 次失败",
    "en-US": "{count} failed",
  },
  // 活动组聚合头（AssistantMessage 两层折叠）：工具段末尾追加的思考次数
  "session.activity.thinkingCount": {
    "zh-CN": "思考 {count} 次",
    "en-US": "Thought {count} times",
  },
  "session.tool.readFailed": { "zh-CN": "读取失败", "en-US": "Read failed" },
  "session.tool.writeFailed": { "zh-CN": "写入失败", "en-US": "Write failed" },
  "session.tool.editFailed": { "zh-CN": "修改失败", "en-US": "Edit failed" },
  "session.tool.truncated": { "zh-CN": "已截断", "en-US": "Truncated" },
  "session.tool.noDiff": {
    "zh-CN": "暂无可展示的变更内容",
    "en-US": "No changes to show",
  },
  "session.tool.unparsableDiff": {
    "zh-CN": "无法解析 diff 内容",
    "en-US": "Could not parse the diff",
  },
  "session.tool.expandHunks": {
    "zh-CN": "展开其余 {count} 个 hunk",
    "en-US": "Show {count} more hunks",
  },
  "session.tool.collapseHunks": {
    "zh-CN": "收起 hunk",
    "en-US": "Collapse hunks",
  },
  "session.tool.streamingOutput": {
    "zh-CN": "正在输出…",
    "en-US": "Streaming output…",
  },
  "session.tool.noOutput": { "zh-CN": "（无输出）", "en-US": "(no output)" },
  "session.tool.expandAll": { "zh-CN": "展开全文", "en-US": "Expand all" },
  "session.tool.noHits": { "zh-CN": "无命中", "en-US": "No hits" },
  "session.tool.moreHits": {
    "zh-CN": "还有 {count} 处未展开",
    "en-US": "{count} more hits",
  },
  "session.tool.resultsTruncated": {
    "zh-CN": "结果已截断",
    "en-US": "Results truncated",
  },

  "session.error.llm": {
    "zh-CN": "模型调用失败",
    "en-US": "Model call failed",
  },
  "session.error.process": {
    "zh-CN": "会话进程异常",
    "en-US": "Session process error",
  },
  "session.error.compact": {
    "zh-CN": "压缩历史失败",
    "en-US": "Failed to compact history",
  },

  "session.scrollToBottom": {
    "zh-CN": "回到底部",
    "en-US": "Scroll to bottom",
  },
  "session.scrollToBottom.title": {
    "zh-CN": "跳到最新 (Ctrl+End)",
    "en-US": "Jump to latest (Ctrl+End)",
  },
  "session.scrollToBottom.aria": {
    "zh-CN": "跳到最新{suffix}",
    "en-US": "Jump to latest{suffix}",
  },
  "session.scrollToBottom.ariaSuffix": {
    "zh-CN": "，{label}",
    "en-US": ", {label}",
  },
  "session.unread.entries": {
    "zh-CN": "新 {count} 条",
    "en-US": "{count} new",
  },
  "session.unread.lines": { "zh-CN": "+{count} 行", "en-US": "+{count} lines" },

  "session.rail.label": {
    "zh-CN": "对话问题导航",
    "en-US": "Conversation question navigation",
  },
  "session.rail.jumpTo": {
    "zh-CN": "跳转到第 {index} 条问题",
    "en-US": "Jump to question {index}",
  },

  "session.copyMessage": { "zh-CN": "复制", "en-US": "Copy" },
  "session.copyMessage.title": { "zh-CN": "复制消息", "en-US": "Copy message" },
  /* 长用户消息折叠（docs/design/144） */
  "session.expandMessage": { "zh-CN": "展开全文", "en-US": "Show full message" },
  "session.collapseMessage": { "zh-CN": "收起", "en-US": "Collapse" },
  "session.copyMarkdown": { "zh-CN": "复制 Markdown", "en-US": "Copy Markdown" },
  "session.copyPlainText": { "zh-CN": "复制为纯文本", "en-US": "Copy as plain text" },
  "session.quoteMessage": {
    "zh-CN": "添加到对话栏",
    "en-US": "Add to composer",
  },
  "session.resend": { "zh-CN": "重新发送", "en-US": "Resend" },
  "session.resend.title": {
    "zh-CN": "重新发送这条消息",
    "en-US": "Resend this message",
  },
  "session.retry": { "zh-CN": "重试", "en-US": "Retry" },
  "session.retryLastMessage": {
    "zh-CN": "重试上一条消息",
    "en-US": "Retry the last message",
  },
  "session.planMode": { "zh-CN": "计划模式", "en-US": "Plan mode" },

  "session.rollback": {
    "zh-CN": "撤销本轮修改",
    "en-US": "Undo this turn's edits",
  },
  "session.rollback.title": {
    "zh-CN": "撤销本轮文件修改",
    "en-US": "Undo this turn's file edits",
  },
  "session.rollback.confirm": { "zh-CN": "撤销", "en-US": "Undo" },
  "session.review": { "zh-CN": "审阅修改", "en-US": "Review changes" },
  "session.review.openDiff": { "zh-CN": "打开 Diff", "en-US": "Open diff" },
  "session.review.openIn": {
    "zh-CN": "在审查面板打开",
    "en-US": "Open in review panel",
  },
  "session.review.noChanges": {
    "zh-CN": "审查面板暂无变更",
    "en-US": "No changes in the review panel",
  },
  "session.review.fileNotFound": {
    "zh-CN": "审查面板中未找到该文件（可能已提交或不在当前仓库）",
    "en-US": "File not found in the review panel (may be committed or outside this repo)",
  },

  "session.copyCode": { "zh-CN": "复制代码", "en-US": "Copy code" },
  "session.coldStart": {
    "zh-CN": "正在启动会话…首次可能稍慢",
    "en-US": "Starting session… first launch may be slower",
  },
  "session.coldStart.process": {
    "zh-CN": "pi 进程启动中…",
    "en-US": "Starting pi process…",
  },
  "session.firstToken": {
    "zh-CN": "等待模型响应",
    "en-US": "Awaiting response",
  },
  "session.a11y.assistantReplying": {
    "zh-CN": "AI 正在回复",
    "en-US": "Assistant is replying",
  },
  "session.a11y.replyEnded": {
    "zh-CN": "回复已结束",
    "en-US": "Reply finished",
  },

  "session.snapshot.title": {
    "zh-CN": "刷新并截图",
    "en-US": "Refresh and capture",
  },
  "session.snapshot.alt": {
    "zh-CN": "视口截图",
    "en-US": "Viewport screenshot",
  },

  "session.header.renameAria": {
    "zh-CN": "重命名会话：{title}",
    "en-US": "Rename session: {title}",
  },
  "session.header.titleHint": {
    "zh-CN": "{title}（双击重命名）",
    "en-US": "{title} (double-click to rename)",
  },
  "session.header.moreActions": {
    "zh-CN": "更多操作",
    "en-US": "More actions",
  },
  "session.header.moreActionsAria": {
    "zh-CN": "更多操作：{title}",
    "en-US": "More actions: {title}",
  },
  "session.header.copyPath": { "zh-CN": "复制路径", "en-US": "Copy path" },
  "session.header.pin": { "zh-CN": "置顶", "en-US": "Pin" },
  "session.header.unpin": { "zh-CN": "取消置顶", "en-US": "Unpin" },
  "session.header.deleteTask": { "zh-CN": "删除任务", "en-US": "Delete task" },

  "session.chip.stale": { "zh-CN": "过期", "en-US": "Stale" },
  "session.chip.remove": { "zh-CN": "移除", "en-US": "Remove" },
  "session.chip.removeItem": {
    "zh-CN": "移除 {name}",
    "en-US": "Remove {name}",
  },
  "session.chip.screenshot": { "zh-CN": "截图", "en-US": "Screenshot" },

  "session.image.attachment": {
    "zh-CN": "附件图片",
    "en-US": "Attached image",
  },
  "session.image.clipboard": {
    "zh-CN": "剪贴板图片",
    "en-US": "Clipboard image",
  },
  "session.image.preview": {
    "zh-CN": "预览 {name}",
    "en-US": "Preview {name}",
  },
  "session.image.save": { "zh-CN": "保存图片", "en-US": "Save image" },
  "session.image.previous": { "zh-CN": "上一张图片", "en-US": "Previous image" },
  "session.image.next": { "zh-CN": "下一张图片", "en-US": "Next image" },
  "session.image.inline": { "zh-CN": "正文图片", "en-US": "Inline image" },
  "session.image.saved": {
    "zh-CN": "已保存到「下载」：{name}",
    "en-US": "Saved to Downloads: {name}",
  },
  "session.image.revealFolder": { "zh-CN": "打开下载文件夹", "en-US": "Open Downloads" },
  "session.image.saveFailed": {
    "zh-CN": "保存失败：{error}",
    "en-US": "Save failed: {error}",
  },

  "session.file.attachment": { "zh-CN": "附件文件", "en-US": "Attached file" },
  "session.file.noPath": {
    "zh-CN": "无法获取该文件的本地路径（可能不是磁盘文件），已跳过",
    "en-US": "Could not read a local path for this file (not a disk file?); skipped",
  },
  "session.input.maxFiles": {
    "zh-CN": "最多附带 {count} 个文件",
    "en-US": "Attach at most {count} files",
  },

  "session.element.detail": { "zh-CN": "元素详情", "en-US": "Element details" },
  "session.element.text": { "zh-CN": "文本", "en-US": "Text" },
  "session.element.a11y": { "zh-CN": "无障碍", "en-US": "Accessibility" },
  "session.element.source": { "zh-CN": "来源", "en-US": "Source" },
  "session.element.size": { "zh-CN": "尺寸", "en-US": "Size" },
  "session.element.styles": { "zh-CN": "样式", "en-US": "Styles" },
  "session.element.viewport": {
    "zh-CN": "{width}×{height}（视口 {vw}×{vh}）",
    "en-US": "{width}×{height} (viewport {vw}×{vh})",
  },
  "session.element.screenshot": {
    "zh-CN": "元素截图",
    "en-US": "Element screenshot",
  },

  "session.access.full": { "zh-CN": "完全访问", "en-US": "Full access" },
  "session.access.selectedForSend": {
    "zh-CN": "已选择{title}，发送时应用",
    "en-US": "Selected {title}; applies when you send",
  },
  "session.access.applyOnSend": {
    "zh-CN": "发送消息时应用",
    "en-US": "Applies when you send a message",
  },
  "session.access.notConfirmed": {
    "zh-CN": "访问模式未确认，消息尚未发送",
    "en-US": "Access mode was not confirmed. The message has not been sent.",
  },
  "session.access.planDetail": {
    "zh-CN": "只读，已禁用编辑和写入工具",
    "en-US": "Read-only. Edit and write tools are disabled.",
  },
  "session.access.fullDesc": {
    "zh-CN": "pi 默认运行方式",
    "en-US": "pi's default run mode",
  },
  "session.access.notConnected": {
    "zh-CN": "未连接 · 点击启用",
    "en-US": "Not connected · Click to enable",
  },
  "session.access.starting": {
    "zh-CN": "正在启动 / 连接扩展…",
    "en-US": "Starting / connecting extension…",
  },
  "session.access.activateFailed": {
    "zh-CN": "激活失败，点击重试",
    "en-US": "Activation failed — click to retry",
  },
  "session.access.suspended": {
    "zh-CN": "已暂停 · 点击恢复",
    "en-US": "Paused · Click to resume",
  },
  "session.access.switching": { "zh-CN": "切换中…", "en-US": "Switching…" },
  "session.access.waitUntilIdle": {
    "zh-CN": "pi 回复结束后再切换",
    "en-US": "Wait until pi finishes before switching",
  },

  "session.model.switch": { "zh-CN": "切换模型", "en-US": "Switch model" },
  "session.model.select": { "zh-CN": "选择模型", "en-US": "Select model" },
  "session.model.current": { "zh-CN": "当前", "en-US": "Current" },
  "session.model.loading": {
    "zh-CN": "正在探测可用模型…",
    "en-US": "Detecting available models…",
  },
  "session.diagnostic.models": {
    "zh-CN": "请检查 models.json 和已激活的凭据。{detail}",
    "en-US": "Check models.json and the active credential. {detail}",
  },
  "session.diagnostic.probeFailed": {
    "zh-CN": "无法读取可用模型列表。",
    "en-US": "Could not load the available models.",
  },
  "session.diagnostic.probeTimeout": {
    "zh-CN": "探测可用模型超时。",
    "en-US": "The check for available models timed out.",
  },
  "session.diagnostic.probeExit": {
    "zh-CN": "pi 模型探测进程提前退出（退出码 {code}）。",
    "en-US": "The pi model check exited early (code {code}).",
  },
  "session.diagnostic.extensionError": {
    "zh-CN": "扩展 {name}（{event}）出错：{summary}",
    "en-US": "Extension {name} ({event}) failed: {summary}",
  },
  "session.model.empty": {
    "zh-CN": "暂无可用模型，请检查激活凭据",
    "en-US": "No models available — check active credentials",
  },
  "session.model.savedDefault": {
    "zh-CN": "已保存默认模型：{label}（新会话生效）",
    "en-US": "Saved default model: {label} (applies to new sessions)",
  },
  "session.model.switched": {
    "zh-CN": "已切换模型：{label}",
    "en-US": "Switched model: {label}",
  },
  "session.model.switchFailed": {
    "zh-CN": "模型切换失败",
    "en-US": "Failed to switch model",
  },

  "session.run.autoRetry": {
    "zh-CN": "自动重试 {attempt}/{max}",
    "en-US": "Auto retry {attempt}/{max}",
  },
  "session.run.retryFailed": {
    "zh-CN": "重试 {count} 次后失败",
    "en-US": "Failed after {count} retries",
  },
  "session.run.elapsedTitle": {
    "zh-CN": "本轮用时",
    "en-US": "Time this turn",
  },
  "session.run.usageInput": {
    "zh-CN": "输入 {value}",
    "en-US": "Input {value}",
  },
  "session.run.usageOutput": {
    "zh-CN": "输出 {value}",
    "en-US": "Output {value}",
  },
  "session.run.usageCacheRead": {
    "zh-CN": "缓存读 {value}",
    "en-US": "Cache read {value}",
  },
  "session.run.usageCacheWrite": {
    "zh-CN": "缓存写 {value}",
    "en-US": "Cache write {value}",
  },
  "session.run.usageCost": { "zh-CN": "费用 {value}", "en-US": "Cost {value}" },

  "session.git.branch": { "zh-CN": "分支", "en-US": "Branch" },
  "session.git.branches": { "zh-CN": "分支", "en-US": "Branches" },
  "session.git.search": { "zh-CN": "搜索分支", "en-US": "Search branches" },
  "session.git.empty": { "zh-CN": "暂无分支", "en-US": "No branches" },
  "session.git.dirty": {
    "zh-CN": "未提交的更改：{count} 个文件",
    "en-US": "Uncommitted changes: {count} files",
  },
  "session.git.newBranchName": {
    "zh-CN": "新分支名",
    "en-US": "New branch name",
  },
  "session.git.create": { "zh-CN": "创建", "en-US": "Create" },
  "session.git.createCheckout": {
    "zh-CN": "创建并检出新分支…",
    "en-US": "Create and check out a new branch…",
  },
  "session.git.graph": { "zh-CN": "Git 图谱", "en-US": "Git graph" },

  "session.workspace.select": {
    "zh-CN": "选择工作区",
    "en-US": "Select workspace",
  },
  "session.workspace.search": {
    "zh-CN": "搜索工作区",
    "en-US": "Search workspaces",
  },
  "session.workspace.empty": {
    "zh-CN": "暂无匹配的工作区",
    "en-US": "No matching workspaces",
  },
  "session.workspace.openFolder": {
    "zh-CN": "打开文件夹",
    "en-US": "Open folder",
  },
  // 会话 header 工作区按钮：左段执行默认打开，右段菜单选打开方式（勾选记住默认）
  "session.workspace.openWorkdir": {
    "zh-CN": "打开工作目录",
    "en-US": "Open working directory",
  },
  "session.workspace.openWith": {
    "zh-CN": "选择打开方式",
    "en-US": "Choose how to open",
  },
  "session.workspace.openInExplorer": {
    "zh-CN": "资源管理器",
    "en-US": "File Explorer",
  },
  "session.workspace.openInVsCode": {
    "zh-CN": "VS Code",
    "en-US": "VS Code",
  },
  "session.workspace.openFailed": {
    "zh-CN": "打开失败",
    "en-US": "Failed to open",
  },
  "session.workspace.openTargetSaveFailed": {
    "zh-CN": "已打开，但未能保存默认打开方式",
    "en-US": "Opened successfully, but the default opening app could not be saved",
  },
  "session.workspace.pathUnavailable": {
    "zh-CN": "路径不存在或已被移动",
    "en-US": "The path does not exist or has been moved",
  },
  "session.workspace.notDirectory": {
    "zh-CN": "工作目录不是文件夹",
    "en-US": "The working directory is not a folder",
  },
  "session.workspace.vsCodeNotFound": {
    "zh-CN": "未检测到 VS Code，请确认已安装并在安装时勾选了「添加到 PATH」",
    "en-US": "VS Code was not found. Make sure it is installed with Add to PATH enabled",
  },
  "session.workspace.vsCodeLaunchFailed": {
    "zh-CN": "无法启动 VS Code，请检查安装是否正常",
    "en-US": "Could not start VS Code. Check that it is installed correctly",
  },
  "session.workspace.remote": {
    "zh-CN": "远程连接",
    "en-US": "Remote connection",
  },
  "session.workspace.none": {
    "zh-CN": "不在项目中工作",
    "en-US": "Work outside a project",
  },

  "session.fileLink.openFailed": {
    "zh-CN": "系统打开失败",
    "en-US": "Failed to open with the system",
  },
  "session.fileLink.title": {
    "zh-CN": "{path}（点击在侧栏预览 · Ctrl+点击系统打开）",
    "en-US": "{path} (click to preview in sidebar · Ctrl+click to open with system)",
  },
  "session.fileMention.open": {
    "zh-CN": "打开 {path}",
    "en-US": "Open {path}",
  },

  "session.piState.running": { "zh-CN": "运行中", "en-US": "Running" },
  "session.piState.completed": { "zh-CN": "已完成", "en-US": "Completed" },
  "session.piState.failed": { "zh-CN": "失败", "en-US": "Failed" },
  "session.piState.interrupted": { "zh-CN": "已中断", "en-US": "Interrupted" },

  "session.export.saveTitle": { "zh-CN": "导出会话记录", "en-US": "Export session record" },
  "session.export.defaultName": { "zh-CN": "会话记录", "en-US": "Session record" },
  "session.export.done": { "zh-CN": "记录已导出", "en-US": "Record exported" },
  "session.export.metaFile": { "zh-CN": "会话文件", "en-US": "Session file" },
  "session.export.metaStarted": { "zh-CN": "开始时间", "en-US": "Started" },
  "session.export.metaExported": { "zh-CN": "导出时间", "en-US": "Exported" },
  "session.export.roleUser": { "zh-CN": "用户", "en-US": "User" },
  "session.export.roleAssistant": { "zh-CN": "助手", "en-US": "Assistant" },
  "session.export.thinking": { "zh-CN": "思考过程", "en-US": "Reasoning" },
  "session.export.toolCall": { "zh-CN": "工具调用", "en-US": "Tool call" },
  "session.export.toolError": { "zh-CN": "工具失败", "en-US": "Tool failed" },
  "session.export.image": { "zh-CN": "图片附件", "en-US": "Image attachment" },
  "session.export.truncated": {
    "zh-CN": "会话过长，导出仅包含最近的部分消息。",
    "en-US": "The conversation is long; only recent messages are included.",
  },
});
