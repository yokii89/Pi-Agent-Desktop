import { defineMessages } from "../types";
export const computerMessages = defineMessages({
  "computer.task.legacyResult": {
    "zh-CN": "此记录未包含逐窗口阶段明细。",
    "en-US": "This record does not include per-window stage details.",
  },
  "computer.task.checkFailed": {
    "zh-CN": "当前界面与预期结果不符。请核对已填写的内容，必要时补充要求后继续。",
    "en-US":
      "The current interface does not match the expected result. Review entered content and adjust the request if needed.",
  },
  "computer.task.executionMissing": {
    "zh-CN":
      "本次没有可确认的执行结果。只读观察和文字建议不会记为自动完成；需要操作时请检查访问模式并发送新要求。",
    "en-US":
      "There is no confirmed execution result. Read-only observations and written advice do not count as automatic completion. Check access mode and send a new request if control is needed.",
  },
  "computer.task.progressMissing": {
    "zh-CN": "尚未观察到所需变化。请检查应用中的实际结果，避免重复提交或重复操作。",
    "en-US":
      "The required change has not been observed. Check the actual app result before submitting or performing an action again.",
  },
  "computer.task.reviewIncomplete": {
    "zh-CN": "结果核对未完成。已输入的内容仍在应用中；稍后可要求助手重新检查，或自行核对。",
    "en-US":
      "The result check did not finish. Entered content remains in the app. Ask the assistant to inspect it again later, or check it yourself.",
  },
  "computer.task.targetsMissing": {
    "zh-CN": "还有操作过的应用未核对。请保持相关窗口可用，并要求助手检查整件任务的结果。",
    "en-US":
      "Some apps that were changed still need checking. Keep the related windows available and ask the assistant to inspect the full task.",
  },
  "computer.task.originalGoal": { "zh-CN": "原任务：", "en-US": "Original task:" },
  "computer.task.checkpoint": {
    "zh-CN": "本阶段已核对，任务继续中",
    "en-US": "Stage checked; task continues",
  },
  "computer.task.unverified": {
    "zh-CN": "尚未确认任务完成",
    "en-US": "Task completion unconfirmed",
  },
  "computer.pause.manual": {
    "zh-CN": "任务已由你暂停，准备好后可以继续。",
    "en-US": "You paused this task. Resume when ready.",
  },
  "computer.task.ready": { "zh-CN": "等待任务", "en-US": "Ready for a task" },
  "computer.task.thinking": { "zh-CN": "正在处理", "en-US": "Working" },
  "computer.task.observing": { "zh-CN": "正在查看界面", "en-US": "Checking the app" },
  "computer.task.acting": { "zh-CN": "正在操作", "en-US": "Controlling the app" },
  "computer.task.verifying": { "zh-CN": "正在核对结果", "en-US": "Checking results" },
  "computer.task.completed": { "zh-CN": "已核对完成", "en-US": "Completed and checked" },
  "computer.task.ended": { "zh-CN": "任务已结束", "en-US": "Task ended" },
  "computer.task.pause": { "zh-CN": "暂停任务", "en-US": "Pause task" },
  "computer.task.resumeHint": {
    "zh-CN": "已填写的内容保留。继续后，助手会先检查当前界面，再决定下一步。",
    "en-US":
      "Entered content remains in the app. On resume, the assistant checks the current screen before proceeding.",
  },
  "computer.task.controlHint": {
    "zh-CN": "助手正在处理原任务。使用键鼠会暂停操作，你也可以随时暂停或结束任务。",
    "en-US":
      "The assistant is working on your task. Mouse or keyboard use pauses control. You can pause or end the task at any time.",
  },
  "computer.task.readHint": {
    "zh-CN": "本次仅只读观察和文字建议，应用中的操作由你完成。",
    "en-US":
      "This task provides read-only observations and written advice. You carry out actions in the app.",
  },
  "computer.task.stageCount": {
    "zh-CN": "已核对 {checked} / {total} 个窗口的阶段结果",
    "en-US": "Checked outcomes in {checked} of {total} windows",
  },
  "computer.task.stage.pending": { "zh-CN": "待核对", "en-US": "Needs checking" },
  "computer.task.stage.verified": { "zh-CN": "阶段已核对", "en-US": "Stage checked" },
  "computer.task.stage.unverified": { "zh-CN": "尚未确认完成", "en-US": "Completion unconfirmed" },
  "computer.task.noVerifiedResult": {
    "zh-CN": "尚无已核对的执行结果。",
    "en-US": "No checked execution results are available.",
  },
  "computer.task.partialHint": {
    "zh-CN": "阶段核对不代表整件任务完成。请查看待核对内容，再决定是否继续。",
    "en-US":
      "Checked stages do not confirm the full task. Review the remaining outcomes before continuing.",
  },
  "computer.task.recentStages": {
    "zh-CN": "此处显示最近的窗口结果，完整过程可在会话记录中查看。",
    "en-US":
      "Recent window outcomes are shown here. The full process remains in conversation history.",
  },
  "computer.task.steps": {
    "zh-CN": "查看操作记录（{count} 步）",
    "en-US": "View action history ({count} steps)",
  },
  "computer.task.otherSession": {
    "zh-CN": "此任务属于原会话，切换页面不会转移或结束任务。",
    "en-US": "This task belongs to its original conversation. Navigation does not move or end it.",
  },
  "computer.task.return": { "zh-CN": "返回任务", "en-US": "Return to task" },
  "computer.task.returnFailed": {
    "zh-CN": "无法打开原会话。你仍可从顶栏停止任务。",
    "en-US": "Could not open the original conversation. Stop remains available in the titlebar.",
  },
  "computer.task.supplement": { "zh-CN": "补充要求", "en-US": "Adjust request" },
  "computer.task.adjustHint": {
    "zh-CN":
      "任务已暂停。写下补充要求，存入草稿时会结束本次执行；检查草稿并发送后，助手将重新检查结果再继续。",
    "en-US":
      "The task is paused. Add your changes below. Saving to the draft ends this run; review and send the draft to continue after checking the results.",
  },
  "computer.task.adjustSave": {
    "zh-CN": "结束本次执行并存入草稿",
    "en-US": "End this run and save to draft",
  },
  "computer.task.adjustDraft": {
    "zh-CN": "补充已存入原会话草稿，请检查后发送。",
    "en-US": "Changes are in the original conversation's draft. Review before sending.",
  },
  "computer.task.continuePrompt": {
    "zh-CN": "请先检查上次已完成的内容，再按以下补充继续原任务，避免重复执行：",
    "en-US":
      "Check the previous results, then continue the original task with these changes. Avoid repeating completed actions:",
  },
  "computer.task.current": { "zh-CN": "当前任务", "en-US": "Current task" },
  "computer.task.latest": { "zh-CN": "上次任务", "en-US": "Previous task" },
  "computer.task.foregroundHint": {
    "zh-CN": "通过窗口画面操作，会按需切换窗口并使用键鼠。你使用键鼠时任务会暂停。",
    "en-US":
      "Uses window screenshots and may switch windows and use the mouse or keyboard. Your input pauses the task.",
  },
  "computer.task.backgroundHint": {
    "zh-CN":
      "只使用应用提供的控件文字，不截图，也不主动切换窗口。兼容性有限；你使用键鼠时，执行仍会暂停。",
    "en-US":
      "Uses app control text without screenshots or requesting focus. Compatibility is limited; your input still pauses execution.",
  },
  "computer.task.busy": {
    "zh-CN": "另一个桌面任务正在占用电脑，请从顶栏返回该任务，或先结束它。",
    "en-US":
      "Another desktop task is using the computer. Return to it from the titlebar, or end it first.",
  },
  "computer.task.endedHint": {
    "zh-CN": "这次执行已经结束。请在原会话发送新指令，助手会先重新检查界面。",
    "en-US":
      "This run has ended. Send a new instruction in the original conversation to inspect the current state before continuing.",
  },
  "computer.task.targetMissing": {
    "zh-CN": "目标窗口已关闭或发生变化。请打开需要的文档，并在对话中说明要继续的内容。",
    "en-US":
      "The target window closed or changed. Open the required document and describe what to continue in the conversation.",
  },
  "computer.task.checkAgain": {
    "zh-CN": "界面已经变化，助手需要先重新检查当前结果。",
    "en-US": "The interface changed. The assistant needs to check the current results again.",
  },
  "computer.consent.title": { "zh-CN": "启用桌面操作", "en-US": "Enable computer use" },
  "computer.consent.body": {
    "zh-CN":
      "允许 PiDesk 在你发起的任务中查看和操作本机应用，并在应用间切换。任务所需的应用名称、窗口标题、截图和控件文字会发送给当前会话模型，并保存在会话历史中。你可以随时停止，或在设置中关闭。",
    "en-US":
      "Allow PiDesk to view and control local applications for tasks you start, including switching applications. Application names, window titles, screenshots and control text needed for your task go to this conversation’s model and remain in its history. Stop at any time, or turn this off in Settings.",
  },
  "computer.consent.accept": { "zh-CN": "同意并启用", "en-US": "Agree and enable" },
  "computer.consent.decline": { "zh-CN": "暂不开启", "en-US": "Not now" },
  "computer.consent.failed": {
    "zh-CN": "无法保存授权，请重试。",
    "en-US": "Could not save consent. Try again.",
  },
  "computer.consent.reset": { "zh-CN": "重置桌面授权", "en-US": "Reset desktop consent" },
  "computer.windows": { "zh-CN": "查找应用窗口", "en-US": "Find application windows" },
  "computer.selectWindow": { "zh-CN": "切换应用窗口", "en-US": "Select application window" },
  "computer.paused": { "zh-CN": "已暂停", "en-US": "Paused" },
  "computer.pause.takeover": {
    "zh-CN": "你正在使用键鼠，准备好后继续。",
    "en-US": "You took over the mouse or keyboard. Resume when ready.",
  },
  "computer.pause.voice": {
    "zh-CN": "语音输入已暂停任务，准备好后继续。",
    "en-US": "Voice input paused the task. Resume when ready.",
  },
  "computer.pause.suspended": {
    "zh-CN": "电脑已锁定或休眠，解锁后可继续。",
    "en-US": "The computer locked or slept. Resume after unlocking.",
  },
  "computer.pause.reloaded": {
    "zh-CN": "界面已重新加载，可继续原任务。",
    "en-US": "The interface reloaded. You can resume the task.",
  },
  "computer.pause.access": {
    "zh-CN": "访问模式已变化，核对后继续。",
    "en-US": "Access mode changed. Review it, then resume.",
  },
  "computer.pause.technique": {
    "zh-CN": "操作方式已变化，继续时将重新观察。",
    "en-US": "Interaction method changed. Resume with fresh evidence.",
  },
  "computer.pause.status": {
    "zh-CN": "停止入口暂不可用，请打开主窗口后继续。",
    "en-US": "The stop control is unavailable. Open the main window to resume.",
  },
  "computer.pause.unavailable": {
    "zh-CN": "桌面连接已中断，继续时先检查当前界面。",
    "en-US": "The desktop connection was interrupted. Resume to inspect the current state.",
  },
  "computer.resume": { "zh-CN": "继续桌面任务", "en-US": "Resume desktop task" },
  "computer.title": { "zh-CN": "桌面操作", "en-US": "Computer use" },
  "computer.compactRead": { "zh-CN": "仅查看", "en-US": "View only" },
  "computer.compactWrite": { "zh-CN": "可操作", "en-US": "Control" },
  "computer.compactPending": { "zh-CN": "权限待确认", "en-US": "Access pending" },
  "computer.windowSharing": { "zh-CN": "屏幕操作", "en-US": "Screen interaction" },
  "computer.controlsSharing": {
    "zh-CN": "控件操作（无截图）",
    "en-US": "Control interaction (no screenshots)",
  },
  "computer.defaultSharing": { "zh-CN": "默认", "en-US": "Default" },
  "computer.noScreenshots": { "zh-CN": "无截图", "en-US": "No screenshots" },
  "computer.sharingContent": {
    "zh-CN": "共享内容：{content}",
    "en-US": "Shared content: {content}",
  },
  "computer.foregroundMode": { "zh-CN": "前台窗口", "en-US": "Foreground window" },
  "computer.technique": { "zh-CN": "操作方式", "en-US": "Interaction method" },
  "computer.techniqueChangeHint": {
    "zh-CN": "切换方式会暂停正在进行的桌面任务，确认后可继续。",
    "en-US": "Changing the method pauses any live desktop task. Resume when ready.",
  },
  "computer.readPermission": { "zh-CN": "桌面权限：仅查看", "en-US": "Desktop access: view only" },
  "computer.writePermission": {
    "zh-CN": "桌面权限：可自动操作",
    "en-US": "Desktop access: automatic control",
  },
  "computer.beginSharing": { "zh-CN": "确认共享", "en-US": "Confirm sharing" },
  "computer.beginControlSharing": {
    "zh-CN": "共享并允许操作",
    "en-US": "Share and allow control",
  },
  "computer.permissionPending": {
    "zh-CN": "桌面权限尚未确认",
    "en-US": "Desktop permissions are not confirmed",
  },
  "computer.techniqueUnavailable": {
    "zh-CN": "当前原生组件不支持所选操作方式，请更新后重试。",
    "en-US": "The native component does not support this interaction method. Update it and retry.",
  },
  "computer.accessModeHint": {
    "zh-CN":
      "首次同意后，直接描述桌面任务即可。计划模式只读观察和文字建议，完全访问可连续操作并切换应用；可随时从顶栏或托盘停止。",
    "en-US":
      "After first-use consent, describe your desktop task directly. Plan mode provides read-only observations and written advice; Full access supports continuous actions across applications. Stop from the titlebar or tray at any time.",
  },
  "computer.accessWriteHint": {
    "zh-CN": "首次启用后，任务可连续操作本机应用，可随时停止。",
    "en-US": "Once enabled, tasks can continuously control local applications. Stop at any time.",
  },
  "computer.accessUnresolved": {
    "zh-CN": "正在确认访问模式，请等待模式就绪后刷新窗口。",
    "en-US": "Access mode is not confirmed. Wait for it to become ready, then refresh windows.",
  },
  "computer.toolsUnavailable": {
    "zh-CN": "当前会话的桌面工具尚未就绪或已受扩展限制，请重新加载或启动会话进程。",
    "en-US":
      "Desktop tools are unavailable or restricted by an extension. Reload or restart this session process.",
  },
  "computer.sessionUnavailable": {
    "zh-CN": "请等待当前会话空闲并就绪后刷新窗口。",
    "en-US": "Wait for this session to be idle and ready, then refresh windows.",
  },
  "computer.unavailable": {
    "zh-CN": "请在设置中启用桌面操作。",
    "en-US": "Enable Computer use in Settings.",
  },
  "computer.permissionChanged": {
    "zh-CN": "桌面权限已变化，请核对访问模式后继续。",
    "en-US": "Desktop permissions changed. Review access mode, then resume.",
  },
  "computer.visionRequired": {
    "zh-CN":
      "屏幕操作需要支持图片的模型。请在输入栏切换模型，或在设置的内置能力中选择无截图的控件操作。",
    "en-US":
      "Screen interaction requires a vision model. Choose one in the input bar, or select control interaction without screenshots under Built-in features in Settings.",
  },
  "computer.backgroundReadNotice": {
    "zh-CN":
      "目标窗口失去焦点或被遮挡时，助手仍可读取标准控件、精确定位、分析界面并提供建议。当前权限仅供查看，不会点击或替换文字。PiDesk 须保持可见并停留在本会话。",
    "en-US":
      "Inspect and locate standard controls, analyze the interface and suggest steps while the target is unfocused or covered. Current access is read-only; it cannot click or replace text. Keep PiDesk visible in this session.",
  },
  "computer.backgroundMode": { "zh-CN": "后台控件", "en-US": "Background controls" },
  "computer.backgroundNotice": {
    "zh-CN":
      "允许助手在本次任务中自动读取所选窗口的标准控件、点击或替换文字，无需逐步确认，可随时停止。目标窗口可失去焦点或被遮挡，助手不主动激活窗口；不支持的控件会拒绝操作，应用自行改变焦点时需重新核对结果。PiDesk 须保持可见并停留在本会话，执行期间使用键鼠仍会停止操作。",
    "en-US":
      "Allow the assistant to read standard controls, click and replace text in this window for this task without step-by-step confirmation. Stop at any time. The target may be unfocused or covered; the assistant does not request foreground focus. Unsupported controls are refused; recheck results if the app changes focus itself. Keep PiDesk visible in this session; keyboard or mouse use during execution still stops control.",
  },
  "computer.backgroundPrivacy": {
    "zh-CN":
      "所选窗口的控件名称和非密码文字将发送给当前会话模型并保留在历史中。此模式不发送截图；控件内容仍可能包含敏感信息。",
    "en-US":
      "Control names and non-password text from the selected window go to this session's model and remain in history. This mode sends no screenshots. Control content may still contain sensitive information.",
  },
  "computer.locate": { "zh-CN": "定位窗口控件", "en-US": "Locate window control" },
  "computer.executionNotice": {
    "zh-CN":
      "允许助手在本次任务中自动操作此窗口，无需逐步确认，可随时停止。助手会激活所选窗口，连续执行支持的点击、输入、滚动等动作；执行期间使用键鼠会停止操作，需要重新授权。",
    "en-US":
      "Allow the assistant to control this window for this task without step-by-step confirmation. Stop at any time. The assistant will activate the selected window and run supported clicks, typing, scrolling and other actions. Using your keyboard or mouse during execution stops control and requires new authorization.",
  },
  "computer.act": { "zh-CN": "执行桌面动作", "en-US": "Execute desktop action" },
  "computer.finish": { "zh-CN": "验证桌面结果", "en-US": "Verify desktop result" },
  "computer.mode": {
    "zh-CN": "助手可以查看所选窗口、解释界面并给出操作建议，操作由你完成。",
    "en-US":
      "The assistant can view the selected window, explain the interface and suggest steps for you to carry out.",
  },
  "computer.notice": {
    "zh-CN":
      "窗口截图和控件文字将发送给当前会话的视觉模型，选帧会保留在会话历史中。密码控件会排除，但截图可能包含其他敏感信息。请检查目标窗口。",
    "en-US":
      "Window screenshots and control text go to this session's vision model. Selected frames remain in session history. Password controls are excluded, but screenshots may contain other sensitive information. Check the selected window.",
  },
  "computer.model": { "zh-CN": "当前模型：{model}", "en-US": "Current model: {model}" },
  "computer.target": { "zh-CN": "应用窗口", "en-US": "Application window" },
  "computer.stop": { "zh-CN": "停止桌面任务", "en-US": "Stop desktop task" },
  "computer.close": { "zh-CN": "关闭面板", "en-US": "Close panel" },
  "computer.sharing": { "zh-CN": "当前应用：", "en-US": "Current application:" },
  "computer.armed": {
    "zh-CN": "窗口已准备好。回到当前会话输入任务即可开始。",
    "en-US": "The window is ready. Return to this conversation and enter your task to begin.",
  },
  "computer.active": {
    "zh-CN": "正在执行桌面任务",
    "en-US": "Desktop task running",
  },
  "computer.endHint": {
    "zh-CN":
      "双击 Esc 或点击停止可结束共享。切换会话、隐藏窗口或本轮结束也会撤销共享，需要重新选择目标。",
    "en-US":
      "Press Esc twice or click Stop to end sharing. Switching sessions, hiding PiDesk or ending the turn also revokes sharing. Select a target again to resume.",
  },
  "computer.error": {
    "zh-CN": "无法共享所选窗口，请确认会话与窗口可用后刷新重试。",
    "en-US":
      "Unable to share this window. Check that the session and window are available, then refresh and retry.",
  },
  "computer.observe": { "zh-CN": "查看应用窗口", "en-US": "View application window" },
});
