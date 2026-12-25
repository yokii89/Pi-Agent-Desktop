import { defineMessages } from "../types";

export const browserMessages = defineMessages({
  "browser.permission.allow": { "zh-CN": "允许", "en-US": "Allow" },
  "browser.permission.deny": { "zh-CN": "拒绝", "en-US": "Deny" },
  "browser.permission.ask": {
    "zh-CN": "请求权限：{permission}",
    "en-US": "Requests permission: {permission}",
  },
  "browser.permission.frame": { "zh-CN": "嵌入在 {origin} 中", "en-US": "Embedded in {origin}" },
  "browser.permission.unsupported": {
    "zh-CN": "无法安全确认此请求，只能拒绝。",
    "en-US": "This request cannot be verified and can only be denied.",
  },
  "browser.permission.audio": { "zh-CN": "使用麦克风", "en-US": "Use microphone" },
  "browser.permission.video": { "zh-CN": "使用摄像头", "en-US": "Use camera" },
  "browser.permission.both": {
    "zh-CN": "使用麦克风和摄像头",
    "en-US": "Use microphone and camera",
  },
  "browser.permission.clipboard-read": { "zh-CN": "读取剪贴板", "en-US": "Read clipboard" },
  "browser.permission.clipboard-sanitized-write": {
    "zh-CN": "写入剪贴板",
    "en-US": "Write to clipboard",
  },
  "browser.permission.display-capture": { "zh-CN": "共享屏幕", "en-US": "Share screen" },
  "browser.permission.fullscreen": { "zh-CN": "进入全屏", "en-US": "Enter fullscreen" },
  "browser.permission.geolocation": { "zh-CN": "获取位置", "en-US": "Access location" },
  "browser.permission.idle-detection": {
    "zh-CN": "检测设备闲置状态",
    "en-US": "Detect idle state",
  },
  "browser.permission.mediaKeySystem": {
    "zh-CN": "播放受保护的内容",
    "en-US": "Play protected content",
  },
  "browser.permission.midi": { "zh-CN": "访问 MIDI 设备", "en-US": "Access MIDI devices" },
  "browser.permission.midiSysex": {
    "zh-CN": "发送 MIDI 系统专用消息",
    "en-US": "Send MIDI system-exclusive messages",
  },
  "browser.permission.notifications": { "zh-CN": "发送通知", "en-US": "Send notifications" },
  "browser.permission.pointerLock": { "zh-CN": "锁定鼠标指针", "en-US": "Lock pointer" },
  "browser.permission.keyboardLock": { "zh-CN": "锁定键盘", "en-US": "Lock keyboard" },
  "browser.permission.openExternal": {
    "zh-CN": "打开外部应用",
    "en-US": "Open external application",
  },
  "browser.permission.speaker-selection": {
    "zh-CN": "选择音频输出设备",
    "en-US": "Select audio output device",
  },
  "browser.permission.storage-access": {
    "zh-CN": "访问第三方 Cookie 和存储",
    "en-US": "Access third-party cookies and storage",
  },
  "browser.permission.top-level-storage-access": {
    "zh-CN": "申请顶层存储访问权限",
    "en-US": "Request top-level storage access",
  },
  "browser.permission.window-management": {
    "zh-CN": "管理窗口和显示器",
    "en-US": "Manage windows and displays",
  },
  "browser.permission.read": { "zh-CN": "读取文件或目录", "en-US": "Read file or directory" },
  "browser.permission.write": { "zh-CN": "写入文件或目录", "en-US": "Write to file or directory" },
  "browser.permission.unknown": { "zh-CN": "未知权限", "en-US": "Unknown permission" },
  "browser.tab.pick": { "zh-CN": "拾取", "en-US": "Pick" },
  "browser.tab.styles": { "zh-CN": "样式", "en-US": "Styles" },
  "browser.tab.boxModel": { "zh-CN": "盒模型", "en-US": "Box model" },
  "browser.tab.dom": { "zh-CN": "DOM", "en-US": "DOM" },
  "browser.tab.structure": { "zh-CN": "结构", "en-US": "Structure" },
  "browser.address.placeholder": {
    "zh-CN": "输入地址，如 localhost:5173",
    "en-US": "Enter an address, e.g. localhost:5173",
  },
  "browser.go": { "zh-CN": "前往", "en-US": "Go" },
  "browser.reload": { "zh-CN": "刷新", "en-US": "Reload" },
  "browser.stop": { "zh-CN": "停止", "en-US": "Stop" },
  "browser.back": { "zh-CN": "后退", "en-US": "Back" },
  "browser.forward": { "zh-CN": "前进", "en-US": "Forward" },
  "browser.home": { "zh-CN": "主页", "en-US": "Home" },
  "browser.newPage": { "zh-CN": "新建页面", "en-US": "New page" },
  "browser.page.untitled": { "zh-CN": "新页面", "en-US": "New page" },
  "browser.page.close": { "zh-CN": "关闭页面", "en-US": "Close page" },
  "browser.page.atLimit": {
    "zh-CN": "最多 {count} 个浏览器页面",
    "en-US": "Up to {count} browser pages",
  },
  "browser.pages.label": { "zh-CN": "浏览器页面", "en-US": "Browser pages" },
  "browser.pick.hint": {
    "zh-CN": "在页面上移动鼠标拾取元素",
    "en-US": "Hover the page to pick an element",
  },
  "browser.pick.empty": {
    "zh-CN": "尚未拾取元素",
    "en-US": "No element picked yet",
  },
  "browser.pick.idle": {
    "zh-CN":
      "点上方「选择元素」，再点击页面元素。要保留失焦会关闭的弹窗，请在网页内按 Ctrl+Shift+C 开始圈选。",
    "en-US":
      "Click “Pick element”, then click on the page. For popups that close on blur, press Ctrl+Shift+C while the page has focus.",
  },
  "browser.pick.idleHint": {
    "zh-CN": "选中后按 Enter 把元素加入对话（默认不带截图），或切到「样式 / 盒模型 / 结构」深看。",
    "en-US":
      "Press Enter to add it to chat (no screenshot by default), or open Styles / Box model / Structure.",
  },
  "browser.pick.modeLabel": { "zh-CN": "拾取模式", "en-US": "Pick mode" },
  "browser.pick.mode.select": { "zh-CN": "圈选", "en-US": "Select" },
  "browser.pick.mode.selectHint": {
    "zh-CN": "点击页面元素即选中；此时页面鼠标事件被高亮层接管，滚不动页面。",
    "en-US":
      "Click a page element to select it. The highlight layer captures mouse events, so the page cannot scroll.",
  },
  "browser.pick.mode.browse": { "zh-CN": "浏览", "en-US": "Browse" },
  "browser.pick.mode.browseHint": {
    "zh-CN": "可自由滚动、点击页面。在网页内按 Ctrl+Shift+C 可直接恢复圈选，不用移开鼠标。",
    "en-US":
      "Scroll or click freely. Press Ctrl+Shift+C on the page to resume picking without moving the pointer.",
  },
  "browser.pick.modeFooter": {
    "zh-CN": "选中后按 Enter 直接加入对话；ESC 可从圈选退到浏览，再按一次退出拾取。",
    "en-US": "Press Enter to add to chat. ESC: select → browse → exit pick.",
  },
  "browser.pick.ancestor": {
    "zh-CN": "检查器正查看祖先节点 {label}",
    "en-US": "Inspector is on ancestor {label}",
  },
  "browser.pick.backToSelected": {
    "zh-CN": "回到选中元素",
    "en-US": "Back to selected",
  },
  "browser.pick.noSelection": { "zh-CN": "尚未选中元素。", "en-US": "No element selected." },
  "browser.pick.addToChat": { "zh-CN": "加入对话", "en-US": "Add to chat" },
  "browser.pick.inChat": { "zh-CN": "已在对话中", "en-US": "Already in chat" },
  "browser.pick.copySelector": { "zh-CN": "复制 selector", "en-US": "Copy selector" },
  "browser.pick.copyStyles": { "zh-CN": "复制样式", "en-US": "Copy styles" },
  "browser.pick.copySelectorLabel": { "zh-CN": "selector", "en-US": "selector" },
  "browser.pick.copyStylesLabel": { "zh-CN": "关键样式", "en-US": "Key styles" },
  "browser.pick.screenshotOnly": { "zh-CN": "仅截图", "en-US": "Screenshot only" },
  "browser.pick.screenshotOnlyHint": {
    "zh-CN": "截图是最次级兜底，默认不加入对话",
    "en-US": "Screenshot is the last-resort option and is not added to chat by default",
  },
  "browser.pick.screenshotItem": { "zh-CN": "仅截图条目", "en-US": "Screenshot item only" },
  "browser.pick.detail.selector": { "zh-CN": "selector", "en-US": "selector" },
  "browser.pick.detail.text": { "zh-CN": "文本", "en-US": "Text" },
  "browser.pick.detail.a11y": { "zh-CN": "无障碍", "en-US": "Accessibility" },
  "browser.pick.detail.source": { "zh-CN": "来源", "en-US": "Source" },
  "browser.pick.viewportSize": {
    "zh-CN": "视口 {width}×{height}",
    "en-US": "viewport {width}×{height}",
  },
  "browser.styles.empty": {
    "zh-CN": "先拾取元素以查看样式",
    "en-US": "Pick an element to inspect styles",
  },
  "browser.styles.loading": { "zh-CN": "正在读取样式…", "en-US": "Reading styles…" },
  "browser.styles.stale": {
    "zh-CN": "节点数据已失效，请重新拾取元素。",
    "en-US": "Node data is stale. Pick an element again.",
  },
  "browser.styles.noSelectionHint": {
    "zh-CN": "尚未选中元素。在预览页圈选后即可热更样式。",
    "en-US": "No element selected. Pick one in the preview to live-edit styles.",
  },
  "browser.styles.computedHint": {
    "zh-CN": "computed 为最终生效值；点属性左侧 + 可搬入临时调整。matched 只读，不做层叠胜出判定。",
    "en-US":
      "computed is the final value; click + to move it into live adjust. matched is read-only; no cascade winner is computed.",
  },
  "browser.styles.narrowMatched": {
    "zh-CN": "侧栏偏窄，已只显示 computed；加宽后可查看匹配规则来源。",
    "en-US": "Sidebar is narrow; showing computed only. Widen to see matched rules.",
  },
  "browser.styles.matchedEmpty": {
    "zh-CN": "没有匹配的规则。",
    "en-US": "No matching rules.",
  },
  "browser.styles.matchedMeta": {
    "zh-CN": "{count} 条规则 · 只读",
    "en-US": "{count} rules · read-only",
  },
  "browser.styles.computedMeta": { "zh-CN": "{count} 项", "en-US": "{count} items" },
  "browser.styles.computedFiltered": {
    "zh-CN": "{shown} / {total} 项",
    "en-US": "{shown} / {total} items",
  },
  "browser.styles.computedFilterPlaceholder": {
    "zh-CN": "过滤属性…",
    "en-US": "Filter properties…",
  },
  "browser.styles.computedFilterClear": {
    "zh-CN": "清除过滤",
    "en-US": "Clear filter",
  },
  "browser.styles.computedFilterEmpty": {
    "zh-CN": "没有匹配的属性。",
    "en-US": "No matching properties.",
  },
  "browser.styles.inheritedFrom": {
    "zh-CN": "继承自 {from}",
    "en-US": "Inherited from {from}",
  },
  "browser.styles.origin.ua": { "zh-CN": "UA", "en-US": "UA" },
  "browser.styles.origin.author": { "zh-CN": "作者", "en-US": "Author" },
  "browser.styles.origin.inspected": { "zh-CN": "注入", "en-US": "Inspected" },
  "browser.styles.promote": { "zh-CN": "搬入临时调整", "en-US": "Move to live adjust" },
  "browser.styles.alreadyAdjusted": {
    "zh-CN": "已在临时调整中",
    "en-US": "Already in live adjust",
  },
  "browser.styles.adjust": { "zh-CN": "临时调整", "en-US": "Live adjust" },
  "browser.styles.copyCss": { "zh-CN": "复制 CSS", "en-US": "Copy CSS" },
  "browser.styles.actions": { "zh-CN": "样式操作", "en-US": "Style actions" },
  "browser.styles.livePreview": { "zh-CN": "实时预览", "en-US": "Live preview" },
  "browser.styles.applyToPreview": { "zh-CN": "应用到预览", "en-US": "Apply to preview" },
  "browser.styles.copyForAi": { "zh-CN": "复制 CSS 给 AI", "en-US": "Copy CSS for AI" },
  "browser.styles.discardDrafts": { "zh-CN": "放弃更改", "en-US": "Discard changes" },
  "browser.styles.cssGroup": { "zh-CN": "CSS", "en-US": "CSS" },
  "browser.styles.applyFailed": {
    "zh-CN": "样式应用失败，请重新拾取元素后重试。",
    "en-US": "Could not apply styles. Pick the element again and retry.",
  },
  "browser.styles.clearFailed": {
    "zh-CN": "清除临时覆盖失败，未开始页面核对。",
    "en-US": "Could not clear live overrides; verification was not started.",
  },
  "browser.review.title": {
    "zh-CN": "代码核对",
    "en-US": "Code review",
  },
  "browser.review.includeScreenshot": {
    "zh-CN": "附带视口截图",
    "en-US": "Include a viewport screenshot",
  },
  "browser.review.screenshotHint": {
    "zh-CN": "落实时附试调画面；核对时附清除覆盖并刷新后的画面。",
    "en-US":
      "Implementation includes the tryout; verification includes the reloaded page without overrides.",
  },
  "browser.review.metadataFailed": {
    "zh-CN": "无法读取当前页面与视口，未发送试调上下文，请稍后重试。",
    "en-US":
      "Could not read the current page and viewport. Tryout context was not sent; please retry.",
  },
  "browser.review.exportFailed": {
    "zh-CN": "无法导出完整目标 CSS，请先应用到预览，或重新拾取元素后再试。",
    "en-US":
      "Could not export the complete target CSS. Apply to preview first, or pick the element again and retry.",
  },
  "browser.review.savedTargetLabel": {
    "zh-CN": "已保留的核对目标：{target}",
    "en-US": "Saved verification target: {target}",
  },
  "browser.review.captureFailed": {
    "zh-CN": "无法截取当前浏览器页面，未发送试调上下文。",
    "en-US": "Could not capture the current browser page; tryout context was not sent.",
  },
  "browser.review.pageChanged": {
    "zh-CN": "浏览器页面已切换，请重新拾取元素后再核对。",
    "en-US": "The browser page changed. Pick the element again before reviewing.",
  },
  "browser.review.reloadTimeout": {
    "zh-CN": "页面刷新未在规定时间内完成，未发送核对请求。",
    "en-US": "The page did not finish reloading in time; no verification request was sent.",
  },
  "browser.review.addDraft": { "zh-CN": "加入草稿", "en-US": "Add to draft" },
  "browser.review.implement": { "zh-CN": "落实代码", "en-US": "Implement" },
  "browser.review.verify": { "zh-CN": "核对代码", "en-US": "Verify code" },
  "browser.review.verifyHint": {
    "zh-CN": "先清除临时样式并刷新页面，再让 Agent 核对真实源码效果",
    "en-US":
      "Clear temporary styles and reload before asking the agent to verify the source implementation",
  },
  "browser.review.pickFirst": {
    "zh-CN": "先在预览页拾取一个元素。",
    "en-US": "Pick an element in the preview first.",
  },
  "browser.review.savedTarget": {
    "zh-CN": "已保留试调目标，可直接核对；继续调整前请重新拾取元素。",
    "en-US": "The tryout target is saved for verification. Pick the element again before editing.",
  },
  "browser.review.applyForScreenshot": {
    "zh-CN": "有尚未预览的草稿，请先应用到预览，或关闭附图后发送。",
    "en-US": "Some drafts have not been previewed. Apply them first, or send without a screenshot.",
  },
  "browser.review.adjustFirst": {
    "zh-CN": "先调整样式",
    "en-US": "Adjust a style first",
  },
  "browser.review.draftAdded": {
    "zh-CN": "试调上下文已加入输入草稿",
    "en-US": "Tryout context added to composer draft",
  },
  "browser.review.implementSent": {
    "zh-CN": "实现任务已交给 Agent",
    "en-US": "Implementation task sent to agent",
  },
  "browser.review.verifySent": {
    "zh-CN": "核对任务已交给 Agent",
    "en-US": "Verification task sent to agent",
  },
  "browser.review.clearFailed": {
    "zh-CN": "未能确认临时覆盖已清除，请重试。",
    "en-US": "Could not confirm that live overrides were cleared. Please retry.",
  },
  "browser.review.verifyFailed": {
    "zh-CN": "刷新或发送核对任务失败，请重试。",
    "en-US": "Could not reload the page or send the verification task. Please retry.",
  },
  "browser.review.sendFailed": {
    "zh-CN": "截图处理或 Agent 接收失败，请重试。",
    "en-US": "Screenshot processing or agent submission failed. Please retry.",
  },
  "browser.review.working": {
    "zh-CN": "准备中…",
    "en-US": "Preparing…",
  },
  "browser.review.reviewUnavailable": {
    "zh-CN": "当前输入会话不可用，请先切回主窗口。",
    "en-US": "The composer is unavailable; return to the main window first.",
  },
  "browser.review.implementPrompt": {
    "zh-CN":
      "请把浏览器试调结果落实到当前工作区源码。结合上下文中的临时 CSS、元素 selector/结构、页面 URL 与视口判断对应组件和样式；将效果实现到正确源码中，不要把 PiDesk 临时覆盖当成已完成；保留页面现有结构与响应式行为。完成后运行合适的检查，并用应用内浏览器刷新核对，说明修改和检查结果。",
    "en-US":
      "Implement the browser tryout in the current workspace source. Use the temporary CSS, element selector/structure, page URL and viewport to locate the relevant component and styles. Make the change in source rather than treating PiDesk's live override as the implementation; preserve the existing structure and responsive behavior. Run appropriate checks, verify by refreshing in the in-app browser, and report the changes and results.",
  },
  "browser.review.verifyPrompt": {
    "zh-CN":
      "请核对刚才实现的页面。此刻浏览器的 PiDesk 临时 CSS 覆盖已清除，页面已重新加载；请结合上下文提供的目标 CSS、元素、URL、视口和可选截图，确认源码实现能在无覆盖状态下呈现预期。若不一致，请定位并修复源码，然后运行相关检查；报告实际核对依据和结果。",
    "en-US":
      "Verify the implementation in the page. PiDesk's temporary CSS overrides have been cleared and the page has been reloaded. Using the target CSS, element, URL, viewport and optional screenshot in context, confirm that the source implementation produces the intended result without overrides. If it does not, locate and fix the source, run relevant checks, and report the evidence and outcome.",
  },
  "browser.styles.copyCssLabel": {
    "zh-CN": "临时调整 CSS",
    "en-US": "Live-adjust CSS",
  },
  "browser.styles.add": { "zh-CN": "添加属性", "en-US": "Add property" },
  "browser.styles.computed": { "zh-CN": "计算样式", "en-US": "Computed" },
  "browser.styles.localPage": { "zh-CN": "本地页面", "en-US": "Local page" },
  "browser.styles.currentCount": {
    "zh-CN": "当前元素 {count} 条",
    "en-US": "{count} on current element",
  },
  "browser.styles.editHere": {
    "zh-CN": "在这里改，页面立刻生效",
    "en-US": "Edit here; the page updates instantly",
  },
  "browser.styles.pickFirst": { "zh-CN": "先拾取元素", "en-US": "Pick an element first" },
  "browser.styles.nestedReadOnly": {
    "zh-CN": "子窗口和内嵌页面的样式仅供查看。可在「拾取」中将元素加入对话。",
    "en-US":
      "Styles in popups and embedded pages are read-only. Use Pick to add the element to chat.",
  },
  "browser.styles.otherNodes": {
    "zh-CN": "另 {count} 个节点",
    "en-US": "{count} other nodes",
  },
  "browser.styles.clearCurrent": {
    "zh-CN": "清除当前元素的全部调整",
    "en-US": "Clear all adjustments on this element",
  },
  "browser.styles.adjustNote": {
    "zh-CN": "写入 PiDesk 调整样式表 · 刷新即失效 · 作者规则保持只读",
    "en-US": "Written to PiDesk adjust sheet · cleared on reload · author rules stay read-only",
  },
  "browser.styles.emptyAdjust": {
    "zh-CN": "在预览页圈选元素后，这里会变成可拧的属性控件；改动即时热更，不会写进源码。",
    "en-US":
      "Pick an element in the preview to get tweakable controls. Changes hot-update and are never written to source.",
  },
  "browser.styles.addPlaceholder.name": { "zh-CN": "属性名", "en-US": "Property" },
  "browser.styles.addPlaceholder.value": { "zh-CN": "值", "en-US": "Value" },
  "browser.styles.addSubmit": { "zh-CN": "添加属性", "en-US": "Add property" },
  "browser.styles.added": { "zh-CN": "已添加", "en-US": "Added" },
  "browser.styles.addHint.text": {
    "zh-CN": "未在目录中的属性按文本值写入。",
    "en-US": "Properties not in the catalog are written as text values.",
  },
  "browser.styles.addHint.default": {
    "zh-CN": "Enter 添加 · 在 computed 上点 + 可直接搬入调整。",
    "en-US": "Enter to add · click + on computed to move it into adjust.",
  },
  "browser.styles.group.boxModel": { "zh-CN": "盒模型", "en-US": "Box model" },
  "browser.styles.group.border": { "zh-CN": "边框", "en-US": "Border" },
  "browser.styles.group.layout": { "zh-CN": "布局", "en-US": "Layout" },
  "browser.styles.group.flex": { "zh-CN": "Flex", "en-US": "Flex" },
  "browser.styles.group.typography": { "zh-CN": "排版", "en-US": "Typography" },
  "browser.styles.group.visual": { "zh-CN": "视觉", "en-US": "Visual" },
  "browser.styles.group.position": { "zh-CN": "定位", "en-US": "Position" },
  "browser.styles.group.other": { "zh-CN": "其他", "en-US": "Other" },
  "browser.styles.toggleOff": {
    "zh-CN": "临时关闭该声明",
    "en-US": "Temporarily disable this declaration",
  },
  "browser.styles.toggleOn": {
    "zh-CN": "重新启用该声明",
    "en-US": "Re-enable this declaration",
  },
  "browser.styles.toggleOffLabel": { "zh-CN": "关闭", "en-US": "Disable" },
  "browser.styles.toggleOnLabel": { "zh-CN": "启用", "en-US": "Enable" },
  "browser.styles.importantOn": { "zh-CN": "标记 !important", "en-US": "Mark !important" },
  "browser.styles.importantOff": {
    "zh-CN": "取消 !important",
    "en-US": "Unmark !important",
  },
  "browser.styles.removeDecl": { "zh-CN": "删除该调整", "en-US": "Remove this adjust" },
  "browser.styles.targetEmpty": { "zh-CN": "未选中元素", "en-US": "No element selected" },
  "browser.styles.liveBadgeTitle": {
    "zh-CN": "临时调整，刷新即失效",
    "en-US": "Live adjust; cleared on reload",
  },
  "browser.styles.cleared": { "zh-CN": "已清除", "en-US": "Cleared" },
  "browser.styles.applying": { "zh-CN": "应用中…", "en-US": "Applying…" },
  "browser.styles.liveCount": { "zh-CN": "{count} 项临时", "en-US": "{count} live" },
  "browser.styles.noLive": { "zh-CN": "无临时调整", "en-US": "No live adjusts" },
  "browser.styles.gotIt": { "zh-CN": "知道了", "en-US": "Got it" },
  "browser.styles.copyAsCss": {
    "zh-CN": "复制临时调整为 CSS",
    "en-US": "Copy live adjusts as CSS",
  },
  "browser.styles.clearAll": {
    "zh-CN": "全部清除临时调整",
    "en-US": "Clear all live adjusts",
  },
  "browser.styles.colorUnparsed": {
    "zh-CN": "当前值无法解析为取色器",
    "en-US": "Current value cannot open the color picker",
  },
  "browser.styles.pickColor": { "zh-CN": "选择颜色", "en-US": "Pick a color" },
  "browser.styles.lengthHint": {
    "zh-CN": "拖拽 / 滚轮调数值；Shift ×10",
    "en-US": "Drag or scroll to step; Shift ×10",
  },
  "browser.styles.enumPlaceholder": { "zh-CN": "选择…", "en-US": "Select…" },

  // 设计面板（拾取后自动填入 + 手调热更）
  "browser.design.modeLabel": { "zh-CN": "样式编辑模式", "en-US": "Style edit mode" },
  "browser.design.mode.design": { "zh-CN": "设计", "en-US": "Design" },
  "browser.design.mode.css": { "zh-CN": "CSS", "en-US": "CSS" },
  "browser.design.position": { "zh-CN": "位置", "en-US": "Position" },
  "browser.design.layout": { "zh-CN": "布局", "en-US": "Layout" },
  "browser.design.appearance": { "zh-CN": "外观", "en-US": "Appearance" },
  "browser.design.text": { "zh-CN": "文本", "en-US": "Text" },
  "browser.design.background": { "zh-CN": "背景", "en-US": "Background" },
  "browser.design.border": { "zh-CN": "边框", "en-US": "Border" },
  "browser.design.shadow": { "zh-CN": "阴影与模糊", "en-US": "Shadow & blur" },
  "browser.design.rotate": { "zh-CN": "旋转", "en-US": "Rotation" },
  "browser.design.rotateReset": { "zh-CN": "旋转归零", "en-US": "Reset rotation" },
  "browser.design.flipH": { "zh-CN": "水平翻转", "en-US": "Flip horizontal" },
  "browser.design.flipV": { "zh-CN": "垂直翻转", "en-US": "Flip vertical" },
  "browser.design.resetSection": {
    "zh-CN": "清除本组临时调整",
    "en-US": "Clear live adjusts in this section",
  },
  "browser.design.flow": { "zh-CN": "Flow", "en-US": "Flow" },
  "browser.design.flow.block": { "zh-CN": "块级", "en-US": "Block" },
  "browser.design.flow.row": { "zh-CN": "水平 Flex", "en-US": "Flex row" },
  "browser.design.flow.column": { "zh-CN": "垂直 Flex", "en-US": "Flex column" },
  "browser.design.flow.grid": { "zh-CN": "网格", "en-US": "Grid" },
  "browser.design.padding": { "zh-CN": "Padding", "en-US": "Padding" },
  "browser.design.margin": { "zh-CN": "Margin", "en-US": "Margin" },
  "browser.design.horizontal": { "zh-CN": "水平", "en-US": "H" },
  "browser.design.vertical": { "zh-CN": "垂直", "en-US": "V" },
  "browser.design.link": { "zh-CN": "四边联动", "en-US": "Link all sides" },
  "browser.design.unlink": { "zh-CN": "取消联动", "en-US": "Unlink sides" },
  "browser.design.borderBox": { "zh-CN": "Border box", "en-US": "Border box" },
  "browser.design.opacity": { "zh-CN": "不透明度", "en-US": "Opacity" },
  "browser.design.opacityShort": { "zh-CN": "透明", "en-US": "Opa" },
  "browser.design.radius": { "zh-CN": "圆角", "en-US": "Radius" },
  "browser.design.radiusShort": { "zh-CN": "圆角", "en-US": "R" },
  "browser.design.visibility": { "zh-CN": "显示 / 隐藏", "en-US": "Show / hide" },
  "browser.design.drop": { "zh-CN": "提高饱和度", "en-US": "Boost saturation" },
  "browser.design.font": { "zh-CN": "字体", "en-US": "Font" },
  "browser.design.size": { "zh-CN": "Size", "en-US": "Size" },
  "browser.design.color": { "zh-CN": "Color", "en-US": "Color" },
  "browser.design.lineHeight": { "zh-CN": "Line Height", "en-US": "Line Height" },
  "browser.design.lineHeightShort": { "zh-CN": "行高", "en-US": "LH" },
  "browser.design.letterSpacing": {
    "zh-CN": "Letter Spacing",
    "en-US": "Letter Spacing",
  },
  "browser.design.letterSpacingShort": { "zh-CN": "字距", "en-US": "LS" },
  "browser.design.align": { "zh-CN": "对齐方式", "en-US": "Align" },
  "browser.design.alignShort": { "zh-CN": "对齐", "en-US": "Align" },
  "browser.design.align.left": { "zh-CN": "左对齐", "en-US": "Align left" },
  "browser.design.align.center": { "zh-CN": "居中", "en-US": "Align center" },
  "browser.design.align.right": { "zh-CN": "右对齐", "en-US": "Align right" },
  "browser.design.align.justify": { "zh-CN": "两端对齐", "en-US": "Justify" },
  "browser.design.pickColor": { "zh-CN": "选择颜色", "en-US": "Pick color" },
  "browser.design.clearBg": { "zh-CN": "清除背景色", "en-US": "Clear background" },
  "browser.design.add": { "zh-CN": "添加", "en-US": "Add" },
  "browser.design.borderWidth": { "zh-CN": "Width", "en-US": "Width" },
  "browser.design.borderStyle": { "zh-CN": "Style", "en-US": "Style" },
  "browser.design.boxShadow": { "zh-CN": "Box Shadow", "en-US": "Box Shadow" },
  "browser.design.filter": { "zh-CN": "Filter", "en-US": "Filter" },
  "browser.dom.empty": {
    "zh-CN": "连接页面后显示 DOM 树",
    "en-US": "Connect to a page to see the DOM tree",
  },
  "browser.dom.loading": { "zh-CN": "正在读取元素树…", "en-US": "Reading element tree…" },
  "browser.dom.stale": {
    "zh-CN": "节点数据已失效，请重新拾取元素。",
    "en-US": "Node data is stale. Pick an element again.",
  },
  "browser.dom.noSelection": { "zh-CN": "尚未选中元素。", "en-US": "No element selected." },
  "browser.dom.compactChildren": {
    "zh-CN": "侧栏偏窄，暂不展示子元素。",
    "en-US": "Sidebar is narrow; children are hidden.",
  },
  "browser.dom.switchTo": { "zh-CN": "切换到 {label}", "en-US": "Switch to {label}" },
  "browser.box.loading": { "zh-CN": "正在读取盒模型…", "en-US": "Reading box model…" },
  "browser.box.stale": {
    "zh-CN": "节点数据已失效，请重新拾取元素。",
    "en-US": "Node data is stale. Pick an element again.",
  },
  "browser.box.noSelection": { "zh-CN": "尚未选中元素。", "en-US": "No element selected." },
  "browser.box.content": { "zh-CN": "内容区", "en-US": "Content" },
  "browser.box.measurements": {
    "zh-CN": "盒模型尺寸（像素）",
    "en-US": "Box measurements (pixels)",
  },
  "browser.box.top": { "zh-CN": "上", "en-US": "Top" },
  "browser.box.right": { "zh-CN": "右", "en-US": "Right" },
  "browser.box.bottom": { "zh-CN": "下", "en-US": "Bottom" },
  "browser.box.left": { "zh-CN": "左", "en-US": "Left" },
  "browser.viewport.phone": { "zh-CN": "手机尺寸", "en-US": "Phone size" },
  "browser.viewport.phoneSize": {
    "zh-CN": "{model} · {width} × {height}",
    "en-US": "{model} · {width} × {height}",
  },
  "browser.viewport.fit": { "zh-CN": "等比适应面板", "en-US": "Fit to panel" },
  "browser.viewport.widthOnly": { "zh-CN": "仅限制宽度", "en-US": "Width only" },
  "browser.viewport.width": { "zh-CN": "视口宽度", "en-US": "Viewport width" },
  "browser.viewport.presetsLabel": {
    "zh-CN": "视口宽度预设",
    "en-US": "Viewport width presets",
  },
  "browser.viewport.follow": { "zh-CN": "跟随面板", "en-US": "Follow panel" },
  "browser.viewport.followPanel": {
    "zh-CN": "跟随面板宽度",
    "en-US": "Follow panel width",
  },
  "browser.viewport.preset": {
    "zh-CN": "视口宽度 {width}px",
    "en-US": "Viewport {width}px",
  },
  "browser.viewport.custom": {
    "zh-CN": "自定义视口宽度",
    "en-US": "Custom viewport width",
  },
  "browser.viewport.widthPlaceholder": { "zh-CN": "宽度", "en-US": "Width" },
  "browser.more": { "zh-CN": "更多操作", "en-US": "More actions" },
  "browser.moreTrigger": { "zh-CN": "更多", "en-US": "More" },
  "browser.forceReload": { "zh-CN": "强制刷新", "en-US": "Hard reload" },
  "browser.zoom": { "zh-CN": "缩放", "en-US": "Zoom" },
  "browser.zoom.out": { "zh-CN": "缩小", "en-US": "Zoom out" },
  "browser.zoom.in": { "zh-CN": "放大", "en-US": "Zoom in" },
  "browser.clearCookies": { "zh-CN": "清除 Cookie", "en-US": "Clear cookies" },
  "browser.clearCache": { "zh-CN": "清除缓存", "en-US": "Clear cache" },
  "browser.copyText": { "zh-CN": "复制文本", "en-US": "Copy text" },
  "browser.openDevtools": { "zh-CN": "打开开发者工具", "en-US": "Open DevTools" },
  "browser.openExternal": {
    "zh-CN": "在系统浏览器中打开",
    "en-US": "Open in system browser",
  },
  "browser.popup.blocked": {
    "zh-CN": "站内窗口过多（上限 {limit} 个），请先关闭一些页面窗口",
    "en-US": "Too many in-app popups (limit {limit}) — close some windows first",
  },
  "browser.capture": { "zh-CN": "截图", "en-US": "Capture" },
  "browser.capture.region": {
    "zh-CN": "区域截图（拖拽框选）",
    "en-US": "Region capture (drag to select)",
  },
  "browser.region.hint": {
    "zh-CN": "拖拽框选截图区域 · Esc 取消",
    "en-US": "Drag to select · Esc to cancel",
  },
  "browser.disablePick": { "zh-CN": "退出拾取", "en-US": "Exit pick mode" },
  "browser.enablePick": { "zh-CN": "进入拾取", "en-US": "Enter pick mode" },
  "browser.pick.enter": { "zh-CN": "选择元素", "en-US": "Pick element" },
  "browser.pick.exit": { "zh-CN": "退出元素选择", "en-US": "Exit element pick" },
  "browser.pick.exitSelect": {
    "zh-CN": "退出元素选择（ESC 先退到浏览，再按一次退出）",
    "en-US": "Exit element pick (ESC: select → browse → exit)",
  },
  "browser.recents": { "zh-CN": "最近访问", "en-US": "Recent" },
  "browser.recents.title": {
    "zh-CN": "最近访问（本地地址优先）",
    "en-US": "Recent (local addresses first)",
  },
  "browser.recents.empty": { "zh-CN": "暂无记录", "en-US": "No history yet" },
  "browser.errors.title": { "zh-CN": "控制台错误", "en-US": "Console errors" },
  "browser.errors.sectionTitle": {
    "zh-CN": "控制台错误（最近 5 条将随上下文发送）",
    "en-US": "Console errors (last 5 sent with context)",
  },
  "browser.errors.copyAll": { "zh-CN": "复制全部", "en-US": "Copy all" },
  "browser.errors.copyLabel": { "zh-CN": "错误信息", "en-US": "Error messages" },
  "browser.errors.empty": { "zh-CN": "暂无错误", "en-US": "No errors" },
  "browser.empty.title": {
    "zh-CN": "输入地址打开本地开发预览",
    "en-US": "Enter an address to open a local preview",
  },
  "browser.empty.hint": {
    "zh-CN": "如 http://localhost:5173，选中元素后按 Enter 加入对话",
    "en-US": "e.g. http://localhost:5173 — pick an element, press Enter to add to chat",
  },
  "browser.inspector.label": { "zh-CN": "元素检查器", "en-US": "Element inspector" },
  "browser.inspector.target": { "zh-CN": "当前检查目标", "en-US": "Inspecting" },
  "browser.inspector.ancestorTarget": { "zh-CN": "祖先节点", "en-US": "Ancestor" },
  "browser.inspector.elementSize": {
    "zh-CN": "尺寸 {width} × {height}",
    "en-US": "Size {width} × {height}",
  },
  "browser.inspector.resize": {
    "zh-CN": "拖拽调整检查器高度",
    "en-US": "Drag to resize inspector",
  },
  "browser.inspector.content": { "zh-CN": "检查器内容", "en-US": "Inspector content" },
  "browser.inspector.refreshNode": {
    "zh-CN": "重新读取当前元素",
    "en-US": "Refresh current element",
  },
  "browser.inspector.expand": { "zh-CN": "展开检查器", "en-US": "Expand inspector" },
  "browser.inspector.collapse": { "zh-CN": "收起检查器", "en-US": "Collapse inspector" },
  "browser.inspector.float": {
    "zh-CN": "浮窗显示检查器",
    "en-US": "Open inspector as floating window",
  },
  "browser.inspector.floatTitle": {
    "zh-CN": "元素检查器",
    "en-US": "Element inspector",
  },
  "browser.inspector.floatDock": {
    "zh-CN": "停靠回主窗口",
    "en-US": "Dock back to main window",
  },
  "browser.inspector.floatPin": {
    "zh-CN": "固定在最前",
    "en-US": "Keep on top",
  },
  "browser.inspector.floatUnpin": {
    "zh-CN": "取消固定（不再置顶）",
    "en-US": "Unpin (no longer on top)",
  },
  "browser.inspector.floatClose": {
    "zh-CN": "关闭浮窗（停靠回来）",
    "en-US": "Close float (dock back)",
  },
  "browser.inspector.repick": { "zh-CN": "重新拾取", "en-US": "Pick again" },
  "browser.inspector.narrowHint": {
    "zh-CN": "侧栏较窄，检查器展示受限。",
    "en-US": "Sidebar is narrow; inspector is limited.",
  },
  "browser.inspector.stale.navigated": {
    "zh-CN": "页面已刷新，请重新拾取元素",
    "en-US": "Page refreshed; pick an element again",
  },
  "browser.inspector.stale.detached": {
    "zh-CN": "调试器会话已断开（可能被 DevTools 抢占），请重新拾取",
    "en-US": "Debugger session detached (DevTools may have taken over); pick again",
  },
  "browser.inspector.stale.stale": {
    "zh-CN": "该节点已不在文档中，请重新拾取",
    "en-US": "That node is no longer in the document; pick again",
  },

  "browser.toast.externalWarn": {
    "zh-CN": "正在访问外部页面：该页面可执行任意 Web 内容，请注意敏感数据",
    "en-US":
      "Opening an external page: it can run arbitrary web content — watch for sensitive data",
  },
  "browser.toast.maxInstances": {
    "zh-CN": "最多 {count} 个浏览器页面",
    "en-US": "At most {count} browser pages",
  },
  "browser.toast.createFailed": {
    "zh-CN": "新建浏览器页面失败",
    "en-US": "Failed to create browser page",
  },
  "browser.toast.keepOne": {
    "zh-CN": "至少保留一个浏览器页面",
    "en-US": "Keep at least one browser page",
  },
  "browser.toast.closeFailed": {
    "zh-CN": "关闭浏览器页面失败",
    "en-US": "Failed to close browser page",
  },
  "browser.toast.switchFailed": {
    "zh-CN": "切换浏览器页面失败",
    "en-US": "Failed to switch browser page",
  },
  "browser.toast.navigateFailed": { "zh-CN": "导航失败", "en-US": "Navigation failed" },
  "browser.toast.openLocalFailed": {
    "zh-CN": "在侧栏浏览器中打开失败",
    "en-US": "Failed to open in sidebar browser",
  },
  "browser.toast.pickFailed": {
    "zh-CN": "进入拾取模式失败",
    "en-US": "Failed to enter pick mode",
  },
  "browser.toast.pickModeFailed": {
    "zh-CN": "切换拾取模式失败",
    "en-US": "Failed to switch pick mode",
  },
  "browser.toast.captureNoPage": {
    "zh-CN": "截图失败：请确认已打开页面",
    "en-US": "Capture failed: make sure a page is open",
  },
  "browser.toast.regionTooSmall": {
    "zh-CN": "选区太小，请重新框选",
    "en-US": "Selection too small; try again",
  },
  "browser.toast.regionSaveFailed": {
    "zh-CN": "区域截图保存失败",
    "en-US": "Failed to save region capture",
  },
  "browser.toast.regionFailed": {
    "zh-CN": "区域截图失败",
    "en-US": "Region capture failed",
  },
  "browser.toast.noPage": {
    "zh-CN": "浏览器面板尚未打开页面",
    "en-US": "No page open in the browser panel",
  },
  "browser.toast.reloadFailed": { "zh-CN": "刷新失败", "en-US": "Reload failed" },
  "browser.toast.captureFailed": { "zh-CN": "截图失败", "en-US": "Capture failed" },
  "browser.toast.forceReloadFailed": {
    "zh-CN": "强制刷新失败",
    "en-US": "Force reload failed",
  },
  "browser.toast.devtoolsFailed": {
    "zh-CN": "打开 DevTools 失败",
    "en-US": "Failed to open DevTools",
  },
  "browser.toast.cookiesCleared": {
    "zh-CN": "Cookie 已清除",
    "en-US": "Cookies cleared",
  },
  "browser.toast.clearCookiesFailed": {
    "zh-CN": "清除 Cookie 失败",
    "en-US": "Failed to clear cookies",
  },
  "browser.toast.cacheCleared": { "zh-CN": "缓存已清除", "en-US": "Cache cleared" },
  "browser.toast.clearCacheFailed": {
    "zh-CN": "清除缓存失败",
    "en-US": "Failed to clear cache",
  },
});
