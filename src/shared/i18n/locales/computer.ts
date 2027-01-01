import { defineMessages } from "../types";
export const computerMessages = defineMessages({
  "computer.requestGuide": { "zh-CN": "请求窗口引导", "en-US": "Request window guidance" },
  "computer.guideRequest.title": {
    "zh-CN": "共享这个窗口，开始引导？",
    "en-US": "Share a window to start guidance?",
  },
  "computer.guideRequest.application": { "zh-CN": "应用：{name}", "en-US": "Application: {name}" },
  "computer.guideRequest.window": { "zh-CN": "窗口：{title}", "en-US": "Window: {title}" },
  "computer.guideRequest.choose": {
    "zh-CN": "请选择要共享的窗口",
    "en-US": "Choose a window to share",
  },
  "computer.guideRequest.possible": {
    "zh-CN": "可能相关，请核对应用和窗口。",
    "en-US": "Possibly related. Check the application and window.",
  },
  "computer.guideRequest.incomplete": {
    "zh-CN": "窗口列表不完整，无法确认唯一目标。请明确选择并核对，或重新查找。",
    "en-US":
      "The window list is incomplete. Select and check a target explicitly, or search again.",
  },
  "computer.guideRequest.privacy": {
    "zh-CN": "此窗口的截图和控件文字将发送给当前模型，并保存在本次会话中。",
    "en-US":
      "Screenshots and control text from this window will be sent to the current model and saved in this session.",
  },
  "computer.guideRequest.readOnly": {
    "zh-CN": "AI 会标注和讲解，由你自行操作；本次共享仅供查看，可随时从顶栏停止共享。",
    "en-US":
      "The AI marks and explains steps for you to carry out. This share is view only; stop sharing from the titlebar at any time.",
  },
  "computer.guideRequest.share": { "zh-CN": "共享并开始引导", "en-US": "Share and start guidance" },
  "computer.guideRequest.retry": { "zh-CN": "重新查找", "en-US": "Search again" },
  "computer.guideRequest.settings": { "zh-CN": "打开设置", "en-US": "Open Settings" },
  "computer.guideRequest.model": { "zh-CN": "选择图片模型", "en-US": "Choose a vision model" },
  "computer.guideRequest.access": { "zh-CN": "查看访问模式", "en-US": "Review access mode" },
  "computer.guideRequest.error": {
    "zh-CN": "这次确认已失效，请核对最新请求。",
    "en-US": "This confirmation is no longer valid. Check the latest request.",
  },
  "computer.guideRequest.state.searching": {
    "zh-CN": "正在本机查找已打开的应用窗口…",
    "en-US": "Finding open application windows locally…",
  },
  "computer.guideRequest.state.choosing": {
    "zh-CN": "请核对具体窗口后确认共享。",
    "en-US": "Check the specific window before confirming sharing.",
  },
  "computer.guideRequest.state.notFound": {
    "zh-CN": "没有找到匹配窗口。请打开目标应用或补充名称；也可从顶栏手动选窗。",
    "en-US":
      "No matching window found. Open the app or provide its name. You can also select a window manually from the titlebar.",
  },
  "computer.guideRequest.state.starting": {
    "zh-CN": "正在复核窗口并建立只读共享…",
    "en-US": "Checking the window and starting view-only sharing…",
  },
  "computer.guideRequest.state.shared": {
    "zh-CN": "共享已建立，助手将继续原问题。",
    "en-US": "Sharing is ready. The assistant will continue your original question.",
  },
  "computer.guideRequest.state.cancelled": {
    "zh-CN": "已取消这次共享请求。",
    "en-US": "This sharing request was cancelled.",
  },
  "computer.guideRequest.state.timedOut": {
    "zh-CN": "共享请求已到期，未建立授权。",
    "en-US": "The sharing request expired without granting access.",
  },
  "computer.guideRequest.state.unavailable": {
    "zh-CN": "当前无法请求窗口共享。",
    "en-US": "Window sharing is currently unavailable.",
  },
  "computer.guideRequest.state.busy": {
    "zh-CN": "已有桌面任务或选窗请求，请先从顶栏处理原共享。",
    "en-US":
      "A desktop task or window selection is already in progress. Manage the existing share from the titlebar.",
  },
  "computer.guideRequest.state.invalidated": {
    "zh-CN": "会话或授权条件已变化，这次请求已失效。",
    "en-US": "Session or authorization conditions changed. This request is no longer valid.",
  },
  "computer.guideRequest.state.failed": {
    "zh-CN": "共享启动失败，未授予访问权限。",
    "en-US": "Sharing failed to start. No access was granted.",
  },
  "computer.guideRequest.reason.disabled": {
    "zh-CN": "请在设置的内置能力中启用桌面操作。",
    "en-US": "Enable Computer use under Built-in features in Settings.",
  },
  "computer.guideRequest.reason.vision": {
    "zh-CN": "当前模型不支持图片，请在输入栏选择支持图片的模型后重新提问。",
    "en-US":
      "The current model does not support images. Choose a vision model in the input bar, then ask again.",
  },
  "computer.guideRequest.reason.access": {
    "zh-CN": "访问模式尚未确认或已变化，请在输入栏核对后重新提问。",
    "en-US": "Access mode is unconfirmed or changed. Review it in the input bar, then ask again.",
  },
  "computer.guideRequest.reason.tools": {
    "zh-CN": "当前会话的引导工具不可用，请核对内置能力与扩展，重新加载后再提问。",
    "en-US":
      "Guidance tools are unavailable in this session. Check built-in features and extensions, reload, then ask again.",
  },
  "computer.guideRequest.reason.helper": {
    "zh-CN": "原生组件不支持自动找窗或已断开。请更新应用；也可使用顶栏的手动选窗。",
    "en-US":
      "The native component cannot search for windows or disconnected. Update the app, or use manual window selection in the titlebar.",
  },
  "computer.guideRequest.reason.target_changed": {
    "zh-CN": "窗口已关闭或识别信息发生变化，旧选择已失效。请核对最新候选后重新确认。",
    "en-US":
      "The window closed or its identity information changed. The previous selection is invalid. Check the updated candidates and confirm again.",
  },
  "computer.guideRequest.reason.authority": {
    "zh-CN": "请保持 PiDesk 可见并停留在原会话；中断、切换或本轮结束后需要重新提问。",
    "en-US":
      "Keep PiDesk visible in the original session. Ask again after an interruption, switch or end of turn.",
  },
  "computer.guideRequest.reason.already_requested": {
    "zh-CN": "本轮已处理过共享请求，请继续文字咨询或在新输入中重新请求。",
    "en-US":
      "A sharing request was already handled for this input. Continue with text help or request sharing in a new input.",
  },
  "computer.title": { "zh-CN": "桌面操作", "en-US": "Computer use" },
  "computer.foregroundMode": { "zh-CN": "前台窗口", "en-US": "Foreground window" },
  "computer.technique": { "zh-CN": "操作方式", "en-US": "Interaction method" },
  "computer.readPermission": { "zh-CN": "桌面权限：仅查看", "en-US": "Desktop access: view only" },
  "computer.writePermission": {
    "zh-CN": "桌面权限：可操作，逐动作确认",
    "en-US": "Desktop access: control with confirmation",
  },
  "computer.beginSharing": { "zh-CN": "开始共享", "en-US": "Start sharing" },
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
      "启用桌面操作后，计划模式可查看已共享窗口并提供建议；完全访问可执行支持的动作，每个动作仍需本机确认。可让 AI 查找教学窗口并在当前会话确认只读共享，也可从顶栏手动选择。",
    "en-US":
      "With Computer use enabled, Plan mode can inspect shared windows and suggest steps. Full access allows supported actions with local confirmation for each action. Ask AI to find a window and confirm view-only guidance in this session, or select a window from the titlebar.",
  },
  "computer.accessWriteHint": {
    "zh-CN": "包含已共享窗口的桌面操作，逐动作确认。",
    "en-US": "Includes confirmed desktop actions in shared windows.",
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
    "zh-CN": "请在设置中启用桌面操作，并保持 PiDesk 可见且停留在当前会话。",
    "en-US": "Enable Computer use in Settings and keep PiDesk visible in this session.",
  },
  "computer.permissionChanged": {
    "zh-CN": "桌面权限已变化，请刷新窗口并重新确认共享。",
    "en-US": "Desktop permissions changed. Refresh windows and confirm sharing again.",
  },
  "computer.visionRequired": {
    "zh-CN": "前台窗口需要支持图片的模型。可选择后台控件，只共享控件文字。",
    "en-US":
      "Foreground sharing requires a vision model. Choose Background controls to share control text only.",
  },
  "computer.backgroundReadNotice": {
    "zh-CN":
      "目标窗口失去焦点或被遮挡时，助手仍可读取标准控件、精确定位、分析界面并提供建议。当前权限仅供查看，不会点击或替换文字。PiDesk 须保持可见并停留在本会话。",
    "en-US":
      "Inspect and locate standard controls, analyze the interface and suggest steps while the target is unfocused or covered. Current access is read-only; it cannot click or replace text. Keep PiDesk visible in this session.",
  },
  "computer.backgroundReadConsent": {
    "zh-CN":
      "我同意为下一轮本机任务共享所选窗口的控件名称和非密码文字，仅供查看与建议，不发送截图；内容会发送给当前模型并保留在会话历史中。",
    "en-US":
      "Share this window's control names and non-password text for my next local task, for inspection and suggestions only, without screenshots. Content goes to the current model and remains in session history.",
  },
  "computer.backgroundMode": { "zh-CN": "后台控件", "en-US": "Background controls" },
  "computer.backgroundNotice": {
    "zh-CN":
      "目标窗口失去焦点或被遮挡时，助手仍可读取标准控件，并在你逐次确认后点击或替换文字。助手不主动激活窗口；不支持的控件会拒绝操作，应用自行改变焦点时需重新核对结果。PiDesk 须保持可见并停留在本会话，执行期间使用键鼠仍会停止操作。",
    "en-US":
      "Read standard controls while the target is unfocused or covered, and confirm each click or text replacement. The assistant does not request foreground focus. Unsupported controls are refused; recheck results if the app changes focus itself. Keep PiDesk visible in this session; keyboard or mouse use during execution still stops control.",
  },
  "computer.backgroundPrivacy": {
    "zh-CN":
      "所选窗口的控件名称和非密码文字将发送给当前会话模型并保留在历史中。此模式不发送截图；控件内容仍可能包含敏感信息。",
    "en-US":
      "Control names and non-password text from the selected window go to this session's model and remain in history. This mode sends no screenshots. Control content may still contain sensitive information.",
  },
  "computer.backgroundConsent": {
    "zh-CN":
      "我同意为下一轮本机任务共享所选窗口的控件内容，允许在窗口失去焦点时逐次确认控件点击和全文替换，并了解内容会保留在会话历史中。",
    "en-US":
      "Share this window's controls for my next local task and allow individually confirmed control clicks and complete text replacement while it is unfocused. Control content remains in session history.",
  },
  "computer.backgroundConfirmation": {
    "zh-CN": "后台控件操作：仅调用所选控件，不主动激活窗口。",
    "en-US":
      "Background control action: use only the selected control without requesting foreground focus.",
  },
  "computer.locate": { "zh-CN": "定位窗口控件", "en-US": "Locate window control" },
  "computer.executionNotice": {
    "zh-CN":
      "允许操作后，助手会激活所选窗口。每个动作都需要你核对控件与参数后确认；执行期间使用键鼠会停止操作，需要重新授权。",
    "en-US":
      "The assistant can control the selected window and will activate it. Review and confirm each control and action. Using your keyboard or mouse during execution stops control and requires new authorization.",
  },
  "computer.executionConsent": {
    "zh-CN":
      "我同意为下一轮本机任务共享所选窗口并允许助手操作，每个动作仍需我确认；选帧会保留在会话历史中。",
    "en-US":
      "Share this window for my next local task and allow the assistant to control it, with confirmation for each action. Selected frames remain in session history.",
  },
  "computer.act": { "zh-CN": "执行桌面动作", "en-US": "Execute desktop action" },
  "computer.finish": { "zh-CN": "验证桌面结果", "en-US": "Verify desktop result" },
  "computer.confirmTitle": { "zh-CN": "确认本次桌面操作", "en-US": "Confirm desktop action" },
  "computer.approveAction": { "zh-CN": "执行这一个动作", "en-US": "Execute this action" },
  "computer.rejectAction": { "zh-CN": "拒绝并停止", "en-US": "Reject and stop" },
  "computer.confirmHint": {
    "zh-CN":
      "请核对实际窗口、控件与全部参数。发送、删除或付费也会立即生效；此确认只适用于当前动作。",
    "en-US":
      "Check the window, control and all parameters. Sending, deletion or payment may take effect immediately. Approval applies only to this action.",
  },
  "computer.confirmError": {
    "zh-CN": "操作确认已失效，请停止并重新选择目标。",
    "en-US": "This confirmation has expired. Stop and select the target again.",
  },
  "computer.click": { "zh-CN": "点击", "en-US": "Click" },
  "computer.doubleClick": { "zh-CN": "双击", "en-US": "Double-click" },
  "computer.scroll": { "zh-CN": "滚动", "en-US": "Scroll" },
  "computer.type": { "zh-CN": "输入文字", "en-US": "Enter text" },
  "computer.shortcut": { "zh-CN": "快捷键", "en-US": "Shortcut" },
  "computer.replaceValue": {
    "zh-CN": "替换控件的全部文字：",
    "en-US": "Replace the complete control value:",
  },
  "computer.insertValue": {
    "zh-CN": "在控件当前选区插入：",
    "en-US": "Insert at the control's current selection:",
  },
  "computer.direction.up": { "zh-CN": "向上", "en-US": "Up" },
  "computer.direction.down": { "zh-CN": "向下", "en-US": "Down" },
  "computer.direction.left": { "zh-CN": "向左", "en-US": "Left" },
  "computer.direction.right": { "zh-CN": "向右", "en-US": "Right" },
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
  "computer.consent": {
    "zh-CN":
      "我同意为下一轮本机任务共享所选窗口，仅供助手查看和提供建议，并了解选帧会保留在会话历史中。",
    "en-US":
      "Share this window for my next local task so the assistant can view it and offer guidance. Selected frames remain in session history.",
  },
  "computer.refresh": { "zh-CN": "刷新窗口", "en-US": "Refresh windows" },
  "computer.stop": { "zh-CN": "停止桌面共享", "en-US": "Stop desktop sharing" },
  "computer.close": { "zh-CN": "关闭面板", "en-US": "Close panel" },
  "computer.loading": { "zh-CN": "正在读取窗口…", "en-US": "Loading windows…" },
  "computer.empty": { "zh-CN": "没有可用窗口", "en-US": "No available windows" },
  "computer.sharing": { "zh-CN": "正在共享：", "en-US": "Sharing:" },
  "computer.armed": {
    "zh-CN": "已准备好。关闭面板后，在当前会话输入任务即可开始。",
    "en-US": "Ready. Close this panel and enter a task in this session to begin.",
  },
  "computer.active": {
    "zh-CN": "桌面任务已绑定当前轮次。",
    "en-US": "The desktop task is bound to this turn.",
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
  "computer.observe": { "zh-CN": "查看共享窗口", "en-US": "View shared window" },
  "computer.demoStep": { "zh-CN": "分步引导", "en-US": "Guide step" },
  "computer.guideWaiting": { "zh-CN": "引导中，等待你操作", "en-US": "Guiding, waiting for you" },
  "computer.guideChanged": {
    "zh-CN": "画面已变化，正在重新观察",
    "en-US": "Screen changed, observing again",
  },
  "computer.guideExpired": {
    "zh-CN": "本步标注已过期",
    "en-US": "This step's annotations expired",
  },
  "computer.guideHint": {
    "zh-CN":
      "在计划模式下输入“教我怎么做”，助手会在所选窗口上标注下一步。切回该窗口后自行操作，标注不会挡住点击；画面变化后会重新观察。",
    "en-US":
      "In Plan mode, ask “show me how”. The assistant marks the next step on this window. Switch to it and act yourself; annotations let clicks through and clear when the screen changes.",
  },
});
