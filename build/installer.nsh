; PiDesk NSIS 界面入口。由 electron-builder 在主模板之前加载；安装与卸载分别编译。
; MUI 配方必须在页面宏展开前定义，customHeader 此时已经太晚。
; 只扩展页面，不替换 builder 的安装段、权限处理、更新参数或卸载数据策略。

!include /CHARSET=UTF8 "${BUILD_RESOURCES_DIR}\installer\theme.nsh"
!include /CHARSET=UTF8 "${BUILD_RESOURCES_DIR}\installer\strings.nsh"
!include /CHARSET=UTF8 "${BUILD_RESOURCES_DIR}\installer\pages.nsh"

; 让原生文字按系统 DPI 绘制，避免 Windows 对整个窗口做位图放大。
ManifestDPIAware true
SetFont /LANG=1033 "Segoe UI" 9
SetFont /LANG=2052 "Microsoft YaHei UI" 9

!define MUI_BGCOLOR "${PIDESK_PAPER}"
!define MUI_TEXTCOLOR "${PIDESK_INK}"
!define MUI_INSTFILESPAGE_COLORS "${PIDESK_INK} ${PIDESK_PAPER}"
; MUI sets this header only after IfAbort confirms the installation result.
!ifdef BUILD_UNINSTALLER
  !define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "$(PiDesk.UninstallFailed)"
!else
  !define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "$(PiDesk.InstallFailed)"
!endif
!ifdef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.PiDesk.GUIInit
!else
  !define MUI_CUSTOMFUNCTION_GUIINIT PiDesk.GUIInit
!endif

!macro PiDesk.GUIInit PREFIX
  Function ${PREFIX}PiDesk.GUIInit
    Push $0
    Push $1
    InitPluginsDir
    File "/oname=$PLUGINSDIR\PiDeskTitleBar.dll" "${BUILD_RESOURCES_DIR}\installer\.generated\PiDeskTitleBar.dll"
    ; System 插件把模块名两侧的引号当作路径字符；整段调用已由单引号界定。
    System::Call '$PLUGINSDIR\PiDeskTitleBar.dll::PiDeskTitleBarAttach(p $HWNDPARENT) i.r0'
    !if "${PREFIX}" == ""
      StrCpy $0 "$(PiDesk.Caption)"
      StrCpy $1 0
    !else
      StrCpy $0 "$(PiDesk.UninstallCaption)"
      StrCpy $1 1
    !endif
    ; 此换行分隔顺序与 wizard.cpp 的 Text 枚举一一对应。
    StrCpy $0 "$(PiDesk.FontFace)$\n$0$\n$(PiDesk.Scope)$\n$(PiDesk.CurrentUser)$\n$(PiDesk.AllUsers)$\n$(PiDesk.Admin)$\n$(PiDesk.Directory)$\n$(PiDesk.Browse)$\n$(PiDesk.Continue)$\n$(PiDesk.Back)$\n$(PiDesk.Cancel)$\n$(PiDesk.Install)$\n$(PiDesk.Uninstall)$\n$(PiDesk.Finish)$\n$(PiDesk.InstallingTitle)$\n$(PiDesk.UninstallingTitle)$\n$(PiDesk.Details)$\n$(PiDesk.HideDetails)$\n$(PiDesk.ScopeText)$\n$(PiDesk.CurrentUserText)$\n$(PiDesk.AllUsersText)$\n$(PiDesk.DirectoryText)$\n$(PiDesk.InstallFailed)$\n$(PiDesk.UninstallFailed)$\n$(PiDesk.FailureText)$\n$(PiDesk.Close)$\n$(PiDesk.UninstallScope)$\n$(PiDesk.UninstallScopeText)$\n$(PiDesk.CurrentUserRemovalText)$\n$(PiDesk.AllUsersRemovalText)$\n$(PiDesk.UninstallingText)$\n$(PiDesk.InstallProgress)$\n$(PiDesk.UninstallProgress)"
    ; 文案通过寄存器传递，避免 & 等本地化字符进入 System 调用表达式解析。
    System::Call '$PLUGINSDIR\PiDeskTitleBar.dll::PiDeskWizardAttach(p $HWNDPARENT, i r1, w "v${VERSION}", w r0) i.r0'
    Pop $1
    Pop $0
    SetCtlColors $mui.Header.SubText "${PIDESK_MUTED}" "${PIDESK_PAPER}"
    SetCtlColors $mui.Branding.Text "${PIDESK_MUTED}" "${PIDESK_PAPER}"
    SetCtlColors $mui.Branding.Background "${PIDESK_MUTED}" "${PIDESK_PAPER}"
    ShowWindow $mui.Branding.Text ${SW_HIDE}
    ShowWindow $mui.Branding.Background ${SW_HIDE}
    ; helper 保留原生控件类型与消息，由 builder 继续负责焦点、提权和安装行为。
    SetCtlColors $HWNDPARENT "${PIDESK_INK}" "${PIDESK_PAPER}"
  FunctionEnd
!macroend

; 语言表已在 customHeader 前加入；MUI 变量也已声明，可安全生成 GUI 回调。
!macro customHeader
  !ifndef BUILD_UNINSTALLER
    !insertmacro PiDesk.GUIInit ""
  !else
    !insertmacro PiDesk.GUIInit "un."
  !endif
  ShowInstDetails hide
  ShowUninstDetails hide
!macroend
