import { defineMessages } from "../types";

export const settingsMessages = defineMessages({
  "settings.title": { "zh-CN": "设置", "en-US": "Settings" },
  "settings.profile.unreadable": {
    "zh-CN": "无法读取 PiDesk 设置。原文件已保留。",
    "en-US": "PiDesk could not read your settings. The original file is unchanged.",
  },
  "settings.profile.preserve": {
    "zh-CN":
      "请检查 {dir} 中的 settings.json 文件和读取权限后重试。如果继续，本次将使用默认设置，不会保存对这些设置的更改。",
    "en-US":
      "Check settings.json in {dir} and its read permissions, then retry. If you continue, PiDesk will use the defaults for this session and will not save changes to these settings.",
  },
  "settings.profile.continue": { "zh-CN": "临时使用默认设置", "en-US": "Use defaults for now" },
  "settings.schedule.unreadable": {
    "zh-CN": "无法读取定时任务。请检查 scheduled-tasks.json 文件和读取权限后重启 PiDesk。",
    "en-US":
      "Could not load scheduled tasks. Check scheduled-tasks.json and its read permissions, then restart PiDesk.",
  },
  "settings.modelRegistry.unreadable": {
    "zh-CN": "无法读取模型凭据。请检查 credentials.json 文件和读取权限后重试。",
    "en-US":
      "Could not load model credentials. Check credentials.json and its read permissions, then retry.",
  },
  "settings.close": { "zh-CN": "关闭设置", "en-US": "Close settings" },
  "settings.searchPlaceholder": {
    "zh-CN": "搜索设置",
    "en-US": "Search settings",
  },
  "settings.navLabel": { "zh-CN": "设置分类", "en-US": "Settings categories" },
  "settings.navEmpty": {
    "zh-CN": "无匹配设置项",
    "en-US": "No matching settings",
  },

  "settings.liveSessions.description": {
    "zh-CN": "显示本应用当前存活的全部会话进程，包括后台会话和预热会话。每 5 秒自动刷新。",
    "en-US":
      "All live session processes in this app, including background and prewarmed sessions. Refreshes every 5 seconds.",
  },
  "settings.liveSessions.error": {
    "zh-CN": "刷新失败，列表可能已过期：{error}",
    "en-US": "Refresh failed; the list may be out of date: {error}",
  },
  "settings.liveSessions.prefetch": { "zh-CN": "预热会话", "en-US": "Prewarmed session" },
  "settings.liveSessions.pid": { "zh-CN": "进程 PID", "en-US": "Process PID" },
  "settings.liveSessions.source": { "zh-CN": "启动来源", "en-US": "Started by" },
  "settings.liveSessions.lastActivity": { "zh-CN": "最近活动", "en-US": "Last activity" },
  "settings.liveSessions.ago": { "zh-CN": "{time} 前", "en-US": "{time} ago" },
  "settings.liveSessions.cwd": { "zh-CN": "工作目录", "en-US": "Working directory" },
  "settings.liveSessions.id": { "zh-CN": "会话 ID", "en-US": "Session ID" },
  "settings.liveSessions.file": { "zh-CN": "会话文件", "en-US": "Session file" },
  "settings.liveSessions.noFile": {
    "zh-CN": "尚未关联会话文件",
    "en-US": "No session file associated yet",
  },
  "settings.liveSessions.activityHint": {
    "zh-CN":
      "最近活动包含会话执行和用户查看；它不是自动关闭倒计时，后台作业等保护条件仍可能阻止回收。查看此列表不会延长其他会话的闲置期限。结束进程请使用侧栏会话菜单。",
    "en-US":
      "Activity includes session work and viewing. This is not a shutdown countdown: background jobs and other protections may prevent reclamation. Viewing this list does not extend other sessions' idle time. Use the sidebar session menu to end a process.",
  },
  "settings.liveSessions.state.cold": { "zh-CN": "未就绪", "en-US": "Not ready" },
  "settings.liveSessions.state.starting": { "zh-CN": "启动中", "en-US": "Starting" },
  "settings.liveSessions.state.ready": { "zh-CN": "已就绪", "en-US": "Ready" },
  "settings.liveSessions.state.idle": { "zh-CN": "空闲", "en-US": "Idle" },
  "settings.liveSessions.state.busy": { "zh-CN": "运行中", "en-US": "Running" },
  "settings.liveSessions.state.stopping": { "zh-CN": "结束中", "en-US": "Stopping" },
  "settings.liveSessions.state.failed": { "zh-CN": "异常", "en-US": "Failed" },
  "settings.liveSessions.source.send": { "zh-CN": "发送消息", "en-US": "Message" },
  "settings.liveSessions.source.view-action": { "zh-CN": "扩展界面", "en-US": "Extension view" },
  "settings.liveSessions.source.slash-command": { "zh-CN": "斜杠命令", "en-US": "Slash command" },
  "settings.liveSessions.source.manual": { "zh-CN": "手动启动", "en-US": "Manual" },
  "settings.liveSessions.source.speculative-prefetch": {
    "zh-CN": "历史会话预热",
    "en-US": "History prewarm",
  },
  "settings.liveSessions.source.new-chat-prefetch": {
    "zh-CN": "新会话预热",
    "en-US": "New session prewarm",
  },
  "settings.liveSessions.source.scheduled": { "zh-CN": "定时任务", "en-US": "Scheduled task" },

  "settings.section.general": { "zh-CN": "常规", "en-US": "General" },
  "settings.section.profile": { "zh-CN": "个人资料", "en-US": "Profile" },
  "settings.section.usage": {
    "zh-CN": "用量统计",
    "en-US": "Usage",
  },
  "settings.section.appearance": { "zh-CN": "外观", "en-US": "Appearance" },
  "settings.section.config": { "zh-CN": "配置", "en-US": "Configuration" },
  "settings.section.models": { "zh-CN": "模型", "en-US": "Models" },
  "settings.section.personalization": {
    "zh-CN": "个性化",
    "en-US": "Personalization",
  },
  "settings.section.shortcuts": {
    "zh-CN": "键盘快捷键",
    "en-US": "Keyboard shortcuts",
  },
  "settings.section.notifications": {
    "zh-CN": "通知",
    "en-US": "Notifications",
  },
  "settings.section.environment": { "zh-CN": "环境", "en-US": "Environment" },
  "settings.section.projects": { "zh-CN": "项目", "en-US": "Projects" },
  "settings.section.scheduled": {
    "zh-CN": "定时任务",
    "en-US": "Scheduled tasks",
  },
  "settings.section.liveSessions": {
    "zh-CN": "存活会话",
    "en-US": "Live sessions",
  },
  "settings.section.extensions": {
    "zh-CN": "来自扩展",
    "en-US": "From extensions",
  },
  "settings.section.archived": {
    "zh-CN": "已归档对话",
    "en-US": "Archived chats",
  },
  "settings.section.about": { "zh-CN": "应用更新", "en-US": "App updates" },

  "settings.navGroup.personal": { "zh-CN": "个人", "en-US": "Personal" },
  "settings.navGroup.coding": { "zh-CN": "编码", "en-US": "Coding" },
  "settings.navGroup.extensions": { "zh-CN": "扩展", "en-US": "Extensions" },
  "settings.navGroup.archived": { "zh-CN": "已归档", "en-US": "Archived" },
  "settings.navGroup.about": { "zh-CN": "关于", "en-US": "About" },

  "settings.placeholder.profile.title": {
    "zh-CN": "个人资料",
    "en-US": "Profile",
  },
  "settings.placeholder.profile.description": {
    "zh-CN": "账号与个人资料管理将在后续版本提供。",
    "en-US": "Account and profile management will arrive in a later release.",
  },

  "settings.profile.identity": {
    "zh-CN": "GitHub 账号",
    "en-US": "GitHub account",
  },
  "settings.profile.signInLabel": {
    "zh-CN": "登录 GitHub",
    "en-US": "Sign in with GitHub",
  },
  "settings.profile.signInDescription": {
    "zh-CN": "使用 GitHub Device Flow 登录，用于展示身份，并把界面偏好同步到你的 Secret Gist。",
    "en-US":
      "Sign in with GitHub Device Flow to show your identity and sync UI preferences to your secret gist.",
  },
  "settings.profile.signIn": {
    "zh-CN": "使用 GitHub 登录",
    "en-US": "Sign in with GitHub",
  },
  "settings.profile.logout": {
    "zh-CN": "退出登录",
    "en-US": "Sign out",
  },
  "settings.profile.signedIn": {
    "zh-CN": "已登录 GitHub",
    "en-US": "Signed in to GitHub",
  },
  "settings.profile.loginSuccess": {
    "zh-CN": "已登录 GitHub。",
    "en-US": "Signed in to GitHub.",
  },
  "settings.profile.autoSyncDone": {
    "zh-CN": "已登录，并自动应用云端 {count} 项偏好。",
    "en-US": "Signed in and applied {count} cloud preferences.",
  },
  "settings.profile.loginFailed": {
    "zh-CN": "登录未完成。",
    "en-US": "Sign-in did not complete.",
  },
  "settings.profile.deviceWaiting": {
    "zh-CN": "在浏览器中完成授权",
    "en-US": "Finish authorization in the browser",
  },
  "settings.profile.deviceHint": {
    "zh-CN": "打开授权页后输入下面的验证码；期间可关闭本窗口，授权完成会自动更新。",
    "en-US":
      "Open the verification page and enter the code below. You may close this dialog; it updates when authorized.",
  },
  "settings.profile.deviceExpiry": {
    "zh-CN": "验证码剩余 {seconds} 秒",
    "en-US": "Code expires in {seconds}s",
  },
  "settings.profile.copyCode": {
    "zh-CN": "复制验证码",
    "en-US": "Copy code",
  },
  "settings.profile.copyFailed": {
    "zh-CN": "复制失败，请手动选择验证码。",
    "en-US": "Copy failed; select the code manually.",
  },
  "settings.profile.openVerify": {
    "zh-CN": "打开授权页",
    "en-US": "Open verification page",
  },
  "settings.profile.cancel": { "zh-CN": "取消", "en-US": "Cancel" },
  "settings.profile.sync": {
    "zh-CN": "设置同步",
    "en-US": "Settings sync",
  },
  "settings.profile.syncHint": {
    "zh-CN":
      "只同步界面偏好（主题、语言、字体、思考动画、通知、快捷键等）。项目路径、pi 路径、会话记录等本机数据不会上传。",
    "en-US":
      "Only UI preferences (theme, language, fonts, thinking animation, notifications, shortcuts) are synced. Machine-local paths and sessions are never uploaded.",
  },
  "settings.profile.syncPush": {
    "zh-CN": "上传到 GitHub",
    "en-US": "Upload to GitHub",
  },
  "settings.profile.syncPushHint": {
    "zh-CN": "以本机当前偏好覆盖云端 Secret Gist。",
    "en-US": "Overwrite the secret gist with this device's preferences.",
  },
  "settings.profile.syncPull": {
    "zh-CN": "从 GitHub 下载",
    "en-US": "Download from GitHub",
  },
  "settings.profile.syncPullHint": {
    "zh-CN": "用云端偏好覆盖本机界面设置。",
    "en-US": "Overwrite local UI preferences with the gist.",
  },
  "settings.profile.syncing": { "zh-CN": "同步中…", "en-US": "Syncing…" },
  "settings.profile.syncPushDone": {
    "zh-CN": "已上传到 GitHub（{time}）。",
    "en-US": "Uploaded to GitHub ({time}).",
  },
  "settings.profile.syncPullDone": {
    "zh-CN": "已从 GitHub 下载并应用 {count} 项偏好。",
    "en-US": "Downloaded and applied {count} preferences.",
  },
  "settings.profile.syncRemoteOlder": {
    "zh-CN": "云端设置比本机上次同步更旧。可强制下载覆盖本机。",
    "en-US":
      "Remote settings are older than this device's last sync. Force download to overwrite local preferences.",
  },
  "settings.profile.syncNoGist": {
    "zh-CN": "GitHub 上还没有 PiDesk 设置，可先上传。",
    "en-US": "No PiDesk settings on GitHub yet — upload first.",
  },
  "settings.profile.previewTitle": {
    "zh-CN": "下载前预览",
    "en-US": "Preview before download",
  },
  "settings.profile.previewMeta": {
    "zh-CN": "云端来自 {device} · {time}",
    "en-US": "From {device} · {time}",
  },
  "settings.profile.previewSame": {
    "zh-CN": "与本机一致，无需下载。",
    "en-US": "Identical to this device; nothing to download.",
  },
  "settings.profile.previewConfirm": {
    "zh-CN": "确认下载",
    "en-US": "Download",
  },
  "settings.profile.syncPullForced": {
    "zh-CN": "强制下载",
    "en-US": "Force download",
  },
  "settings.profile.lastSync": {
    "zh-CN": "上次同步",
    "en-US": "Last sync",
  },
  "settings.profile.lastSyncLabel": {
    "zh-CN": "上次同步：",
    "en-US": "Last sync:",
  },
  "settings.profile.lastSyncHint": {
    "zh-CN": "{time} · {device} · {direction}",
    "en-US": "{time} · {device} · {direction}",
  },
  "settings.profile.directionPush": {
    "zh-CN": "上传",
    "en-US": "upload",
  },
  "settings.profile.directionPull": {
    "zh-CN": "下载",
    "en-US": "download",
  },
  "settings.archived.empty": {
    "zh-CN": "暂无归档对话",
    "en-US": "No archived chats",
  },
  "settings.archived.emptyHint": {
    "zh-CN": "在侧栏会话行的「更多操作」菜单中选择「归档」，会话会从这里消失于主列表并集中收纳。",
    "en-US":
      'Pick "Archive" in a session row\'s more-actions menu in the sidebar; archived chats leave the main list and are kept here.',
  },
  "settings.archived.restoreLabel": {
    "zh-CN": "恢复「{title}」",
    "en-US": 'Restore "{title}"',
  },
  "settings.archived.restoreAndOpen": {
    "zh-CN": "恢复并打开",
    "en-US": "Restore and open",
  },
  "settings.archived.archivedAt": {
    "zh-CN": "归档于 {time}",
    "en-US": "Archived {time}",
  },
  "settings.archived.deleteConfirm.title": {
    "zh-CN": "删除归档对话？",
    "en-US": "Delete this archived chat?",
  },
  "settings.archived.deleteConfirm.message": {
    "zh-CN": "将删除会话历史文件（移入系统回收站），操作不可撤销。",
    "en-US": "This moves the session history file to the system trash and cannot be undone.",
  },
  "settings.archived.deleteConfirm.confirm": {
    "zh-CN": "删除",
    "en-US": "Delete",
  },

  "settings.liveSessions.listTitle": { "zh-CN": "会话进程", "en-US": "Session processes" },
  "settings.liveSessions.count": { "zh-CN": "{count} 个", "en-US": "{count}" },
  "settings.liveSessions.empty": {
    "zh-CN": "当前没有存活会话",
    "en-US": "No live sessions",
  },
  "settings.liveSessions.details": { "zh-CN": "会话详情", "en-US": "Session details" },
  "settings.liveSessions.back": { "zh-CN": "返回会话列表", "en-US": "Back to sessions" },
  "settings.liveSessions.current": { "zh-CN": "当前会话", "en-US": "Current session" },
  "settings.liveSessions.status.running": { "zh-CN": "运行中", "en-US": "Running" },
  "settings.liveSessions.status.idle": { "zh-CN": "空闲", "en-US": "Idle" },
  "settings.liveSessions.status.starting": { "zh-CN": "启动中", "en-US": "Starting" },
  "settings.liveSessions.workingDirectory": { "zh-CN": "工作目录", "en-US": "Working directory" },
  "settings.liveSessions.startedAt": { "zh-CN": "进程启动时间", "en-US": "Process started" },
  "settings.liveSessions.createdAt": { "zh-CN": "会话创建时间", "en-US": "Conversation created" },
  "settings.liveSessions.updatedAt": { "zh-CN": "最近消息", "en-US": "Last message" },
  "settings.liveSessions.firstMessage": { "zh-CN": "首条消息", "en-US": "First message" },
  "settings.liveSessions.closeIdle": { "zh-CN": "结束空闲会话", "en-US": "End idle session" },
  "settings.liveSessions.closeConfirm.title": {
    "zh-CN": "结束这个会话进程？",
    "en-US": "End this session process?",
  },
  "settings.liveSessions.closeConfirm.message": {
    "zh-CN":
      "确定结束“{title}”的空闲会话进程？会话历史会保留，下次使用时可重新启动。已启动的后台项目进程会继续运行，可在「后台进程」中单独停止。",
    "en-US":
      "End the idle process for “{title}”? Conversation history is kept and the session can restart when you use it again. Background project processes keep running and can be stopped separately in Background processes.",
  },
  "settings.liveSessions.closeConfirm.confirm": { "zh-CN": "结束进程", "en-US": "End process" },
  "settings.liveSessions.close.busy": {
    "zh-CN": "会话正在处理任务或等待交互，暂时无法结束。请稍后重试。",
    "en-US":
      "The session is processing work or waiting for input and cannot be ended yet. Try again later.",
  },
  "settings.liveSessions.close.pending": { "zh-CN": "正在结束…", "en-US": "Ending…" },
  "settings.liveSessions.close.ended": {
    "zh-CN": "会话进程已结束",
    "en-US": "Session process ended",
  },
  "settings.liveSessions.close.failed": {
    "zh-CN": "无法确认会话为空闲状态，未结束进程。请重试。",
    "en-US": "Could not confirm that the session is idle. Its process was kept; please try again.",
  },

  "settings.usage.rangeLabel": { "zh-CN": "统计区间", "en-US": "Stats range" },
  "settings.usage.range.today": { "zh-CN": "今日", "en-US": "Today" },
  "settings.usage.range.7d": { "zh-CN": "近 7 天", "en-US": "Last 7 days" },
  "settings.usage.range.30d": { "zh-CN": "近 30 天", "en-US": "Last 30 days" },
  "settings.usage.range.all": { "zh-CN": "全部", "en-US": "All time" },
  "settings.usage.refresh": { "zh-CN": "刷新统计", "en-US": "Refresh stats" },
  "settings.usage.loading": {
    "zh-CN": "正在统计…",
    "en-US": "Crunching numbers…",
  },
  "settings.usage.error": {
    "zh-CN": "用量统计读取失败，请重试。",
    "en-US": "Failed to load usage stats. Please retry.",
  },
  "settings.usage.empty.title": {
    "zh-CN": "暂无用量数据",
    "en-US": "No usage data yet",
  },
  "settings.usage.empty.description": {
    "zh-CN": "跑一轮 pi 会话后，这里会展示 token 用量与成本统计。",
    "en-US": "Run a pi session and token and cost stats will show up here.",
  },
  "settings.usage.totalTokens": {
    "zh-CN": "总 tokens",
    "en-US": "Total tokens",
  },
  "settings.usage.sessions": { "zh-CN": "会话", "en-US": "Sessions" },
  "settings.usage.messages": { "zh-CN": "消息", "en-US": "Messages" },
  "settings.usage.cost": { "zh-CN": "成本", "en-US": "Cost" },
  "settings.usage.costUnreported": {
    "zh-CN": "免费或供应方未上报成本",
    "en-US": "Free or no cost reported by the provider",
  },
  "settings.usage.input": { "zh-CN": "输入", "en-US": "Input" },
  "settings.usage.output": { "zh-CN": "输出", "en-US": "Output" },
  "settings.usage.cache": { "zh-CN": "缓存", "en-US": "Cache" },
  "settings.usage.cacheRead": { "zh-CN": "缓存读", "en-US": "Cache read" },
  "settings.usage.cacheWrite": { "zh-CN": "缓存写", "en-US": "Cache write" },
  "settings.usage.trend": { "zh-CN": "用量趋势", "en-US": "Usage trend" },
  "settings.usage.trend.monthly": {
    "zh-CN": "历史跨度较长，按月聚合展示",
    "en-US": "Long history shown aggregated by month",
  },
  "settings.usage.trendTooltip": {
    "zh-CN": "{label} · 输入 {input} · 输出 {output} · 缓存 {cache}",
    "en-US": "{label} · input {input} · output {output} · cache {cache}",
  },
  "settings.usage.byModel": { "zh-CN": "按模型", "en-US": "By model" },
  "settings.usage.model": { "zh-CN": "模型", "en-US": "Model" },
  "settings.usage.tokens": { "zh-CN": "Tokens", "en-US": "Tokens" },
  "settings.usage.model.unknown": { "zh-CN": "未知", "en-US": "Unknown" },
  "settings.usage.heatmap.projectLabel": {
    "zh-CN": "按项目筛选",
    "en-US": "Filter by project",
  },
  "settings.usage.heatmap.projectAll": {
    "zh-CN": "全部项目",
    "en-US": "All projects",
  },
  "settings.usage.heatmap.tooltip": {
    "zh-CN": "{date} · 输出 {output} · 输入 {input} · 缓存 {cache} · 会话 {sessions} · 成本 {cost}",
    "en-US":
      "{date} · output {output} · input {input} · cache {cache} · {sessions} sessions · {cost}",
  },
  "settings.usage.heatmap.tooltipEmpty": {
    "zh-CN": "{date} · 无用量记录",
    "en-US": "{date} · no usage",
  },
  "settings.usage.legend.less": { "zh-CN": "少", "en-US": "Less" },
  "settings.usage.legend.more": { "zh-CN": "多", "en-US": "More" },
  "settings.usage.weekday.mon": { "zh-CN": "一", "en-US": "Mon" },
  "settings.usage.weekday.wed": { "zh-CN": "三", "en-US": "Wed" },
  "settings.usage.weekday.fri": { "zh-CN": "五", "en-US": "Fri" },
  "settings.usage.byProject": { "zh-CN": "按项目", "en-US": "By project" },
  "settings.usage.project": { "zh-CN": "项目", "en-US": "Project" },
  "settings.usage.project.noCwd": {
    "zh-CN": "旧版会话未记录工作目录，按会话目录归类：{dir}",
    "en-US": "Legacy session without recorded cwd; grouped by session folder: {dir}",
  },
  "settings.usage.scopeLabel": { "zh-CN": "用量口径", "en-US": "Usage scope" },
  "settings.usage.scope.assistant": { "zh-CN": "助手消息", "en-US": "Assistant messages" },
  "settings.usage.scope.all": { "zh-CN": "全部来源", "en-US": "All sources" },
  "settings.usage.bySource": { "zh-CN": "按来源明细", "en-US": "By source" },
  "settings.usage.source": { "zh-CN": "来源", "en-US": "Source" },
  "settings.usage.records": { "zh-CN": "记录数", "en-US": "Records" },
  "settings.usage.assistantMessages": { "zh-CN": "助手消息", "en-US": "Assistant messages" },
  "settings.usage.source.assistant": {
    "zh-CN": "助手消息用量",
    "en-US": "Assistant message usage",
  },
  "settings.usage.source.tool": { "zh-CN": "工具结果用量", "en-US": "Tool result usage" },
  "settings.usage.source.cacheWarming": { "zh-CN": "缓存保温", "en-US": "Cache warming" },
  "settings.usage.source.other": { "zh-CN": "其他独立用量", "en-US": "Other standalone usage" },
  "settings.usage.source.compaction": { "zh-CN": "上下文压缩摘要", "en-US": "Compaction summary" },
  "settings.usage.source.branchSummary": { "zh-CN": "分支摘要", "en-US": "Branch summary" },
  "settings.usage.model.unknownSource": {
    "zh-CN": "未知模型 / 未归属模型",
    "en-US": "Unknown / unattributed model",
  },
  "settings.usage.heatmap.title": {
    "zh-CN": "助手输出热力图",
    "en-US": "Assistant output heatmap",
  },
  "settings.usage.accountingNote": {
    "zh-CN":
      "这是按本机 pi 会话 JSONL 中已保存的用量记录计算的汇总，不是供应商账单。若父子会话或分支文件重复保存同一笔用量，会被分别计入；记录没有可靠的跨文件来源 ID，无法自动去重。",
    "en-US":
      "This totals usage records saved in local pi session JSONL files; it is not a provider invoice. If parent/child sessions or branch files persist the same usage more than once, each record is counted. No reliable cross-file source ID is available for automatic de-duplication.",
  },
  "settings.usage.dataSource": {
    "zh-CN":
      "数据来自 pi 会话记录（~/.pi/agent/sessions）；“全部来源”还包含工具结果、独立 usage、压缩摘要和分支摘要。",
    "en-US":
      "Data comes from pi session logs (~/.pi/agent/sessions). All sources also includes tool results, standalone usage, compaction summaries and branch summaries.",
  },

  "settings.general.group.general": { "zh-CN": "常规", "en-US": "General" },
  "settings.general.group.session": { "zh-CN": "会话", "en-US": "Sessions" },
  "settings.general.group.browser": { "zh-CN": "浏览器", "en-US": "Browser" },
  "settings.general.defaultProjectDir": {
    "zh-CN": "默认新建项目位置",
    "en-US": "Default new project location",
  },
  "settings.general.defaultProjectDir.current": {
    "zh-CN": "当前：{path}",
    "en-US": "Current: {path}",
  },
  "settings.general.defaultProjectDir.fallback": {
    "zh-CN": "未设置时为用户目录下 PiDeskProjects",
    "en-US": "Defaults to PiDeskProjects under your user folder when unset",
  },
  "settings.general.defaultProjectDir.updated": {
    "zh-CN": "已更新默认新建项目位置",
    "en-US": "Default new project location updated",
  },
  "settings.general.defaultProjectDir.cleared": {
    "zh-CN": "已恢复默认 PiDeskProjects 目录",
    "en-US": "Restored the default PiDeskProjects folder",
  },
  "settings.general.language": { "zh-CN": "语言", "en-US": "Language" },
  "settings.general.language.description": {
    "zh-CN": "应用界面语言",
    "en-US": "Language for the app UI",
  },
  "settings.general.showInTray": {
    "zh-CN": "在系统托盘显示",
    "en-US": "Show in system tray",
  },
  "settings.general.showInTray.description": {
    "zh-CN": "在 Windows 系统托盘常驻 PiDesk 图标；关闭窗口时的动作由下方设置决定",
    "en-US": "Keep a PiDesk icon in the Windows tray. Set what closing the window does below",
  },
  "settings.general.closeAction": { "zh-CN": "关闭窗口时", "en-US": "When closing the window" },
  "settings.general.closeAction.description": {
    "zh-CN": "关闭窗口时询问、隐藏到托盘，还是直接退出；选「隐藏到托盘」会同时在托盘常驻图标",
    "en-US":
      "Ask, hide to tray, or quit when closing the window. Hiding to tray also enables the tray icon",
  },
  "settings.general.closeAction.ask": { "zh-CN": "每次询问", "en-US": "Ask every time" },
  "settings.general.closeAction.tray": { "zh-CN": "隐藏到托盘", "en-US": "Hide to tray" },
  "settings.general.closeAction.quit": { "zh-CN": "退出 PiDesk", "en-US": "Quit PiDesk" },
  "settings.general.maxParallelSessions": {
    "zh-CN": "并行会话上限",
    "en-US": "Max parallel sessions",
  },
  "settings.general.maxParallelSessions.description": {
    "zh-CN":
      "可同时存活的 pi 会话进程数（默认 8）。超限后新建会话会失败；请在侧栏「结束进程」释放额度。修改后对下一次启动的会话生效",
    "en-US":
      "How many pi session processes may stay alive (default 8). Starting over the limit fails; free slots via End process in the sidebar. Applies to sessions started after the change",
  },
  "settings.general.sessionIdleReclaim": {
    "zh-CN": "后台会话空闲回收",
    "en-US": "Reclaim idle background sessions",
  },
  "settings.general.sessionIdleReclaim.description": {
    "zh-CN":
      "后台会话在该时长内没有使用就自动结束进程，释放内存与并行名额；正在查看的会话、正在跑的会话、定时任务占用的会话不会被回收。历史记录完整保留，下次打开会重新启动（首次发送需等冷启动）",
    "en-US":
      "End a background session process after this long without use, freeing memory and a parallel slot. The session you are viewing, sessions that are running, and sessions held by scheduled tasks are never reclaimed. History is kept; reopening restarts the process (the first send waits for a cold start)",
  },
  "settings.general.sessionIdleReclaim.off": {
    "zh-CN": "关闭（不回收）",
    "en-US": "Off (never reclaim)",
  },
  "settings.general.sessionIdleReclaim.minutes": {
    "zh-CN": "{count} 分钟",
    "en-US": "{count} min",
  },
  "settings.general.sessionPrefetch": {
    "zh-CN": "会话预热",
    "en-US": "Session prefetch",
  },
  "settings.general.sessionPrefetch.description": {
    "zh-CN":
      "打开或新建会话时，用空余额度提前启动 pi，让你发送时无需等待冷启动。显式启动永远优先；关闭后完全退回按需启动",
    "en-US":
      "Prestart pi with spare slots when you open or create a chat, so sending doesn't wait for a cold start. Explicit starts always win; turn off to start strictly on demand",
  },
  "settings.general.welcomeRecents": {
    "zh-CN": "欢迎页历史记录",
    "en-US": "Welcome screen history",
  },
  "settings.general.welcomeRecents.description": {
    "zh-CN": "在欢迎界面的输入栏上方显示最近会话的快捷入口",
    "en-US": "Show shortcuts to recent sessions above the input box on the welcome screen",
  },
  "settings.general.browserEnabled": {
    "zh-CN": "Browser 插件",
    "en-US": "Browser plugin",
  },
  "settings.general.browserEnabled.description": {
    "zh-CN": "允许 PiDesk 使用内置浏览器；关闭后右栏菜单不再显示 Browser 工具",
    "en-US":
      "Allow PiDesk to use the built-in browser. Off hides Browser tools in the right sidebar",
  },

  "settings.appearance.group.theme": { "zh-CN": "主题", "en-US": "Theme" },
  "settings.appearance.group.layout": { "zh-CN": "布局", "en-US": "Layout" },
  "settings.appearance.theme": { "zh-CN": "主题", "en-US": "Theme" },
  "settings.appearance.theme.description": {
    "zh-CN": "亮色主题为预览版，后续版本校色。",
    "en-US": "Light theme is a preview and will be recolored later.",
  },
  "settings.appearance.theme.dark": { "zh-CN": "暗色", "en-US": "Dark" },
  "settings.appearance.theme.light": { "zh-CN": "亮色", "en-US": "Light" },
  "settings.appearance.group.accent": { "zh-CN": "主题色", "en-US": "Accent color" },
  "settings.appearance.accent": { "zh-CN": "主题色", "en-US": "Accent color" },
  "settings.appearance.accent.description": {
    "zh-CN": "用于发送按钮、链接、开关等强调元素；可跟随系统强调色自动更新。",
    "en-US":
      "Used for the send button, links and toggles. Follow the system accent color to update automatically.",
  },
  "settings.appearance.accent.default": { "zh-CN": "默认", "en-US": "Default" },
  "settings.appearance.accent.system": {
    "zh-CN": "跟随系统强调色",
    "en-US": "Follow system accent color",
  },
  "settings.appearance.accent.preset.red": { "zh-CN": "红色", "en-US": "Red" },
  "settings.appearance.accent.preset.orange": { "zh-CN": "橙色", "en-US": "Orange" },
  "settings.appearance.accent.preset.amber": { "zh-CN": "琥珀", "en-US": "Amber" },
  "settings.appearance.accent.preset.lime": { "zh-CN": "青柠", "en-US": "Lime" },
  "settings.appearance.accent.preset.green": { "zh-CN": "绿色", "en-US": "Green" },
  "settings.appearance.accent.preset.teal": { "zh-CN": "蓝绿", "en-US": "Teal" },
  "settings.appearance.accent.preset.cyan": { "zh-CN": "青色", "en-US": "Cyan" },
  "settings.appearance.accent.preset.sky": { "zh-CN": "天蓝", "en-US": "Sky" },
  "settings.appearance.accent.preset.blue": { "zh-CN": "蓝色", "en-US": "Blue" },
  "settings.appearance.accent.preset.indigo": { "zh-CN": "靛蓝", "en-US": "Indigo" },
  "settings.appearance.accent.preset.purple": { "zh-CN": "紫色", "en-US": "Purple" },
  "settings.appearance.accent.preset.fuchsia": { "zh-CN": "品红", "en-US": "Fuchsia" },
  "settings.appearance.accent.preset.pink": { "zh-CN": "粉红", "en-US": "Pink" },
  "settings.appearance.accent.preset.rose": { "zh-CN": "玫红", "en-US": "Rose" },
  "settings.appearance.accent.preset.slate": { "zh-CN": "石板灰", "en-US": "Slate" },
  "settings.appearance.navCollapsed": {
    "zh-CN": "侧边栏默认折叠",
    "en-US": "Collapse sidebar by default",
  },
  "settings.appearance.navCollapsed.description": {
    "zh-CN": "切换后立即生效并持久化。",
    "en-US": "Takes effect immediately and is saved.",
  },

  "settings.personalization.hint": {
    "zh-CN": "调整界面字体、思考动画、背景壁纸与会话区阅读密度；所有改动立即生效并保存到本机。",
    "en-US":
      "Tune UI fonts, the thinking animation, wallpaper and session reading density. Every change applies immediately and is saved on this device.",
  },
  "settings.personalization.group.appIcon": {
    "zh-CN": "应用图标",
    "en-US": "App icon",
  },
  "settings.personalization.appIcon": {
    "zh-CN": "PiDesk 图标",
    "en-US": "PiDesk icon",
  },
  "settings.personalization.appIcon.description": {
    "zh-CN":
      "选择后立即应用到主窗口、任务栏与托盘；安装版同时更新已有的桌面与开始菜单快捷方式（需有写入权限）。资源管理器里的 PiDesk.exe 文件图标由安装包决定，不随设置变化。",
    "en-US":
      "Applies to the main window, taskbar and tray right away. Installed builds also refresh existing desktop and Start menu shortcuts when writable. The PiDesk.exe file icon belongs to the installer and does not change with this setting.",
  },
  "settings.personalization.appIcon.saved": {
    "zh-CN": "图标已应用。",
    "en-US": "Icon applied.",
  },
  "settings.personalization.appIcon.savedShortcutFailed": {
    "zh-CN": "图标已应用，但桌面或开始菜单快捷方式未能更新（可能缺少写入权限）。",
    "en-US":
      "Icon applied, but the desktop or Start menu shortcut couldn't be updated (write permission may be missing).",
  },
  "settings.personalization.appIcon.saveFailed": {
    "zh-CN": "图标设置保存失败，请重试。",
    "en-US": "Couldn't save the icon choice. Please try again.",
  },
  "settings.personalization.appIcon.option.classic": {
    "zh-CN": "经典粉",
    "en-US": "Classic",
  },
  "settings.personalization.appIcon.option.blue": {
    "zh-CN": "湛蓝气泡",
    "en-US": "Bubble blue",
  },
  "settings.personalization.appIcon.option.green": {
    "zh-CN": "薄荷花园",
    "en-US": "Mint garden",
  },
  "settings.personalization.appIcon.option.pink": {
    "zh-CN": "霓虹藤蔓",
    "en-US": "Neon vine",
  },
  "settings.personalization.appIcon.option.yellow": {
    "zh-CN": "柠檬涂鸦",
    "en-US": "Lemon doodle",
  },
  "settings.personalization.group.wallpaper": {
    "zh-CN": "壁纸",
    "en-US": "Wallpaper",
  },
  "settings.personalization.wallpaper": {
    "zh-CN": "背景壁纸",
    "en-US": "Background wallpaper",
  },
  "settings.personalization.wallpaper.description": {
    "zh-CN": "选择本机的图片或视频铺满应用背景；文件只在本机读取。",
    "en-US":
      "Use a local image or video as the app background. The file is read from this device only.",
  },
  "settings.personalization.wallpaper.current": {
    "zh-CN": "当前：{name}",
    "en-US": "Current: {name}",
  },
  "settings.personalization.wallpaper.choose": {
    "zh-CN": "选择文件",
    "en-US": "Choose file",
  },
  "settings.personalization.wallpaper.change": {
    "zh-CN": "更换文件",
    "en-US": "Change file",
  },
  "settings.personalization.wallpaper.remove": {
    "zh-CN": "移除背景",
    "en-US": "Remove",
  },
  "settings.personalization.wallpaper.unsupported": {
    "zh-CN": "不支持这个文件格式",
    "en-US": "This file format isn't supported",
  },
  "settings.personalization.wallpaper.unavailable": {
    "zh-CN": "桌面服务不可用，请重启应用后重试",
    "en-US": "Desktop services are unavailable. Restart the app and try again.",
  },
  "settings.personalization.wallpaper.invalidPath": {
    "zh-CN": "壁纸路径无效，请重新选择文件",
    "en-US": "The wallpaper path is invalid. Select the file again.",
  },
  "settings.personalization.wallpaper.pickFailed": {
    "zh-CN": "无法选择壁纸：{error}",
    "en-US": "Couldn't choose a wallpaper: {error}",
  },
  "settings.personalization.wallpaper.saveFailed": {
    "zh-CN": "壁纸设置保存失败，未应用更改：{error}",
    "en-US": "Couldn't save wallpaper settings. Changes weren't applied: {error}",
  },
  "settings.personalization.wallpaper.loadFailed": {
    "zh-CN": "壁纸“{name}”加载失败。请确认文件可读取且图片或视频未损坏，然后重新选择。",
    "en-US":
      "Couldn't load wallpaper “{name}”. Check that the file is accessible and the image or video isn't damaged, then select it again.",
  },
  "settings.personalization.wallpaper.dialogTitle": {
    "zh-CN": "选择背景壁纸",
    "en-US": "Choose a wallpaper",
  },
  "settings.personalization.wallpaper.filterMedia": {
    "zh-CN": "图片或视频",
    "en-US": "Images or videos",
  },
  "settings.personalization.wallpaper.filterImage": {
    "zh-CN": "图片",
    "en-US": "Images",
  },
  "settings.personalization.wallpaper.filterVideo": {
    "zh-CN": "视频",
    "en-US": "Videos",
  },
  "settings.personalization.wallpaperDim": {
    "zh-CN": "遮罩强度",
    "en-US": "Scrim strength",
  },
  "settings.personalization.wallpaperDim.description": {
    "zh-CN": "数值越高，背景越淡、文字越清晰。",
    "en-US": "Higher values fade the wallpaper and keep text crisp.",
  },
  "settings.personalization.group.font": { "zh-CN": "字体", "en-US": "Font" },
  "settings.personalization.streamFont": {
    "zh-CN": "对话流字号",
    "en-US": "Stream font size",
  },
  "settings.personalization.streamFont.description": {
    "zh-CN": "AI 正文、工具行等会话文档流的基准字号；次级文案与工具展开区随之下调一档。",
    "en-US":
      "Base size for AI prose and tool rows in the session stream; secondary text and tool details step down one notch.",
  },
  "settings.personalization.fontSize.small": {
    "zh-CN": "小",
    "en-US": "Small",
  },
  "settings.personalization.fontSize.standard": {
    "zh-CN": "标准",
    "en-US": "Default",
  },
  "settings.personalization.fontSize.large": {
    "zh-CN": "大",
    "en-US": "Large",
  },
  "settings.personalization.fontSize.xlarge": {
    "zh-CN": "特大",
    "en-US": "Extra large",
  },
  "settings.personalization.preview": {
    "zh-CN": "当前预览",
    "en-US": "Live preview",
  },
  "settings.personalization.preview.description": {
    "zh-CN": "{md}px 正文 · {sm}px 次级",
    "en-US": "{md}px body · {sm}px secondary",
  },
  "settings.personalization.preview.sample": {
    "zh-CN": "和 pi 一起探索无限可能",
    "en-US": "Explore endless possibilities with pi",
  },
  "settings.personalization.fontUi": {
    "zh-CN": "界面字体",
    "en-US": "UI font",
  },
  "settings.personalization.fontUi.description": {
    "zh-CN": "菜单、侧栏、正文等界面文字使用的字体；改动立即生效。",
    "en-US": "Font for menus, sidebars, and body text. Applies immediately.",
  },
  "settings.personalization.fontUi.preset.default": {
    "zh-CN": "默认",
    "en-US": "Default",
  },
  "settings.personalization.fontUi.preset.segoe": {
    "zh-CN": "Segoe UI",
    "en-US": "Segoe UI",
  },
  "settings.personalization.fontUi.preset.yahei": {
    "zh-CN": "微软雅黑",
    "en-US": "Microsoft YaHei",
  },
  "settings.personalization.fontUi.preset.dengxian": {
    "zh-CN": "等线",
    "en-US": "DengXian",
  },
  "settings.personalization.fontUi.preset.simsun": {
    "zh-CN": "宋体",
    "en-US": "SimSun",
  },
  "settings.personalization.fontUi.preset.arial": {
    "zh-CN": "Arial",
    "en-US": "Arial",
  },
  "settings.personalization.fontMono": {
    "zh-CN": "等宽字体",
    "en-US": "Monospace font",
  },
  "settings.personalization.fontMono.description": {
    "zh-CN": "代码块、工具输出、终端等使用等宽字距的场景；改动立即生效。",
    "en-US": "Code blocks, tool output, and the terminal. Applies immediately.",
  },
  "settings.personalization.fontMono.preset.default": {
    "zh-CN": "默认",
    "en-US": "Default",
  },
  "settings.personalization.fontMono.preset.cascadia": {
    "zh-CN": "Cascadia Code",
    "en-US": "Cascadia Code",
  },
  "settings.personalization.fontMono.preset.consolas": {
    "zh-CN": "Consolas",
    "en-US": "Consolas",
  },
  "settings.personalization.fontMono.preset.courier": {
    "zh-CN": "Courier New",
    "en-US": "Courier New",
  },
  "settings.personalization.fontMono.preset.lucida": {
    "zh-CN": "Lucida Console",
    "en-US": "Lucida Console",
  },
  "settings.personalization.monoPreview": {
    "zh-CN": "等宽预览",
    "en-US": "Monospace preview",
  },
  "settings.personalization.monoPreview.description": {
    "zh-CN": "0O1lI · const pi = '∞'",
    "en-US": "0O1lI · const pi = '∞'",
  },
  "settings.personalization.monoPreview.sample": {
    "zh-CN": "function explore() { return infinite(); }",
    "en-US": "function explore() { return infinite(); }",
  },

  "settings.personalization.inputEffect": { "zh-CN": "输入栏特效", "en-US": "Input effects" },
  "settings.personalization.inputEffect.style": {
    "zh-CN": "背景样式",
    "en-US": "Background style",
  },
  "settings.personalization.inputEffect.description": {
    "zh-CN":
      "在最高思考档显示所选背景。输入时增强既有图案的速度与亮度；选择立即生效并保存。运行中边框独立显示。",
    "en-US":
      "Show the selected background at the highest thinking level. Typing increases the motion and brightness of existing patterns. Changes apply immediately and are saved. The running border remains independent.",
  },
  "settings.personalization.inputEffect.option.none": { "zh-CN": "关闭", "en-US": "Off" },
  "settings.personalization.inputEffect.option.ember": { "zh-CN": "星火上浮", "en-US": "Embers" },
  "settings.personalization.inputEffect.option.aurora": { "zh-CN": "极光谐振", "en-US": "Aurora" },
  "settings.personalization.inputEffect.option.triforce": {
    "zh-CN": "希卡法阵",
    "en-US": "Sheikah circle",
  },
  "settings.personalization.inputEffect.option.nebula": {
    "zh-CN": "静谧星云",
    "en-US": "Quiet nebula",
  },
  "settings.personalization.inputEffect.preview": {
    "zh-CN": "输入栏特效预览",
    "en-US": "Input effect preview",
  },
  "settings.personalization.inputEffect.previewHint": {
    "zh-CN": "在这里输入文字，预览所选特效…",
    "en-US": "Type here to preview the selected effect…",
  },

  "settings.personalization.group.thinkingAnimation": {
    "zh-CN": "思考动画",
    "en-US": "Thinking animation",
  },
  "settings.personalization.thinkingAnimation": {
    "zh-CN": "运行中标记",
    "en-US": "Running marker",
  },
  "settings.personalization.thinkingAnimation.description": {
    "zh-CN": "选择 agent 思考或等待首字时显示的状态动画；改动立即生效并写入本机设置。",
    "en-US":
      "Choose the marker shown while the agent is thinking or waiting for its first token. Changes apply immediately and are saved.",
  },
  "settings.personalization.thinkingAnimation.option.pi": {
    "zh-CN": "π 标记",
    "en-US": "Pi mark",
  },
  "settings.personalization.thinkingAnimation.option.reasoning": {
    "zh-CN": "推理轨迹",
    "en-US": "Reasoning",
  },
  "settings.personalization.thinkingAnimation.option.twins": {
    "zh-CN": "双轨推理",
    "en-US": "Twin paths",
  },
  "settings.personalization.thinkingAnimation.option.gyro": {
    "zh-CN": "陀螺点阵",
    "en-US": "Gyro",
  },
  "settings.personalization.thinkingAnimation.option.lighthouse": {
    "zh-CN": "灯塔扫描",
    "en-US": "Lighthouse",
  },

  "settings.personalization.group.rail": {
    "zh-CN": "对话流导航",
    "en-US": "Session rail",
  },
  "settings.personalization.railStyle.style.line": {
    "zh-CN": "短线",
    "en-US": "Line",
  },
  "settings.personalization.railStyle.style.dot": {
    "zh-CN": "圆点",
    "en-US": "Dot",
  },
  "settings.personalization.railStyle.style.tick": {
    "zh-CN": "竖刻度",
    "en-US": "Tick",
  },
  "settings.personalization.railStyle.style.pill": {
    "zh-CN": "胶囊",
    "en-US": "Pill",
  },
  "settings.personalization.railStyle.style.diamond": {
    "zh-CN": "菱形",
    "en-US": "Diamond",
  },
  "settings.personalization.railStyle.style.bar": {
    "zh-CN": "粗条",
    "en-US": "Bar",
  },
  "settings.personalization.railStyle.style.ring": {
    "zh-CN": "空心环",
    "en-US": "Ring",
  },

  "settings.personalization.group.buddy": {
    "zh-CN": "输入栏伙伴",
    "en-US": "Input companion",
  },
  "settings.personalization.buddy": {
    "zh-CN": "伙伴形象",
    "en-US": "Mascot",
  },
  "settings.personalization.buddy.description": {
    "zh-CN": "停在你输入栏右上角的小伙伴，会随会话状态换表情；纯装饰，不挡输入。",
    "en-US":
      "A companion perched on the top-right of the input bar. Its expression follows the session state; purely decorative.",
  },
  "settings.personalization.buddy.option.none": {
    "zh-CN": "无",
    "en-US": "None",
  },
  "settings.personalization.buddy.option.dog": {
    "zh-CN": "小狗",
    "en-US": "Dog",
  },
  "settings.personalization.buddy.option.cat": {
    "zh-CN": "橘猫",
    "en-US": "Orange cat",
  },
  "settings.personalization.buddy.option.parrot": {
    "zh-CN": "鹦鹉",
    "en-US": "Parrot",
  },
  "settings.personalization.buddy.option.capy": {
    "zh-CN": "卡皮巴拉",
    "en-US": "Capybara",
  },
  "settings.personalization.buddy.option.pea": {
    "zh-CN": "豌豆射手",
    "en-US": "Peashooter",
  },
  "settings.personalization.buddy.option.steve": {
    "zh-CN": "史蒂夫",
    "en-US": "Steve",
  },
  "settings.personalization.buddy.option.fox": {
    "zh-CN": "赤狐",
    "en-US": "Red fox",
  },
  "settings.personalization.buddy.option.rabbit": {
    "zh-CN": "垂耳兔",
    "en-US": "Lop rabbit",
  },
  "settings.personalization.buddy.option.panda": {
    "zh-CN": "熊猫",
    "en-US": "Panda",
  },
  "settings.personalization.buddy.option.raccoon": {
    "zh-CN": "小浣熊",
    "en-US": "Raccoon",
  },
  "settings.personalization.buddy.option.hamster": {
    "zh-CN": "仓鼠",
    "en-US": "Hamster",
  },
  "settings.personalization.buddy.option.bear": {
    "zh-CN": "小熊",
    "en-US": "Bear",
  },
  "settings.personalization.buddy.option.koala": {
    "zh-CN": "考拉",
    "en-US": "Koala",
  },

  "settings.config.group.runtime": {
    "zh-CN": "pi 运行时",
    "en-US": "pi runtime",
  },
  "settings.piCache.title": {
    "zh-CN": "缓存保温与 pi 终端提示",
    "en-US": "Cache warming and pi terminal notices",
  },
  "settings.piCache.mode": { "zh-CN": "全局缓存保温", "en-US": "Global cache warming" },
  "settings.piCache.description": {
    "zh-CN":
      "在支持的模型上保持提示词缓存，可能产生费用。空闲时最多持续 30 分钟。新启动的 pi 进程生效。",
    "en-US":
      "Keeps eligible prompt caches warm and may incur costs. Idle warming lasts up to 30 minutes. Applies to new pi processes.",
  },
  "settings.piCache.off": { "zh-CN": "关闭", "en-US": "Off" },
  "settings.piCache.streaming": { "zh-CN": "仅运行时", "en-US": "While running" },
  "settings.piCache.idle": { "zh-CN": "含空闲时", "en-US": "Include idle" },
  "settings.piCache.noticeHint": {
    "zh-CN": "以下四项仅控制 pi 1.6.1 及以上交互终端的提示，不影响缓存保温或桌面通知。",
    "en-US":
      "These four notices apply only to the interactive terminal in pi 1.6.1 or later. Cache warming and desktop notifications are unaffected.",
  },
  "settings.piCache.notice.cacheMisses": { "zh-CN": "缓存未命中提示", "en-US": "Cache misses" },
  "settings.piCache.notice.cacheWarming": {
    "zh-CN": "缓存保温费用提示",
    "en-US": "Cache warming costs",
  },
  "settings.piCache.notice.compactionCosts": {
    "zh-CN": "压缩与分支摘要费用提示",
    "en-US": "Compaction and branch summary costs",
  },
  "settings.piCache.notice.reasoningDrops": {
    "zh-CN": "推理内容被丢弃时提示",
    "en-US": "Dropped reasoning",
  },
  "settings.piCache.failed": {
    "zh-CN": "无法读取或保存缓存设置，请检查 pi 的全局设置文件及读写权限。",
    "en-US":
      "Could not read or save cache settings. Check the global pi settings file and its permissions.",
  },
  "settings.config.piPath": {
    "zh-CN": "pi 可执行路径",
    "en-US": "pi executable path",
  },
  "settings.config.piPath.configured": {
    "zh-CN": "已配置：{path}",
    "en-US": "Configured: {path}",
  },
  "settings.config.piPath.detected": {
    "zh-CN": "检测到：{path}",
    "en-US": "Detected: {path}",
  },
  "settings.config.piPath.missing": {
    "zh-CN": "未检测到 pi：请安装（pnpm/npm 全局或官方 standalone），或手动指定可执行文件",
    "en-US":
      "pi not detected. Install it (pnpm/npm global or official standalone), or pick the executable",
  },
  "settings.config.piPath.invalid": {
    "zh-CN": "该文件无法作为 pi 运行（未通过 --version 校验）",
    "en-US": "This file cannot run as pi (failed --version check)",
  },
  "settings.config.piPath.validated": {
    "zh-CN": "pi 校验通过：v{version}",
    "en-US": "pi check passed: v{version}",
  },
  "settings.config.validating": { "zh-CN": "校验中…", "en-US": "Validating…" },
  "settings.config.browse": { "zh-CN": "浏览…", "en-US": "Browse…" },
  "settings.config.piVersion": { "zh-CN": "pi 版本", "en-US": "pi version" },
  "settings.config.piVersion.ready": {
    "zh-CN": "已就绪：v{version}",
    "en-US": "Ready: v{version}",
  },
  "settings.config.piVersion.missing": {
    "zh-CN": "未找到 pi 或未安装",
    "en-US": "pi not found or not installed",
  },
  "settings.config.notConnected": {
    "zh-CN": "未接入",
    "en-US": "Not connected",
  },
  "settings.config.bashShell": {
    "zh-CN": "Shell（bash）",
    "en-US": "Shell (bash)",
  },
  "settings.config.gotoEnvironment": {
    "zh-CN": "去环境页配置",
    "en-US": "Configure on Environment",
  },
  "settings.config.shell.source.settings": {
    "zh-CN": "shellPath 配置",
    "en-US": "shellPath setting",
  },
  "settings.config.shell.source.gitBashDefault": {
    "zh-CN": "Git Bash 默认位置",
    "en-US": "Default Git Bash location",
  },
  "settings.config.shell.source.gitOnPath": {
    "zh-CN": "PATH 中的 Git（GIT_SHELL_PATH）",
    "en-US": "Git on PATH (GIT_SHELL_PATH)",
  },
  "settings.config.shell.fileMissing": {
    "zh-CN": "找不到所选文件。",
    "en-US": "The selected file could not be found.",
  },
  "settings.config.shell.invalidBash": {
    "zh-CN": "所选文件未通过 bash --version 校验。",
    "en-US": "The selected file failed the bash --version check.",
  },
  "settings.config.shell.resolved.invalid": {
    "zh-CN": "无法访问 shellPath 指定的文件 {path}。pi 不会自动回退，请重新选择或清除配置。",
    "en-US":
      "Cannot access the configured shellPath ({path}). pi will not fall back automatically. Choose another file or clear the setting.",
  },
  "settings.config.shell.resolved.unverified": {
    "zh-CN": "pi 找到的 {path} 未通过 bash --version 校验，请检查路径。",
    "en-US": "pi found {path}, but it failed the bash --version check. Check this path.",
  },
  "settings.config.shell.resolved.wsl": {
    "zh-CN": "pi 将使用 WSL 启动器 {path}。如需 Git Bash，请选择 Git 安装目录下的 bin\\bash.exe。",
    "en-US":
      "pi will use the WSL launcher at {path}. For Git Bash, choose bin\\bash.exe in your Git installation.",
  },
  "settings.config.shell.source.path": { "zh-CN": "PATH", "en-US": "PATH" },
  "settings.config.shell.resolved.loading": {
    "zh-CN": "正在读取探测结果…",
    "en-US": "Reading probe results…",
  },
  "settings.config.shell.resolved.found": {
    "zh-CN": "pi 将使用：{path}（来源 {source}）",
    "en-US": "pi will use: {path} (from {source})",
  },
  "settings.config.shell.resolved.missing": {
    "zh-CN": "未找到 bash：请安装 Git，或在环境页手动指定 bash.exe",
    "en-US": "bash not found. Install Git, or set bash.exe manually on the Environment page",
  },

  "settings.environment.group.terminal": {
    "zh-CN": "终端",
    "en-US": "Terminal",
  },
  "settings.environment.terminalShell": {
    "zh-CN": "PiDesk 独立终端 Shell",
    "en-US": "PiDesk terminal shell",
  },
  "settings.environment.terminalShell.description": {
    "zh-CN": "对新开终端实例生效；未找到 Git Bash 时回退 PowerShell。",
    "en-US":
      "Applies to new terminal instances. Falls back to PowerShell when Git Bash is missing.",
  },
  "settings.environment.terminalTabCompletion": {
    "zh-CN": "Tab 补全方式",
    "en-US": "Tab completion",
  },
  "settings.environment.terminalTabCompletion.cycle": {
    "zh-CN": "循环切换",
    "en-US": "Cycle",
  },
  "settings.environment.terminalTabCompletion.list": {
    "zh-CN": "列出全部",
    "en-US": "List all",
  },
  "settings.environment.terminalTabCompletion.description": {
    "zh-CN":
      "对新开终端实例生效。循环切换：按 Tab 逐个替换候选词；列出全部：按 Tab 一次铺出候选清单（PowerShell 下选中候选后需再按一次回车才执行）。",
    "en-US":
      "Applies to new terminal instances. Cycle replaces the word with each candidate on Tab; List all shows every candidate at once (in PowerShell, press Enter once more to run the selected candidate).",
  },
  "settings.environment.piShell": {
    "zh-CN": "pi 工具 Shell（bash）",
    "en-US": "Shell for pi tools (bash)",
  },
  "settings.environment.select": { "zh-CN": "选择…", "en-US": "Choose…" },
  "settings.environment.clear": { "zh-CN": "清除", "en-US": "Clear" },
  "settings.environment.firstOnPath": {
    "zh-CN": "PATH 第一位",
    "en-US": "First on PATH",
  },
  "settings.environment.shellPath.set": {
    "zh-CN": "已写入 pi 配置：shellPath = {path}",
    "en-US": "Saved to pi config: shellPath = {path}",
  },
  "settings.environment.shellPath.cleared": {
    "zh-CN": "已清除 pi 的 shellPath 配置",
    "en-US": "Cleared pi shellPath setting",
  },
  "settings.environment.shellPath.failed": {
    "zh-CN": "写入失败",
    "en-US": "Write failed",
  },

  "settings.projects.list": { "zh-CN": "项目列表", "en-US": "Project list" },
  "settings.projects.empty": { "zh-CN": "暂无项目", "en-US": "No projects" },
  "settings.projects.add": { "zh-CN": "添加项目", "en-US": "Add project" },
  "settings.projects.add.description": {
    "zh-CN": "选择本地文件夹，加入项目列表并持久化。",
    "en-US": "Pick a local folder to add to the project list and save it.",
  },
  "settings.projects.addButton": { "zh-CN": "添加…", "en-US": "Add…" },

  "settings.shortcuts.group.navigation": {
    "zh-CN": "导航",
    "en-US": "Navigation",
  },
  "settings.shortcuts.group.panels": { "zh-CN": "面板", "en-US": "Panels" },
  "settings.shortcuts.group.session": { "zh-CN": "会话", "en-US": "Session" },
  "settings.shortcuts.group.review": { "zh-CN": "审查", "en-US": "Review" },
  "settings.shortcuts.group.manage": { "zh-CN": "管理", "en-US": "Manage" },
  "settings.shortcuts.hint": {
    "zh-CN":
      "点击右侧组合键重新录入；Esc 取消。需含 Ctrl 或 Alt；剪贴板等系统组合不可占用。输入框内不触发的快捷键见各项说明。",
    "en-US":
      "Click a combo on the right to rebind; Esc cancels. Requires Ctrl or Alt; clipboard shortcuts are reserved. See each entry for whether it fires while typing.",
  },
  "settings.shortcuts.listening": {
    "zh-CN": "请按下快捷键…",
    "en-US": "Press a shortcut…",
  },
  "settings.shortcuts.needModifier": {
    "zh-CN": "请使用 Ctrl 或 Alt 与字母、数字、F1–F12 或方向键组合",
    "en-US": "Use Ctrl or Alt with a letter, digit, F1–F12, or arrow key",
  },
  "settings.shortcuts.reserved": {
    "zh-CN": "{combo} 是系统编辑快捷键，不可占用",
    "en-US": "{combo} is a system editing shortcut and cannot be reassigned",
  },
  "settings.shortcuts.conflict": {
    "zh-CN": "{combo} 已分配给「{action}」",
    "en-US": "{combo} is already assigned to “{action}”",
  },
  "settings.shortcuts.rebind": {
    "zh-CN": "重新录入{action}快捷键",
    "en-US": "Rebind shortcut for {action}",
  },
  "settings.shortcuts.reset": {
    "zh-CN": "恢复默认",
    "en-US": "Restore defaults",
  },
  "settings.shortcuts.reset.description": {
    "zh-CN": "把全部快捷键恢复为出厂组合。",
    "en-US": "Reset every shortcut to its factory combo.",
  },
  "settings.shortcuts.reset.button": { "zh-CN": "恢复默认", "en-US": "Reset" },
  "settings.shortcuts.newTask.description": {
    "zh-CN": "创建一个空白会话任务。",
    "en-US": "Start a blank session task.",
  },
  "settings.shortcuts.openFiles.description": {
    "zh-CN": "展开右侧文件 Tab 并定位到搜索框。",
    "en-US": "Open the right-side Files tab and focus the search field.",
  },
  "settings.shortcuts.toggleTerminal.description": {
    "zh-CN": "显示或隐藏底部终端；不结束终端进程。",
    "en-US": "Show or hide the bottom terminal without ending the process.",
  },
  "settings.shortcuts.toggleSidebar.description": {
    "zh-CN": "折叠或展开左侧导航。",
    "en-US": "Collapse or expand the left navigation.",
  },
  "settings.shortcuts.openCommandPalette": {
    "zh-CN": "打开命令面板",
    "en-US": "Open the command palette",
  },
  "settings.shortcuts.openCommandPalette.description": {
    "zh-CN": "弹出命令面板，搜索命令 / 会话 / 文件并直达；面板开着时同键关闭。",
    "en-US": "Open the palette to search commands, sessions and files; press again to close it.",
  },
  "settings.shortcuts.openSettings.description": {
    "zh-CN": "打开设置浮窗。",
    "en-US": "Open the settings dialog.",
  },
  "settings.shortcuts.goSession.description": {
    "zh-CN": "回到会话页。",
    "en-US": "Go to the session page.",
  },
  "settings.shortcuts.goExtensions.description": {
    "zh-CN": "打开扩展页。",
    "en-US": "Open the extensions page.",
  },
  "settings.shortcuts.goScheduled.description": {
    "zh-CN": "打开定时任务页。",
    "en-US": "Open the scheduled tasks page.",
  },
  "settings.shortcuts.toggleRightSidebar.description": {
    "zh-CN": "显示或隐藏右侧上下文面板。",
    "en-US": "Show or hide the right context sidebar.",
  },
  "settings.shortcuts.openReview.description": {
    "zh-CN": "打开代码审查（停靠或浮窗随当前形态）。",
    "en-US": "Open code review (docked or floating, per current mode).",
  },
  "settings.shortcuts.rollbackLastRound.description": {
    "zh-CN": "把上一轮 Agent 触碰过的文件还原到任务开始前；先弹确认。",
    "en-US": "Restore files touched by the last agent round; asks for confirmation first.",
  },
  "settings.shortcuts.nextSession.description": {
    "zh-CN": "按侧栏顺序切到下一个会话（环绕）。",
    "en-US": "Switch to the next session in sidebar order (wraps around).",
  },
  "settings.shortcuts.prevSession.description": {
    "zh-CN": "按侧栏顺序切到上一个会话（环绕）。",
    "en-US": "Switch to the previous session in sidebar order (wraps around).",
  },

  "settings.about.group.version": { "zh-CN": "版本", "en-US": "Version" },
  "settings.about.pideskVersion": {
    "zh-CN": "PiDesk 版本",
    "en-US": "PiDesk version",
  },
  "settings.about.executablePath": {
    "zh-CN": "可执行文件：{path}",
    "en-US": "Executable: {path}",
  },
  "settings.about.checkUpdates": {
    "zh-CN": "检查更新",
    "en-US": "Check for updates",
  },
  "settings.about.update.checking": {
    "zh-CN": "检查中…",
    "en-US": "Checking…",
  },
  "settings.about.update.checked": {
    "zh-CN": "已检查",
    "en-US": "Checked",
  },
  "settings.about.update.upToDate": {
    "zh-CN": "已是最新版本",
    "en-US": "You're up to date",
  },
  "settings.about.update.available": {
    "zh-CN": "发现新版本 v{version}",
    "en-US": "Update available: v{version}",
  },
  "settings.about.update.download": {
    "zh-CN": "下载并安装",
    "en-US": "Download and install",
  },
  "settings.about.update.openDownloads": {
    "zh-CN": "打开下载页",
    "en-US": "Open downloads",
  },
  "settings.about.update.downloading": {
    "zh-CN": "正在下载… {percent}%",
    "en-US": "Downloading… {percent}%",
  },
  "settings.about.update.downloadingBytes": {
    "zh-CN": "正在下载… {percent}% · {bytes}",
    "en-US": "Downloading… {percent}% · {bytes}",
  },
  "settings.about.update.downloaded": {
    "zh-CN": "安装包已就绪，重启后完成更新",
    "en-US": "Installer ready — restart to finish updating",
  },
  "settings.about.update.installNow": {
    "zh-CN": "立即重启安装",
    "en-US": "Restart and install",
  },
  "settings.about.update.error": {
    "zh-CN": "更新检查失败：{message}",
    "en-US": "Update check failed: {message}",
  },
  "settings.about.update.badge": {
    "zh-CN": "有更新",
    "en-US": "Update",
  },
  "settings.about.update.releaseNotes": {
    "zh-CN": "查看发布说明",
    "en-US": "View release notes",
  },
  "settings.about.group.openSource": {
    "zh-CN": "开源",
    "en-US": "Open source",
  },
  "settings.about.repo.pidesk": {
    "zh-CN": "PiDesk 开源地址",
    "en-US": "PiDesk repository",
  },
  "settings.about.repo.pi": {
    "zh-CN": "pi 开源地址",
    "en-US": "pi repository",
  },

  "settings.models.defaultModel": {
    "zh-CN": "默认模型",
    "en-US": "Default model",
  },
  "settings.models.defaultModel.descriptionActive": {
    "zh-CN": "选择后立即切换当前会话的模型，并保存为默认模型。",
    "en-US": "Your selection applies to the current session and is saved as the default.",
  },
  "settings.models.defaultModel.descriptionIdle": {
    "zh-CN": "从激活凭据的可用模型中选择新会话的默认模型。",
    "en-US":
      "Choose a default for new sessions from the models available to the active credential.",
  },
  "settings.models.selectModel": {
    "zh-CN": "选择模型",
    "en-US": "Select model",
  },
  "settings.models.loading": {
    "zh-CN": "正在加载可用模型和模型能力…",
    "en-US": "Loading available models and their capabilities…",
  },
  "settings.models.empty": {
    "zh-CN": "暂无可用模型，请检查激活凭据",
    "en-US": "No models available. Check the active credential",
  },
  "settings.models.current": { "zh-CN": "当前", "en-US": "Current" },
  "settings.models.refresh": {
    "zh-CN": "刷新可用模型和模型能力",
    "en-US": "Refresh available models and their capabilities",
  },
  "settings.models.applied.deferred": {
    "zh-CN": "已保存默认模型：{key}（当前会话未加载，新会话生效）",
    "en-US":
      "Saved default model: {key} (not loaded in the current session; applies to new sessions)",
  },
  "settings.models.applied.switched": {
    "zh-CN": "已切换模型：{key}",
    "en-US": "Switched model: {key}",
  },
  "settings.models.applied.saved": {
    "zh-CN": "已保存默认模型：{key}",
    "en-US": "Saved default model: {key}",
  },
  "settings.models.applyFailed": {
    "zh-CN": "模型切换失败",
    "en-US": "Failed to switch model",
  },
  "settings.models.group.credentials": {
    "zh-CN": "已保存的凭据",
    "en-US": "Saved credentials",
  },
  "settings.models.credentials.hintBefore": {
    "zh-CN": "同一厂商可添加多份命名凭据（如公司 / 个人），激活后密钥写入",
    "en-US":
      "Keep multiple named credentials per provider (e.g. work / personal). Activating one writes the key to",
  },
  "settings.models.credentials.hintAfter": {
    "zh-CN":
      "对应的标准键。注册表保存在 PiDesk 数据目录。官方源使用固定端点；New API 可自定义 Base URL 与协议。",
    "en-US":
      " the matching standard key. The registry lives in the PiDesk data folder. Official sources use fixed endpoints; New API can set a custom Base URL and protocol.",
  },
  "settings.models.credential.create": {
    "zh-CN": "新增凭据",
    "en-US": "Add credential",
  },
  "settings.models.credential.activate": {
    "zh-CN": "激活",
    "en-US": "Activate",
  },
  "settings.models.credential.edit": { "zh-CN": "编辑", "en-US": "Edit" },
  "settings.models.credential.activeBadge": {
    "zh-CN": "激活",
    "en-US": "Active",
  },
  "settings.models.credential.expired": {
    "zh-CN": "已过期",
    "en-US": "Expired",
  },
  "settings.models.credential.preferred": {
    "zh-CN": "偏好 {model}",
    "en-US": "Prefers {model}",
  },
  "settings.models.credential.activatedNeedModel": {
    "zh-CN": "已激活凭据：{name}，请在下方确认默认模型",
    "en-US": "Activated credential: {name}. Confirm the default model below",
  },
  "settings.models.credential.activated": {
    "zh-CN": "已激活凭据：{name}",
    "en-US": "Activated credential: {name}",
  },
  "settings.models.credential.activateFailed": {
    "zh-CN": "激活失败",
    "en-US": "Activation failed",
  },
  "settings.models.credential.removed": {
    "zh-CN": "已移除凭据：{name}",
    "en-US": "Removed credential: {name}",
  },
  "settings.models.credential.removeFailed": {
    "zh-CN": "移除失败",
    "en-US": "Remove failed",
  },
  "settings.models.credential.updated": {
    "zh-CN": "已更新凭据：{name}",
    "en-US": "Updated credential: {name}",
  },
  "settings.models.credential.added": {
    "zh-CN": "已添加凭据：{name}",
    "en-US": "Added credential: {name}",
  },
  "settings.models.credential.saveFailed": {
    "zh-CN": "保存凭据失败",
    "en-US": "Failed to save credential",
  },
  "settings.models.credential.providerLabel": {
    "zh-CN": "厂商 / 网关",
    "en-US": "Provider or gateway",
  },
  "settings.models.credential.nameRequired": {
    "zh-CN": "请填写凭据名称",
    "en-US": "Enter a credential name",
  },
  "settings.models.credential.apiKeyRequired": {
    "zh-CN": "新增凭据必须填写 API Key",
    "en-US": "New credentials need an API key",
  },
  "settings.models.credential.baseUrlRequired": {
    "zh-CN": "New API 必须填写自定义 Base URL",
    "en-US": "New API requires a custom Base URL",
  },
  "settings.models.credential.empty": {
    "zh-CN": "暂无凭据，点击「新增凭据」写入 API Key",
    "en-US": "No credentials yet. Click Add credential to enter an API key",
  },
  "settings.models.credential.editTitle": {
    "zh-CN": "编辑凭据：{name}",
    "en-US": "Edit credential: {name}",
  },
  "settings.models.credential.namePlaceholder": {
    "zh-CN": "如 DeepSeek 公司",
    "en-US": "e.g. DeepSeek work",
  },
  "settings.models.credential.apiKeyPlaceholder": {
    "zh-CN": "粘贴 API Key",
    "en-US": "Paste API key",
  },
  "settings.models.credential.baseUrlPlaceholder": {
    "zh-CN": "https://api.example.com",
    "en-US": "https://api.example.com",
  },
  "settings.models.credential.apiTypeLabel": {
    "zh-CN": "API 协议",
    "en-US": "API protocol",
  },
  "settings.models.credential.preferredModelPlaceholder": {
    "zh-CN": "模型 ID，如 claude-sonnet-4-5",
    "en-US": "Model ID, e.g. claude-sonnet-4-5",
  },
  "settings.models.credential.saving": {
    "zh-CN": "保存中…",
    "en-US": "Saving…",
  },
  "settings.models.credential.registry": {
    "zh-CN": "注册表：{path}",
    "en-US": "Registry: {path}",
  },
  "settings.models.credential.originPiBadge": {
    "zh-CN": "来自 pi",
    "en-US": "From pi",
  },
  "settings.models.credential.sourceMissingBadge": {
    "zh-CN": "pi 中已失效",
    "en-US": "Missing in pi",
  },
  "settings.models.credential.unlinked": {
    "zh-CN": "已取消继承「{name}」，pi 登录保持不变",
    "en-US": "Stopped inheriting “{name}”; pi login is unchanged",
  },

  /* 凭据二级浮窗（docs/design/128）：字段 label 与说明成对，校验改内联，文案不再靠 placeholder 自解释 */
  "settings.models.credential.nameLabel": {
    "zh-CN": "凭据名称",
    "en-US": "Credential name",
  },
  "settings.models.credential.apiKeyLabel": {
    "zh-CN": "API Key",
    "en-US": "API key",
  },
  "settings.models.credential.baseUrlLabel": {
    "zh-CN": "Base URL",
    "en-US": "Base URL",
  },
  "settings.models.credential.gatewayOptionHint": {
    "zh-CN": "需要 Base URL",
    "en-US": "Needs a Base URL",
  },
  "settings.models.credential.modelLabel": {
    "zh-CN": "偏好默认模型",
    "en-US": "Preferred default model",
  },
  "settings.models.credential.modelNone": {
    "zh-CN": "不指定（沿用当前默认）",
    "en-US": "Not set (keep the current default)",
  },
  "settings.models.credential.modelManual": {
    "zh-CN": "手动填写模型 ID",
    "en-US": "Type a model ID",
  },
  "settings.models.credential.modelFromList": {
    "zh-CN": "从列表选择",
    "en-US": "Pick from the list",
  },
  "settings.models.credential.changedGatewayKeyRequired": {
    "zh-CN": "网关地址已更换，请重新输入 API Key 后刷新。",
    "en-US": "The gateway has changed. Re-enter the API key to refresh models.",
  },
  "settings.models.credential.modelRefresh": {
    "zh-CN": "刷新当前凭据的模型列表",
    "en-US": "Refresh models for this credential",
  },
  "settings.models.credential.modelRefreshing": {
    "zh-CN": "正在刷新当前凭据的模型列表…",
    "en-US": "Refreshing models for this credential…",
  },
  "settings.models.credential.modelEmpty": {
    "zh-CN": "当前凭据未返回可用模型，可手动填写模型 ID。",
    "en-US": "This credential returned no models. You can type a model ID instead.",
  },
  "settings.models.credential.modelRefreshFailed": {
    "zh-CN": "无法读取当前凭据的模型列表。",
    "en-US": "Could not read models for this credential.",
  },
  "settings.models.credential.save": {
    "zh-CN": "保存凭据",
    "en-US": "Save credential",
  },
  "settings.models.credential.required": {
    "zh-CN": "必填",
    "en-US": "required",
  },
  "settings.models.credential.apiKeyKeep": {
    "zh-CN": "{mask}（留空保留原密钥）",
    "en-US": "{mask} (leave blank to keep the saved key)",
  },
  "settings.models.credential.apiKeyUnavailable": {
    "zh-CN": "无法查看这份凭据的 API Key。",
    "en-US": "The API key for this credential is unavailable.",
  },
  "settings.models.credential.apiKeyReveal": {
    "zh-CN": "显示密钥",
    "en-US": "Show key",
  },
  "settings.models.credential.apiKeyHide": {
    "zh-CN": "隐藏密钥",
    "en-US": "Hide key",
  },
  "settings.models.credential.footerNote": {
    "zh-CN": "保存不会切换当前正在使用的凭据，要生效请在列表点「激活」。",
    "en-US":
      "Saving does not switch the credential in use. Click Activate in the list to apply it.",
  },
  "settings.models.credential.removing": {
    "zh-CN": "移除中…",
    "en-US": "Removing…",
  },
  "settings.models.credential.removeConfirm.title": {
    "zh-CN": "移除这份凭据？",
    "en-US": "Remove this credential?",
  },
  "settings.models.credential.removeConfirm.message": {
    "zh-CN": "将删除「{name}」及其保存在本机的密钥，移除后无法恢复。",
    "en-US": "Deletes “{name}” and the key stored on this machine. This can't be undone.",
  },
  "settings.models.credential.removeConfirm.inherited": {
    "zh-CN": "「{name}」是从 pi 继承的登录；取消继承不会改动 pi 侧的登录。",
    "en-US": "“{name}” is inherited from a pi login. Unlinking leaves that login unchanged.",
  },

  "settings.models.inherit.title": {
    "zh-CN": "从 pi 继承",
    "en-US": "Inherit from pi",
  },
  "settings.models.inherit.description": {
    "zh-CN": "pi CLI 中已登录、但 PiDesk 尚未收录的凭据。导入只建立引用，不会修改 pi 的登录文件。",
    "en-US":
      "Credentials already signed in through pi CLI but not listed here yet. Importing only links them; pi's login files are left untouched.",
  },
  "settings.models.inherit.import": {
    "zh-CN": "导入",
    "en-US": "Import",
  },
  "settings.models.inherit.imported": {
    "zh-CN": "已继承「{name}」",
    "en-US": "Inherited “{name}”",
  },
  "settings.models.inherit.importFailed": {
    "zh-CN": "导入失败",
    "en-US": "Import failed",
  },

  "settings.models.overrides.title": {
    "zh-CN": "模型能力",
    "en-US": "Model capabilities",
  },
  "settings.models.overrides.sectionHint": {
    "zh-CN": "默认值来自模型目录，可能不准。改完立即生效。",
    "en-US": "Defaults come from the model catalog and may be wrong. Changes apply immediately.",
  },
  "settings.models.overrides.searchPlaceholder": {
    "zh-CN": "搜索模型名称、ID 或来源",
    "en-US": "Search by model name, ID or source",
  },
  "settings.models.overrides.filterLabel": {
    "zh-CN": "覆盖项筛选",
    "en-US": "Override filter",
  },
  "settings.models.overrides.filterAll": {
    "zh-CN": "全部",
    "en-US": "All",
  },
  "settings.models.overrides.filterModified": {
    "zh-CN": "已修改",
    "en-US": "Modified",
  },
  "settings.models.overrides.filterReview": {
    "zh-CN": "待确认",
    "en-US": "Needs review",
  },
  "settings.models.overrides.currentBadge": {
    "zh-CN": "当前",
    "en-US": "Current",
  },
  "settings.models.overrides.showAll": {
    "zh-CN": "展开全部 {count} 个",
    "en-US": "Show all {count}",
  },
  "settings.models.overrides.collapse": {
    "zh-CN": "收起",
    "en-US": "Collapse",
  },
  "settings.models.overrides.noMatch": {
    "zh-CN": "没有匹配的模型",
    "en-US": "No matching models",
  },
  "settings.models.overrides.modelField": {
    "zh-CN": "模型",
    "en-US": "Model",
  },
  "settings.models.overrides.windowField": {
    "zh-CN": "上下文窗口",
    "en-US": "Context window",
  },
  "settings.models.overrides.maxTokensField": {
    "zh-CN": "输出上限",
    "en-US": "Output limit",
  },
  "settings.models.overrides.maxTokensHint": {
    "zh-CN": "单次回复的生成预算，思考内容也计入。",
    "en-US": "Output budget per reply; thinking counts toward it.",
  },
  "settings.models.overrides.inputField": {
    "zh-CN": "多模态",
    "en-US": "Input",
  },
  "settings.models.overrides.inputImages": {
    "zh-CN": "支持图片",
    "en-US": "Images",
  },
  "settings.models.overrides.inputText": {
    "zh-CN": "纯文本",
    "en-US": "Text only",
  },
  "settings.models.overrides.thinkingField": {
    "zh-CN": "思考档位",
    "en-US": "Thinking levels",
  },
  "settings.models.overrides.thinkingHint": {
    "zh-CN": "拖动选择该模型最高支持到哪一档；输入栏会显示对应档位。",
    "en-US":
      "Drag to choose the highest thinking level this model supports; the composer shows the matching level.",
  },
  "settings.models.overrides.thinkingNonPrefix": {
    "zh-CN": "当前档位不连续，保存后会改为从「关闭」起的连续档位。",
    "en-US":
      "The current levels are non-contiguous; saving changes them to a contiguous range starting at Off.",
  },
  "settings.models.overrides.thinkingOff": {
    "zh-CN": "不支持",
    "en-US": "Not supported",
  },
  "settings.models.overrides.thinkingLabel": {
    "zh-CN": "{model} 的思考档位",
    "en-US": "Thinking levels for {model}",
  },
  "settings.models.overrides.resetThinkingAria": {
    "zh-CN": "恢复 {model} 的思考档位默认值",
    "en-US": "Reset thinking levels for {model}",
  },
  "settings.models.overrides.usingDefault": {
    "zh-CN": "未修改，沿用默认 {value}",
    "en-US": "Using default {value}",
  },
  "settings.models.overrides.useDefault": {
    "zh-CN": "用默认值",
    "en-US": "Use default",
  },
  "settings.models.overrides.customWindowPlaceholder": {
    "zh-CN": "自定义数值（tokens）",
    "en-US": "Custom value (tokens)",
  },
  "settings.models.overrides.customMaxTokensPlaceholder": {
    "zh-CN": "自定义数值（tokens）",
    "en-US": "Custom value (tokens)",
  },
  "settings.models.overrides.windowLabel": {
    "zh-CN": "{model} 的上下文窗口",
    "en-US": "Context window for {model}",
  },
  "settings.models.overrides.maxTokensLabel": {
    "zh-CN": "{model} 的输出上限",
    "en-US": "Output limit for {model}",
  },
  "settings.models.overrides.inputLabel": {
    "zh-CN": "{model} 的多模态",
    "en-US": "Image support for {model}",
  },
  "settings.models.overrides.resetWindowAria": {
    "zh-CN": "恢复 {model} 的上下文窗口默认值",
    "en-US": "Reset context window for {model}",
  },
  "settings.models.overrides.resetMaxTokensAria": {
    "zh-CN": "恢复 {model} 的输出上限默认值",
    "en-US": "Reset output limit for {model}",
  },
  "settings.models.overrides.resetInputAria": {
    "zh-CN": "恢复 {model} 的多模态默认值",
    "en-US": "Reset image support for {model}",
  },
  "settings.models.overrides.invalidWindow": {
    "zh-CN": "需为正整数",
    "en-US": "Must be a positive integer",
  },
  "settings.models.overrides.invalidMaxTokens": {
    "zh-CN": "需为正整数",
    "en-US": "Must be a positive integer",
  },
  "settings.models.overrides.savedLive": {
    "zh-CN": "已保存，当前会话已生效",
    "en-US": "Saved — live sessions reloaded",
  },
  "settings.models.overrides.savedIdle": {
    "zh-CN": "已保存，新会话生效",
    "en-US": "Saved — applies to new sessions",
  },
  "settings.models.overrides.savedBusy": {
    "zh-CN": "已保存；运行中的会话重开后生效",
    "en-US": "Saved — running sessions apply after reopen",
  },
  "settings.models.overrides.saveFailed": {
    "zh-CN": "保存失败",
    "en-US": "Failed to save",
  },

  "settings.extensions.selectiveLoadUnsupported": {
    "zh-CN": "当前 pi 版本不支持独立加载扩展设置，请升级后重试。",
    "en-US": "This pi version can't load extension settings independently. Upgrade and try again.",
  },
  "settings.extensions.connectFailed": {
    "zh-CN": "扩展设置连接失败：{error}",
    "en-US": "Failed to connect to extension settings: {error}",
  },
  "settings.extensions.connected": {
    "zh-CN": "扩展设置已连接",
    "en-US": "Extension settings connected",
  },
  "settings.extensions.connecting": {
    "zh-CN": "正在连接扩展设置…",
    "en-US": "Connecting to extension settings…",
  },
  "settings.extensions.noneRunnable": {
    "zh-CN": "暂无可独立运行的扩展设置",
    "en-US": "No extension settings can run independently",
  },
  "settings.extensions.workerFailed": {
    "zh-CN": "Worker 启动失败",
    "en-US": "Worker failed to start",
  },
  "settings.extensions.providedSettings": {
    "zh-CN": "扩展提供的设置",
    "en-US": "Settings from extensions",
  },
  "settings.extensions.opened": { "zh-CN": "已打开", "en-US": "Opened" },
  "settings.extensions.autoLoad": {
    "zh-CN": "打开设置页时自动加载",
    "en-US": "Loads automatically when settings open",
  },
  "settings.extensions.opening": { "zh-CN": "打开中…", "en-US": "Opening…" },
  "settings.extensions.diagnostics": {
    "zh-CN": "Manifest 诊断",
    "en-US": "Manifest diagnostics",
  },
  "settings.extensions.empty": {
    "zh-CN": "当前没有已连接的扩展设置。部分扩展需要先在会话中使用，才能打开其设置。",
    "en-US":
      "No connected extension settings. Some extensions need to be used in a session before their settings can open.",
  },
  "settings.extensions.entry.package": {
    "zh-CN": "（{id}）",
    "en-US": " ({id})",
  },
  "settings.extensions.entry.description": {
    "zh-CN": " — {description}",
    "en-US": " — {description}",
  },
  "settings.extensions.entry.workerSafe": {
    "zh-CN": " · Worker",
    "en-US": " · Worker",
  },

  "settings.section.startup": { "zh-CN": "启动动画", "en-US": "Startup animation" },
  "settings.startup.group.play": { "zh-CN": "播放", "en-US": "Playback" },
  "settings.startup.enabled": { "zh-CN": "启动动画", "en-US": "Startup animation" },
  "settings.startup.enabled.description": {
    "zh-CN": "关闭后启动直接进入主界面。",
    "en-US": "When off, the app opens straight into the main window.",
  },
  "settings.startup.speed": { "zh-CN": "速度", "en-US": "Speed" },
  "settings.startup.speed.description": {
    "zh-CN": "整段动画的快慢；1× 约 4 秒。",
    "en-US": "Pace of the whole sequence; about 4 seconds at 1×.",
  },
  "settings.startup.group.logo": { "zh-CN": "标识", "en-US": "Logo" },
  "settings.startup.logo": { "zh-CN": "标识图片", "en-US": "Logo image" },
  "settings.startup.logo.description": {
    "zh-CN":
      "支持 SVG / PNG / JPG / WebP，≤ 128 KB；留空使用内置 pi 标志。深色背景下建议用白色或透明底图标。",
    "en-US":
      "SVG / PNG / JPG / WebP up to 128 KB. Leave empty for the built-in pi mark; white or transparent artwork works best on black.",
  },
  "settings.startup.logo.choose": { "zh-CN": "选择图片", "en-US": "Choose image" },
  "settings.startup.logo.reset": { "zh-CN": "恢复内置", "en-US": "Use built-in" },
  "settings.startup.logoSize": { "zh-CN": "标识大小", "en-US": "Logo size" },
  "settings.startup.logoSize.description": {
    "zh-CN": "64 – 240 px；内置标志与自定义图片共用。",
    "en-US": "64 – 240 px, shared by the built-in mark and custom images.",
  },
  "settings.startup.logo.invalidType": {
    "zh-CN": "只支持 SVG / PNG / JPG / WebP 图片。",
    "en-US": "Only SVG / PNG / JPG / WebP images are supported.",
  },
  "settings.startup.logo.tooLarge": {
    "zh-CN": "图片不能超过 128 KB。",
    "en-US": "The image must be 128 KB or smaller.",
  },
  "settings.startup.logo.readFailed": {
    "zh-CN": "图片读取失败。",
    "en-US": "Could not read the image.",
  },
  "settings.startup.group.text": { "zh-CN": "开屏文案", "en-US": "Splash text" },
  "settings.startup.text": { "zh-CN": "三行文案", "en-US": "Three lines" },
  "settings.startup.text.description": {
    "zh-CN": "留空则不显示该行。",
    "en-US": "Clear a line to hide it.",
  },
  "settings.startup.textZh": { "zh-CN": "中文", "en-US": "Chinese" },
  "settings.startup.textEn": { "zh-CN": "英文", "en-US": "English" },
  "settings.startup.textSub": { "zh-CN": "小字", "en-US": "Caption" },
  "settings.startup.group.font": { "zh-CN": "字体", "en-US": "Font" },
  "settings.startup.fontPreset": { "zh-CN": "开屏字体", "en-US": "Splash font" },
  "settings.startup.fontPreset.description": {
    "zh-CN": "中文名与英文大字使用的字体；小字固定等宽。",
    "en-US": "Font for the Chinese and English lines; the caption stays monospace.",
  },
  "settings.startup.fontPreset.segoe": { "zh-CN": "Segoe UI", "en-US": "Segoe UI" },
  "settings.startup.fontPreset.yahei": { "zh-CN": "微软雅黑", "en-US": "Microsoft YaHei" },
  "settings.startup.fontPreset.dengxian": { "zh-CN": "等线", "en-US": "DengXian" },
  "settings.startup.fontPreset.simsun": { "zh-CN": "宋体", "en-US": "SimSun" },
  "settings.startup.fontPreset.arial": { "zh-CN": "Arial", "en-US": "Arial" },
  "settings.startup.fontPreset.cascadia": {
    "zh-CN": "Cascadia Mono",
    "en-US": "Cascadia Mono",
  },
  "settings.startup.save": { "zh-CN": "保存", "en-US": "Save" },
  "settings.startup.saving": { "zh-CN": "保存中…", "en-US": "Saving…" },
  "settings.startup.preview": { "zh-CN": "立即预览", "en-US": "Preview" },
  "settings.startup.reset": { "zh-CN": "恢复默认", "en-US": "Reset" },
  "settings.startup.saved": {
    "zh-CN": "启动动画设置已保存。",
    "en-US": "Startup animation settings saved.",
  },
  "settings.startup.saveFailed": {
    "zh-CN": "启动动画设置保存失败。",
    "en-US": "Could not save startup animation settings.",
  },
});
