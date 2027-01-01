import { defineMessages } from "../types";
export const nativeMessages = defineMessages({
  "native.computer": { "zh-CN": "桌面操作", "en-US": "Computer use" },
  "native.computer.description": {
    "zh-CN":
      "启用前台窗口与后台控件能力。输入栏计划模式仅供查看，完全访问可执行已支持的动作；在顶栏选窗并明确共享，每个动作仍需确认。关闭后停止全部桌面共享与待执行动作。",
    "en-US":
      "Enable foreground window and background control access. Plan mode is read-only; Full access allows supported actions. Select and share a window in the titlebar, then confirm each action. Turning this off stops all desktop sharing and pending actions.",
  },
  "native.voice": { "zh-CN": "语音输入", "en-US": "Voice input" },
  "native.voice.description": {
    "zh-CN":
      "选择离线模型或本机 Whisper 服务。麦克风按钮回填草稿，也可启用绑定桌面任务的全局按住说话。",
    "en-US":
      "Use an on-device model or local Whisper server. The microphone fills your draft; global hold to talk can submit to a bound desktop task.",
  },
  "native.voice.configure": { "zh-CN": "配置语音输入", "en-US": "Configure voice input" },
  "native.noPlan": {
    "zh-CN": "请先用 /plan save 保存计划。",
    "en-US": "Save a plan with /plan save first.",
  },
  "native.executePlan": {
    "zh-CN": "请阅读并执行当前项目中保存的计划 {path}，按顺序落实各步骤。",
    "en-US": "Read and execute the project plan at {path}. Complete its steps in order.",
  },
  "native.title": {
    "zh-CN": "内置能力",
    "en-US": "Built-in features",
  },
  "native.nav": { "zh-CN": "内置能力", "en-US": "Built-in features" },
  "native.failed": {
    "zh-CN": "无法保存内置能力设置",
    "en-US": "Failed to save built-in feature settings",
  },
  "native.loadFailed": {
    "zh-CN": "无法读取内置能力设置",
    "en-US": "Could not load built-in feature settings",
  },
  "native.hint": {
    "zh-CN":
      "应用服务由 PiDesk 统一管理，后台任务关联各自会话。会话工具开关在下次启动会话进程时更新，同名扩展优先；计划文件与计划模式共用开关。",
    "en-US":
      "PiDesk manages application services; background tasks belong to their sessions. Session tool switches update on the next process start. Installed extensions take priority. Plan files and plan mode share a switch.",
  },
  "native.serviceError": {
    "zh-CN": "操作失败，请刷新后重试。",
    "en-US": "Operation failed. Refresh and retry.",
  },
  "native.skills.install": { "zh-CN": "安装", "en-US": "Install" },
  "native.skills.update": { "zh-CN": "更新", "en-US": "Update" },
  "native.skills.repair": { "zh-CN": "修复", "en-US": "Repair" },
  "native.skills.uninstall": { "zh-CN": "卸载", "en-US": "Uninstall" },
  "native.skills.doctor": { "zh-CN": "检查技能", "en-US": "Check skills" },
  "native.skills.files": { "zh-CN": "{count} 个文件", "en-US": "{count} files" },
  "native.skills.saved": {
    "zh-CN": "已处理。已有会话可用 /reload 刷新技能。",
    "en-US": "Done. Use /reload in open sessions to refresh skills.",
  },
  "native.telegram.error": {
    "zh-CN": "连接失败，请检查机器人配置、网络和会话权限。",
    "en-US": "Check your bot configuration, connection and session access.",
  },
  "native.telegram.token": { "zh-CN": "机器人令牌", "en-US": "Bot token" },
  "native.telegram.keep": {
    "zh-CN": "留空沿用已保存的令牌",
    "en-US": "Leave blank to reuse saved token",
  },
  "native.telegram.user": {
    "zh-CN": "允许访问的 Telegram 用户 ID",
    "en-US": "Allowed Telegram user ID",
  },
  "native.telegram.target": { "zh-CN": "选择项目会话", "en-US": "Select a project session" },
  "native.telegram.access": {
    "zh-CN": "该用户可以向选定会话发送指令并使用其工具。连接随应用启动恢复。",
    "en-US":
      "This user can send instructions and use tools in the selected session. PiDesk reconnects at startup.",
  },
  "native.telegram.empty": {
    "zh-CN": "请先在已添加的项目中保存一个会话。",
    "en-US": "Save a session in a configured project first.",
  },
  "native.telegram.connect": { "zh-CN": "授权并连接", "en-US": "Authorize and connect" },
  "native.telegram.configure": { "zh-CN": "配置连接", "en-US": "Configure" },
  "native.telegram.stop": { "zh-CN": "断开连接", "en-US": "Disconnect" },
  "native.telegram.refresh": { "zh-CN": "刷新状态", "en-US": "Refresh status" },
  "native.telegram.off": { "zh-CN": "未连接", "en-US": "Disconnected" },
  "native.telegram.online": { "zh-CN": "已连接", "en-US": "Connected" },
  "native.telegram.starting": { "zh-CN": "连接中", "en-US": "Connecting" },
  "native.telegram.retrying": { "zh-CN": "正在重试", "en-US": "Retrying" },
  "native.group.application": { "zh-CN": "应用级服务", "en-US": "Application services" },
  "native.group.sessionTasks": {
    "zh-CN": "与会话关联的独立任务服务",
    "en-US": "Session task services",
  },
  "native.group.runtime": { "zh-CN": "会话 Runtime", "en-US": "Session Runtime" },
  "native.planFiles": { "zh-CN": "计划文件管理", "en-US": "Plan files" },
  "native.planFiles.description": {
    "zh-CN": "将计划保存为项目文件，串行完成写入；与计划模式共用开关。",
    "en-US": "Save plans as project files with coordinated writes. Shares the plan mode switch.",
  },
  "native.tools": { "zh-CN": "工具注册与结果回传", "en-US": "Tool registration and results" },
  "native.tools.description": {
    "zh-CN": "为会话注册工具，回传执行进度和结果。",
    "en-US": "Register session tools and deliver execution progress and results.",
  },
  "native.alwaysEnabled": { "zh-CN": "始终启用", "en-US": "Always enabled" },
  "native.plan.description": {
    "zh-CN": "让助手先以只读方式查看项目，拟定并保存执行计划。",
    "en-US": "Review the project in read-only mode and save a plan.",
  },
  "native.questions.description": {
    "zh-CN": "助手需要确认细节时，你可以单选、多选或自由回答。",
    "en-US": "Pick one or more options or write your own answer.",
  },
  "native.skills.description": {
    "zh-CN": "浏览可用技能，安装、更新或修复内置技能包。",
    "en-US": "Browse, install, update or repair bundled skills.",
  },
  "native.jobs.description": {
    "zh-CN": "让耗时命令在后台运行，随时查看输出或停止作业。",
    "en-US": "Run commands in the background and inspect or stop jobs.",
  },
  "native.retry.description": {
    "zh-CN": "Qoder 或 NewAPI 模型繁忙时，稍后自动重试。",
    "en-US": "Automatically retry when Qoder or NewAPI is busy.",
  },
  "native.agents.description": {
    "zh-CN": "把子任务交给独立助手，在侧栏查看进度和结果。",
    "en-US": "Delegate tasks and track progress in the sidebar.",
  },
  "native.workflows.description": {
    "zh-CN": "让子代理同时处理最多 4 个独立任务，按原顺序返回结果。",
    "en-US": "Run up to four tasks in parallel and get results in order.",
  },
  "native.workflows.requiresAgents": {
    "zh-CN": "需先开启「子代理」",
    "en-US": "Enable Subagents first",
  },
  "native.newapi.description": {
    "zh-CN": "连接 NewAPI，获取可用模型列表并在会话中切换模型。",
    "en-US": "Connect to NewAPI to discover and switch models.",
  },
  "native.telegram.description": {
    "zh-CN": "通过已配置的 Telegram 机器人接收指令并同步会话消息。",
    "en-US": "Receive commands and sync messages via your Telegram bot.",
  },
  "nativeAgents.missing": {
    "zh-CN": "未找到子代理",
    "en-US": "Subagent not found",
  },
  "nativeAgents.duplicate": {
    "zh-CN": "子代理名称重复",
    "en-US": "Subagent name already used",
  },
  "nativeAgents.stopped": {
    "zh-CN": "已停止",
    "en-US": "Stopped",
  },
  "nativeAgents.busy": {
    "zh-CN": "最多同时运行 {limit} 个子代理",
    "en-US": "Up to {limit} concurrent subagents",
  },
  "nativeAgents.model": {
    "zh-CN": "当前会话没有可用模型",
    "en-US": "No session model available",
  },
  "nativeAgents.notRunning": {
    "zh-CN": "子代理未在运行",
    "en-US": "Subagent is not running",
  },
  "nativeAgents.limit": {
    "zh-CN": "已达到 {limit} 轮上限",
    "en-US": "Reached the limit of {limit} turns",
  },
  "nativeAgents.invalidTurns": {
    "zh-CN": "子代理轮数必须是 1 到 {limit} 之间的整数",
    "en-US": "Subagent turn limit must be an integer between 1 and {limit}",
  },
  "nativeAgents.error": {
    "zh-CN": "子代理未完成任务",
    "en-US": "Subagent failed to complete the task",
  },
  "nativeAgents.empty": {
    "zh-CN": "还没有子代理任务",
    "en-US": "No subagent tasks yet",
  },
  "nativeAgents.stop": {
    "zh-CN": "停止任务",
    "en-US": "Stop task",
  },
  "nativeQuestions.other": {
    "zh-CN": "自由回答",
    "en-US": "Write an answer",
  },
  "nativeQuestions.done": {
    "zh-CN": "完成选择",
    "en-US": "Finish selection",
  },
  "native.newapi": {
    "zh-CN": "NewAPI 配置与模型目录",
    "en-US": "NewAPI models",
  },
  "native.retry": {
    "zh-CN": "模型繁忙重试",
    "en-US": "Retry busy models",
  },
  "native.jobs": {
    "zh-CN": "Bash 后台作业",
    "en-US": "Background Bash jobs",
  },
  "native.questions": {
    "zh-CN": "结构化提问",
    "en-US": "Questionnaires",
  },
  "native.plan": {
    "zh-CN": "计划模式",
    "en-US": "Plan mode",
  },
  "native.skills": {
    "zh-CN": "技能管理",
    "en-US": "Skill management",
  },
  "native.agents": {
    "zh-CN": "子代理",
    "en-US": "Subagents",
  },
  "nativeAgents.panelHint": {
    "zh-CN": "查看子代理的任务进度和输出",
    "en-US": "View subagent progress and output",
  },
  "native.workflows": {
    "zh-CN": "并行工作流",
    "en-US": "Parallel workflows",
  },
  "native.telegram": {
    "zh-CN": "Telegram 消息桥接",
    "en-US": "Telegram bridge",
  },
});
