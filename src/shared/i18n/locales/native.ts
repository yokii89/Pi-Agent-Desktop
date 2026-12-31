import { defineMessages } from "../types";
export const nativeMessages = defineMessages({
  "native.noPlan": {
    "zh-CN": "请先用 /plan save 保存计划。",
    "en-US": "Save a plan with /plan save first.",
  },
  "native.executePlan": {
    "zh-CN": "请阅读并执行当前项目中保存的计划 {path}，按顺序落实各步骤。",
    "en-US": "Read and execute the project plan at {path}. Complete its steps in order.",
  },
  "native.title": {
    "zh-CN": "内置会话能力",
    "en-US": "Built-in session features",
  },
  "native.failed": {
    "zh-CN": "无法保存内置能力设置",
    "en-US": "Failed to save built-in feature settings",
  },
  "native.hint": {
    "zh-CN": "更改在下次启动会话进程时生效。已安装的同名扩展优先。",
    "en-US": "Changes apply when a session process starts. Installed extensions take precedence.",
  },
  "native.telegramHint": {
    "zh-CN": "启用后，新启动的会话可按 Pi 的 Telegram 配置连接账号、接收指令和同步消息。",
    "en-US":
      "New sessions can connect using your Pi Telegram settings, receive instructions and sync messages.",
  },
  "native.workflowHint": {
    "zh-CN": "需要启用子代理。每批最多并行运行 4 个任务。",
    "en-US": "Requires subagents. Runs up to four tasks in parallel.",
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
  "native.images": {
    "zh-CN": "图片生成",
    "en-US": "Image generation",
  },
  "native.newapi": {
    "zh-CN": "NewAPI 模型",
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
  "native.workflows": {
    "zh-CN": "并行工作流",
    "en-US": "Parallel workflows",
  },
  "native.telegram": {
    "zh-CN": "Telegram 消息桥接",
    "en-US": "Telegram bridge",
  },
});
