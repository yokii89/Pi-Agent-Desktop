import { defineMessages } from "../types";

export const voiceMessages = defineMessages({
  "voice.cuda.description": {
    "zh-CN":
      "可选 NVIDIA 加速，需要兼容的显卡驱动。下载约 3 GB（含运行库），安装及缓存约占 6 GB 磁盘。无需安装 CUDA Toolkit；初始化失败时自动使用 CPU 并提示。普通 Whisper small 默认使用 CPU。",
    "en-US":
      "Optional NVIDIA acceleration; requires a compatible graphics driver. About 3 GB to download including runtime libraries, and 6 GB of disk space with the cache. No CUDA Toolkit required. If initialization fails, transcription switches to the CPU with a notice. Standard Whisper small uses the CPU by default.",
  },
  "voice.notice.cpuFallback": {
    "zh-CN": "NVIDIA 初始化失败，本次已切换到 CPU 转写，识别速度可能变慢。",
    "en-US": "NVIDIA initialization failed. This transcription is using the CPU and may be slower.",
  },
  "voice.error.VOICE_GPU": {
    "zh-CN":
      "NVIDIA 加速无法运行。请检查显卡驱动或可用显存，或在语音设置中选择普通 Whisper small 使用 CPU。已识别文字已保留。",
    "en-US":
      "NVIDIA acceleration could not run. Check the graphics driver and available VRAM, or select standard Whisper small in Voice settings to use the CPU. Recognized text is retained.",
  },
  "voice.error.VOICE_GPU_INSTALL": {
    "zh-CN": "NVIDIA 运行库安装失败，请检查可用磁盘空间后重试下载，或选择普通 Whisper small。",
    "en-US":
      "NVIDIA runtime installation failed. Check free disk space and retry the download, or select standard Whisper small.",
  },
  "voice.error.VOICE_GPU_MISSING": {
    "zh-CN": "NVIDIA 运行库缺失或校验失败，请在语音设置中重新下载此模型。",
    "en-US":
      "NVIDIA runtime files are missing or failed verification. Download this model again in Voice settings.",
  },
  "voice.error.VOICE_CACHE": {
    "zh-CN": "本机临时音频缓存无法读写，收音已停止。已识别文字已保留。",
    "en-US":
      "The local temporary audio cache could not be accessed. Capture stopped; recognized text is retained.",
  },
  "voice.capture.undo": { "zh-CN": "撤销本次语音", "en-US": "Undo this voice input" },
  "voice.capture.delayed": {
    "zh-CN": "正在收音 · 识别稍有延迟",
    "en-US": "Listening · Transcription is catching up",
  },
  "voice.capture.pending": {
    "zh-CN": "正在识别 · 剩余 {count} 段",
    "en-US": "Transcribing · {count} segments remaining",
  },
  "voice.mode.title": { "zh-CN": "语音输入方式", "en-US": "Voice input options" },
  "voice.mode.dictation": { "zh-CN": "语音输入", "en-US": "Dictation" },
  "voice.mode.dictation.description": {
    "zh-CN": "点击开始，边说边显示文字；停顿不关麦，再次点击结束，检查后发送。",
    "en-US":
      "Click to begin and see text as you speak. Pauses keep the microphone on. Click again to finish, review, then send.",
  },
  "voice.setup.title": { "zh-CN": "准备语音输入", "en-US": "Set up voice input" },
  "voice.setup.description": {
    "zh-CN": "先下载语音模型。安装后可在本机离线识别，普通录音和连续输入共用。",
    "en-US":
      "Download a speech model for offline transcription. Dictation and continuous input share this model.",
  },
  "voice.setup.prepare": { "zh-CN": "下载并启用", "en-US": "Download and enable" },
  "voice.setup.ready": {
    "zh-CN": "已准备好，关闭后点击麦克风即可使用。",
    "en-US": "Ready. Close this window, then click the microphone to begin.",
  },
  "voice.setup.done": { "zh-CN": "完成", "en-US": "Done" },
  "voice.setup.advanced": {
    "zh-CN": "其他模型与高级设置",
    "en-US": "Other models and advanced settings",
  },
  "voice.advanced": { "zh-CN": "高级：全局按住说话", "en-US": "Advanced: global hold to talk" },
  "voice.continuous.title": { "zh-CN": "连续语音输入", "en-US": "Continuous voice input" },
  "voice.continuous.edit": { "zh-CN": "编辑待发送补充", "en-US": "Edit unsent supplement" },
  "voice.continuous.send": { "zh-CN": "发送", "en-US": "Send" },
  "voice.continuous.readyToSend": {
    "zh-CN": "AI 已空闲 · 尚未发送",
    "en-US": "AI ready · Not sent",
  },
  "voice.continuous.pending": {
    "zh-CN": "待发送补充 {count} 条",
    "en-US": "{count} unsent supplements",
  },
  "voice.continuous.history": {
    "zh-CN": "已处理 {count} 条",
    "en-US": "{count} processed transcripts",
  },
  "voice.continuous.currentSession": { "zh-CN": "当前会话", "en-US": "Current conversation" },
  "voice.continuous.target": { "zh-CN": "发送到：{title}", "en-US": "Send to: {title}" },
  "voice.continuous.consent": {
    "zh-CN":
      "持续使用麦克风，在本机识别。短停顿只用于识别，较明显的停顿后，AI 空闲时合并发送；忙碌时保留为待发送补充。请避免录入旁人或不想发送的声音。",
    "en-US":
      "Keep the microphone on for local transcription. Short pauses only transcribe; a longer pause sends the combined text while AI is idle. While busy, text stays unsent. Avoid capturing other people or unwanted audio.",
  },
  "voice.continuous.sharing": {
    "zh-CN":
      "桌面操作首次启用时同意一次。AI 忙碌时，转写保留为待发送补充。切会话或隐藏窗口会关闭麦克风，返回后需手动开启。",
    "en-US":
      "Computer use needs consent on first use. While AI is busy, transcripts stay as unsent supplements. Switching conversations or hiding the window closes the microphone; start again manually when you return.",
  },
  "voice.continuous.start": {
    "zh-CN": "开始监听 · 空闲时自动发送",
    "en-US": "Start listening · Auto-send while idle",
  },
  "voice.continuous.stop": { "zh-CN": "关闭麦克风", "en-US": "Close microphone" },
  "voice.continuous.stopTask": {
    "zh-CN": "停止 AI／桌面任务",
    "en-US": "Stop AI / desktop task",
  },
  "voice.continuous.preparing": {
    "zh-CN": "正在准备连续语音",
    "en-US": "Preparing continuous voice",
  },
  "voice.continuous.listening": {
    "zh-CN": "正在听",
    "en-US": "Listening",
  },
  "voice.continuous.speaking": {
    "zh-CN": "正在收音",
    "en-US": "Hearing speech",
  },
  "voice.continuous.paused": {
    "zh-CN": "麦克风已关闭",
    "en-US": "Microphone closed",
  },
  "voice.continuous.stopped": {
    "zh-CN": "待发送文字仍可编辑和发送。继续说话时，请重新开启麦克风。",
    "en-US":
      "Unsent text can still be edited and sent. Open the microphone again to continue speaking.",
  },
  "voice.continuous.ready": { "zh-CN": "等待下一句话", "en-US": "Ready for the next phrase" },
  "voice.continuous.work": {
    "zh-CN": "{state} · 等待转写 {count} 段",
    "en-US": "{state} · {count} phrases awaiting transcription",
  },
  "voice.continuous.context.idle": {
    "zh-CN": "AI 空闲：完整转写将发送到本会话。",
    "en-US": "AI idle: completed text will be sent to this session.",
  },
  "voice.continuous.context.generating": {
    "zh-CN": "AI 正在回复，说的话会保留为待发送补充。",
    "en-US": "AI is replying. Your words will stay as unsent supplements.",
  },
  "voice.continuous.context.executing": {
    "zh-CN": "桌面正在自动执行。说话会暂存文字；立即停下请点击「停止 AI／桌面任务」。",
    "en-US":
      "Desktop actions are running automatically. Your words stay in the inbox. Use Stop when you need to stop immediately.",
  },
  "voice.continuous.destination.waiting": {
    "zh-CN": "待发送补充 · 尚未发送",
    "en-US": "Unsent supplement · Not sent",
  },
  "voice.continuous.destination.sending": {
    "zh-CN": "正在交给原会话",
    "en-US": "Delivering to the original session",
  },
  "voice.continuous.destination.sent": {
    "zh-CN": "已发送到原会话",
    "en-US": "Sent to the original session",
  },
  "voice.continuous.destination.draft": {
    "zh-CN": "正在保存到原会话草稿",
    "en-US": "Saving to the original session draft",
  },
  "voice.continuous.destination.saved": {
    "zh-CN": "已保存到原会话草稿",
    "en-US": "Saved to the original session draft",
  },
  "voice.continuous.save": { "zh-CN": "保存到草稿", "en-US": "Save to draft" },
  "voice.continuous.interrupt": { "zh-CN": "打断并发送", "en-US": "Interrupt and send" },
  "voice.continuous.discard": { "zh-CN": "移除此条转写", "en-US": "Remove this transcript" },
  "voice.error.VOICE_VAD": {
    "zh-CN": "语音分段引擎不可用，监听已暂停。请重新开启；仍失败时检查应用资源。",
    "en-US":
      "Speech segmentation is unavailable. Listening paused. Start again; check app resources if it keeps failing.",
  },
  "voice.error.VOICE_BACKPRESSURE": {
    "zh-CN": "语音处理已达上限，监听已暂停。已转写文字保留在收件箱；处理后可重新开启。",
    "en-US":
      "Voice processing reached its limit. Listening paused; completed text stays in the inbox. Review it before starting again.",
  },
  "voice.error.VOICE_SENTENCE_LIMIT": {
    "zh-CN": "音频分段异常，收音已停止。已识别文字保留在原会话。",
    "en-US":
      "Audio segmentation failed and capture stopped. Recognized text stays in the original conversation.",
  },
  "voice.error.VOICE_CAPTURE_LOST": {
    "zh-CN": "采集或窗口状态已变化，监听已停止，麦克风已释放。请明确重新开启。",
    "en-US":
      "Capture or window state changed. Listening stopped and the microphone was released. Start again manually.",
  },
  "voice.error.VOICE_IDENTITY": {
    "zh-CN": "会话或访问状态已变化。文字保留在原会话，可先保存到草稿后再发送。",
    "en-US":
      "The conversation or its access changed. Text stays in the original conversation; save it to the draft before sending again.",
  },
  "voice.error.VOICE_SESSION_BUSY": {
    "zh-CN": "会话正在运行，文字已保留，未自动插队。",
    "en-US": "The session is busy. Text was retained without automatically interrupting.",
  },
  "voice.title": { "zh-CN": "语音输入", "en-US": "Voice input" },
  "voice.description": {
    "zh-CN": "点击麦克风开始，边说边显示文字，再次点击结束。可以随时停顿思考，检查草稿后再发送。",
    "en-US":
      "Click the microphone to begin and see text as you speak. Pause to think whenever you need. Click again to finish, then review your draft and send.",
  },
  "voice.provider": { "zh-CN": "转写方式", "en-US": "Transcription" },
  "voice.local": { "zh-CN": "内置离线模型", "en-US": "On-device model" },
  "voice.whisper-local": { "zh-CN": "本机 Whisper 服务", "en-US": "Local Whisper server" },
  "voice.privacy": {
    "zh-CN":
      "这两种方式都在本机转写。待识别音频临时缓存在本机，识别后删除，取消时清理。发送草稿后，文字会交给当前会话模型处理。",
    "en-US":
      "Both options transcribe on this computer. Pending audio is cached locally and deleted after recognition or cancellation. Sending your draft passes its text to the current session model.",
  },
  "voice.model": { "zh-CN": "离线模型", "en-US": "Speech model" },
  "voice.language": { "zh-CN": "识别语言", "en-US": "Language" },
  "voice.language.auto": { "zh-CN": "自动识别", "en-US": "Detect automatically" },
  "voice.language.zh": { "zh-CN": "中文", "en-US": "Chinese" },
  "voice.language.en": { "zh-CN": "英语", "en-US": "English" },
  "voice.language.de": { "zh-CN": "德语", "en-US": "German" },
  "voice.language.es": { "zh-CN": "西班牙语", "en-US": "Spanish" },
  "voice.language.fr": { "zh-CN": "法语", "en-US": "French" },
  "voice.languages.multilingual": {
    "zh-CN": "支持中文及多种语言",
    "en-US": "Chinese and many other languages",
  },
  "voice.languages.european": {
    "zh-CN": "25 种欧洲语言，不支持中文",
    "en-US": "25 European languages; Chinese is unsupported",
  },
  "voice.languages.four": {
    "zh-CN": "英语、法语、德语、西班牙语，需选择语言",
    "en-US": "English, French, German or Spanish; choose a language",
  },
  "voice.endpoint": { "zh-CN": "转写接口地址", "en-US": "Transcription endpoint" },
  "voice.endpoint.description": {
    "zh-CN": "填写本机 whisper.cpp 或兼容服务的完整接口地址，使用 127.0.0.1 或 [::1]。",
    "en-US":
      "Enter the full transcription URL for whisper.cpp or a compatible server on 127.0.0.1 or [::1].",
  },
  "voice.serverModel": { "zh-CN": "服务模型名", "en-US": "Server model name" },
  "voice.serverModel.description": {
    "zh-CN": "与本机服务要求的模型名一致；whisper.cpp 通常可保留默认值。",
    "en-US": "Use the name expected by your server. whisper.cpp usually accepts the default.",
  },
  "voice.save": { "zh-CN": "保存语音设置", "en-US": "Save voice settings" },
  "voice.saved": { "zh-CN": "语音设置已保存", "en-US": "Voice settings saved" },
  "voice.models": { "zh-CN": "模型下载", "en-US": "Downloaded models" },
  "voice.models.description": {
    "zh-CN": "模型首次下载需要联网；安装后可离线识别。",
    "en-US": "The first download needs internet access. Installed models transcribe offline.",
  },
  "voice.download": { "zh-CN": "下载", "en-US": "Download" },
  "voice.remove": { "zh-CN": "移除模型", "en-US": "Remove model" },
  "voice.cancelDownload": { "zh-CN": "取消下载", "en-US": "Cancel download" },
  "voice.state.missing": { "zh-CN": "未安装", "en-US": "Not installed" },
  "voice.state.ready": { "zh-CN": "已安装", "en-US": "Installed" },
  "voice.state.downloading": { "zh-CN": "下载中", "en-US": "Downloading" },
  "voice.state.verifying": { "zh-CN": "校验中", "en-US": "Verifying" },
  "voice.state.error": { "zh-CN": "下载失败", "en-US": "Download failed" },
  "voice.test": { "zh-CN": "录音测试", "en-US": "Try transcription" },
  "voice.test.description": {
    "zh-CN": "先保存设置，再点击开始说话；再次点击结束。测试文字会逐段显示在这里。",
    "en-US":
      "Save your settings, then click to start speaking and again to finish. Text appears here as it is recognized.",
  },
  "voice.transcript": { "zh-CN": "转写结果", "en-US": "Transcript" },
  "voice.desktop.enable": { "zh-CN": "全局按住说话", "en-US": "Global hold to talk" },
  "voice.desktop.shortcut": { "zh-CN": "说话快捷键", "en-US": "Talk shortcut" },
  "voice.desktop.consent": {
    "zh-CN":
      "桌面任务有效时，按住快捷键说话，松开后转写到原会话。会话空闲时提交，忙碌时保留草稿；执行中说话先暂停桌面输入，转写只入草稿。Esc 取消录音，双 Esc 停止任务。保存设置后生效。",
    "en-US":
      "During an active desktop task, hold the shortcut to talk and release to transcribe to the original conversation. Idle conversations receive the message; busy ones keep a draft. Talking during execution pauses desktop input and keeps a draft. Esc cancels recording; double Esc stops the task. Save to apply.",
  },
  "voice.desktop.ready": {
    "zh-CN": "按住 {shortcut} 说话，松开提交",
    "en-US": "Hold {shortcut} to talk; release to submit",
  },
  "voice.desktop.conflict": {
    "zh-CN": "{shortcut} 已被占用，请在语音设置中更换快捷键",
    "en-US": "{shortcut} is in use. Choose another shortcut in Voice input settings",
  },
  "voice.desktop.unavailable": {
    "zh-CN": "说话快捷键不可用，请检查语音设置与桌面任务状态",
    "en-US": "Talk shortcut unavailable. Check voice settings and desktop task status",
  },
  "voice.desktop.preparing": {
    "zh-CN": "正在准备麦克风，请保持按住",
    "en-US": "Preparing microphone; keep holding",
  },
  "voice.desktop.recording": {
    "zh-CN": "正在收音并识别，松开后完成尾句并提交",
    "en-US": "Listening and transcribing; release to finish and submit",
  },
  "voice.desktop.encoding": { "zh-CN": "正在处理录音", "en-US": "Processing recording" },
  "voice.desktop.transcribing": {
    "zh-CN": "正在转写，可在状态条或托盘取消",
    "en-US": "Transcribing; cancel in the status bar or tray",
  },
  "voice.desktop.submitting": {
    "zh-CN": "正在提交到原会话",
    "en-US": "Submitting to the original session",
  },
  "voice.desktop.draft": {
    "zh-CN": "任务状态已变化，转写文字已保留在原会话草稿中",
    "en-US": "The task changed. The transcript is in the original session’s draft",
  },
  "voice.desktop.interrupted": {
    "zh-CN": "桌面任务已暂停。新指令已保留在原会话草稿，检查后可发送",
    "en-US": "Desktop task paused. Review and send the new instruction from the original draft",
  },
  "voice.empty": { "zh-CN": "没有识别到语音文字", "en-US": "No speech was transcribed" },
  "voice.capture.idle": { "zh-CN": "开始语音输入", "en-US": "Start voice input" },
  "voice.capture.preparing": { "zh-CN": "正在准备麦克风", "en-US": "Preparing microphone" },
  "voice.capture.recording": { "zh-CN": "结束收音", "en-US": "Finish recording" },
  "voice.capture.listening": { "zh-CN": "正在收音", "en-US": "Recording" },
  "voice.capture.transcribing": {
    "zh-CN": "正在完成剩余识别…",
    "en-US": "Finishing transcription…",
  },
  "voice.capture.cancel": { "zh-CN": "取消语音输入", "en-US": "Cancel voice input" },
  "voice.error.VOICE_SETTINGS": {
    "zh-CN": "语音设置无效，请检查转写方式和语言。",
    "en-US": "Check the voice provider and language settings.",
  },
  "voice.error.VOICE_ENDPOINT": {
    "zh-CN": "转写接口必须使用 127.0.0.1 或 [::1]，且不含账号、查询参数或片段。",
    "en-US": "Use a URL on 127.0.0.1 or [::1], without credentials, query parameters or fragments.",
  },
  "voice.error.VOICE_MODEL": {
    "zh-CN": "无法使用这个语音模型。",
    "en-US": "This speech model is unavailable.",
  },
  "voice.error.VOICE_MODEL_MISSING": {
    "zh-CN": "请先在设置 → 语音输入中下载模型；已有文件校验失败时请重新下载。",
    "en-US":
      "Download the model in Settings → Voice input. Download it again if existing files fail verification.",
  },
  "voice.error.VOICE_DOWNLOAD_BUSY": {
    "zh-CN": "请等待模型下载完成，或先取消当前下载。",
    "en-US": "Wait for the model download to finish, or cancel it first.",
  },
  "voice.error.VOICE_BUSY": {
    "zh-CN": "已有语音操作正在进行，请先结束或取消。",
    "en-US": "Finish or cancel the current voice operation first.",
  },
  "voice.error.VOICE_DISK_SPACE": {
    "zh-CN": "磁盘空间不足，请释放空间后重试。",
    "en-US": "Free some disk space, then try again.",
  },
  "voice.error.VOICE_DOWNLOAD": {
    "zh-CN": "模型下载失败，请检查网络后重试。",
    "en-US": "The model download failed. Check your connection and try again.",
  },
  "voice.error.VOICE_INTEGRITY": {
    "zh-CN": "模型文件校验失败，请重新下载。",
    "en-US": "Model verification failed. Download it again.",
  },
  "voice.error.VOICE_ENGINE": {
    "zh-CN": "离线识别引擎未能完成转写，请重试。",
    "en-US": "The speech engine could not finish transcription. Try again.",
  },
  "voice.error.VOICE_LANGUAGE": {
    "zh-CN": "这个模型不支持所选语言，请更换模型或语言。",
    "en-US": "This model does not support the selected language.",
  },
  "voice.error.VOICE_AUDIO": {
    "zh-CN": "录音无法读取或超过限制，请重新录制。",
    "en-US": "The recording is invalid or exceeds the limit. Record it again.",
  },
  "voice.error.VOICE_MICROPHONE": {
    "zh-CN": "无法使用麦克风，请检查设备和 Windows 麦克风权限。",
    "en-US": "Check your microphone and Windows microphone permissions.",
  },
  "voice.error.VOICE_TIMEOUT": {
    "zh-CN": "转写超时，已停止。可缩短录音或更换较小模型后重试。",
    "en-US": "Transcription timed out and stopped. Try a shorter recording or a smaller model.",
  },
  "voice.error.VOICE_LOCAL_SERVER": {
    "zh-CN": "本机转写服务未响应或请求失败，请检查服务是否启动及接口地址。",
    "en-US": "Check that your local transcription server is running and the endpoint is correct.",
  },
  "voice.error.VOICE_RESPONSE": {
    "zh-CN": "本机服务返回了无效的转写结果。",
    "en-US": "The local server returned an invalid transcript.",
  },
  "voice.error.VOICE_SAVE": {
    "zh-CN": "语音设置保存失败，请重试。",
    "en-US": "Voice settings could not be saved. Try again.",
  },
});
