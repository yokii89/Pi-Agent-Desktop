import { defineMessages } from "../types";

export const voiceMessages = defineMessages({
  "voice.title": { "zh-CN": "语音输入", "en-US": "Voice input" },
  "voice.description": {
    "zh-CN": "在输入栏点击麦克风，再次点击结束录音。识别结果进入可编辑草稿，由你确认发送。",
    "en-US":
      "Click the microphone in the composer, then click again to finish. Review the transcript in your draft before sending.",
  },
  "voice.provider": { "zh-CN": "转写方式", "en-US": "Transcription" },
  "voice.local": { "zh-CN": "内置离线模型", "en-US": "On-device model" },
  "voice.whisper-local": { "zh-CN": "本机 Whisper 服务", "en-US": "Local Whisper server" },
  "voice.privacy": {
    "zh-CN": "这两种方式都在本机转写。发送草稿后，文字会交给当前会话模型处理。",
    "en-US":
      "Both options transcribe on this computer. Sending your draft passes its text to the current session model.",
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
    "zh-CN": "先保存设置，再录制一段语音。单次最多 30 秒；测试文字仅显示在这里。",
    "en-US": "Save your settings, then record up to 30 seconds. Test transcripts appear only here.",
  },
  "voice.transcript": { "zh-CN": "转写结果", "en-US": "Transcript" },
  "voice.desktop.enable": { "zh-CN": "全局按住说话", "en-US": "Global hold to talk" },
  "voice.desktop.shortcut": { "zh-CN": "说话快捷键", "en-US": "Talk shortcut" },
  "voice.desktop.consent": {
    "zh-CN":
      "先在会话顶栏选择并授权桌面窗口。在 PiDesk 或其他应用中按住快捷键录音，松开后自动转写并提交到原会话。仅在原任务仍有效且会话空闲时提交；否则保留原会话草稿。执行中说话会停止桌面输入，需重新授权后发送新指令。Esc 取消录音，双 Esc 停止桌面任务。保存设置后生效。",
    "en-US":
      "Choose and authorize a desktop window in the session titlebar. Hold the shortcut in PiDesk or another app; releasing transcribes and submits to the original session only while its task is valid and idle. Otherwise, text stays in that session’s draft. Talking during execution stops desktop input; authorize again before sending the new instruction. Esc cancels recording; double Esc stops the task. Save to apply.",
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
    "zh-CN": "说话快捷键不可用，请停止后重新授权桌面窗口",
    "en-US": "Talk shortcut unavailable. Stop and authorize the desktop window again",
  },
  "voice.desktop.preparing": {
    "zh-CN": "正在准备麦克风，请保持按住",
    "en-US": "Preparing microphone; keep holding",
  },
  "voice.desktop.recording": {
    "zh-CN": "正在录音，松开后转写并提交",
    "en-US": "Recording; release to transcribe and submit",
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
    "zh-CN": "桌面输入已停止。新指令已保留在原会话草稿，重新授权后可发送",
    "en-US":
      "Desktop input stopped. Review the new instruction in the original draft and authorize again before sending",
  },
  "voice.empty": { "zh-CN": "没有识别到语音文字", "en-US": "No speech was transcribed" },
  "voice.capture.idle": { "zh-CN": "开始语音输入", "en-US": "Start voice input" },
  "voice.capture.preparing": { "zh-CN": "正在准备麦克风", "en-US": "Preparing microphone" },
  "voice.capture.recording": { "zh-CN": "结束并转写", "en-US": "Finish and transcribe" },
  "voice.capture.transcribing": { "zh-CN": "正在转写…", "en-US": "Transcribing…" },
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
