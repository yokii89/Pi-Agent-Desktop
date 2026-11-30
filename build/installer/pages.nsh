!macro PiDesk.WelcomePage PREFIX
  Function ${PREFIX}PiDesk.Welcome
    ; 提权会重新进入安装器；更新或内层提权实例不应再次展示介绍页。
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    ${If} ${UAC_IsInnerInstance}
      Abort
    ${EndIf}

    nsDialogs::Create 1044
    Pop $PiDesk.Dialog
    ${If} $PiDesk.Dialog == error
      Abort
    ${EndIf}
    nsDialogs::SetRTL $(^RTL)
    SetCtlColors $PiDesk.Dialog "${PIDESK_INK}" "${PIDESK_PAPER}"
    ; ID 1200 / 1201 是 helper 与此全幅页面之间的布局契约。
    !if "${PREFIX}" == ""
      ${NSD_CreateLabel} 0 0 100% 24u "$(PiDesk.WelcomeTitle)"
      Pop $PiDesk.Control
      ${NSD_CreateLabel} 0 24u 100% 24u "$(PiDesk.WelcomeText)"
      Pop $PiDesk.Control
      SendMessage $mui.Button.Next 0x160C 0 0 ; BCM_SETSHIELD
      SendMessage $mui.Button.Next ${WM_SETTEXT} 0 "STR:$(PiDesk.Continue)"
    !else
      ${NSD_CreateLabel} 0 0 100% 24u "$(PiDesk.UninstallTitle)"
      Pop $PiDesk.Control
      ${NSD_CreateLabel} 0 24u 100% 48u "$(PiDesk.UninstallText)"
      Pop $PiDesk.Control
    !endif
    Call ${PREFIX}muiPageLoadFullWindow
    nsDialogs::Show
    Call ${PREFIX}muiPageUnloadFullWindow
  FunctionEnd
!macroend

!macro customWelcomePage
  !insertmacro MUI_PAGE_INIT
  !insertmacro MUI_PAGE_FUNCTION_FULLWINDOW
  PageEx custom
    PageCallbacks PiDesk.Welcome
    Caption " "
  PageExEnd
  !insertmacro PiDesk.WelcomePage ""
!macroend

!macro customUnWelcomePage
  !insertmacro MUI_UNPAGE_INIT
  !insertmacro MUI_PAGE_FUNCTION_FULLWINDOW
  UninstPage custom un.PiDesk.Welcome
  !insertmacro PiDesk.WelcomePage "un."
!macroend

!macro customUnInit
  ; builder 在 un.onInit 开头将原始 $INSTDIR 保存为 $OUTDIR，随后 initMultiUser
  ; 会按注册表默认范围改写 $INSTDIR。此处使用仍保留的原始目录，覆盖双安装时的默认选择。
  ; 显式范围参数继续由 builder 决定；在初始化阶段纠正范围也能覆盖 /S 无页面路径。
  ${IfNot} ${isForAllUsers}
  ${AndIfNot} ${isForCurrentUser}
    ${If} $OUTDIR == $perMachineInstallationFolder
      StrCpy $hasPerMachineInstallation "1"
      StrCpy $hasPerUserInstallation "0"
      !insertmacro setInstallModePerAllUsers
    ${ElseIf} $OUTDIR == $perUserInstallationFolder
      StrCpy $hasPerMachineInstallation "0"
      StrCpy $hasPerUserInstallation "1"
      !insertmacro setInstallModePerUser
    ${EndIf}
  ${EndIf}
!macroend

!macro customFinishPage
  !define MUI_FINISHPAGE_NOREBOOTSUPPORT
  !ifndef HIDE_RUN_AFTER_FINISH
    Function PiDesk.StartApp
      Push $0
      Push $1
      ${If} ${isUpdated}
        StrCpy $0 "--updated"
      ${Else}
        StrCpy $0 ""
      ${EndIf}
      ${StdUtils.ExecShellAsUser} $1 "$launchLink" "open" "$0"
      Pop $1
      Pop $0
    FunctionEnd
    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_TEXT "$(PiDesk.Run)"
    !define MUI_FINISHPAGE_RUN_FUNCTION PiDesk.StartApp
  !endif
  !define MUI_FINISHPAGE_TITLE "$(PiDesk.FinishTitle)"
  !define MUI_FINISHPAGE_TEXT "$(PiDesk.FinishText)"
  !define MUI_FINISHPAGE_BUTTON "$(PiDesk.Finish)"
  !insertmacro MUI_PAGE_FINISH
!macroend

!macro customUninstallPage
  !define MUI_FINISHPAGE_NOREBOOTSUPPORT
  !insertmacro MUI_FINISHPAGE_INTERFACE
  !define MUI_FINISHPAGE_TITLE "$(PiDesk.UninstallFinishTitle)"
  !define MUI_FINISHPAGE_TEXT "$(PiDesk.UninstallFinishText)"
  !define MUI_FINISHPAGE_BUTTON "$(PiDesk.Finish)"
!macroend
