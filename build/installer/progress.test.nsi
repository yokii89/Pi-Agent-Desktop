; Exercise the first visible page of an upgrade without installing, elevating or launching anything.
Unicode true
RequestExecutionLevel user
AutoCloseWindow true
Name "PiDesk progress regression"
; Compile outside installer/ so its pages.nsh cannot shadow MUI2's Pages.nsh.
!cd ".."
OutFile "installer\.generated\progress-test.exe"

!define BUILD_RESOURCES_DIR "."
!define VERSION "test"
!define isUpdated '1 == 1'
!define UAC_IsInnerInstance '0 == 1'
!include /CHARSET=UTF8 "installer.nsh"
!include MUI2.nsh

; An update with an explicit scope skips the welcome, scope and directory dialogs.
!insertmacro customWelcomePage
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro customHeader

!macro CheckVisible CONTROL EXPECTED
  System::Call 'user32::IsWindowVisible(p ${CONTROL}) i.r9'
  ${If} $9 != ${EXPECTED}
    SetErrorLevel 1
  ${EndIf}
!macroend

Section
  SetDetailsPrint both
  DetailPrint 'Run: "C:\Example\Preview\old-uninstaller.exe" /S /KEEP_APP_DATA /currentuser /D=C:\Example\PiDesk'
  GetDlgItem $0 $HWNDPARENT 0x7f02 ; kDetailsId
  GetDlgItem $1 $mui.InstFilesPage 0x7f04 ; kPercentId
  !insertmacro CheckVisible $0 1
  !insertmacro CheckVisible $1 1
  !insertmacro CheckVisible $mui.Header.Text 0
  !insertmacro CheckVisible $mui.InstFilesPage.ShowLogButton 0
  !insertmacro CheckVisible $mui.InstFilesPage.ProgressBar 1
  !insertmacro CheckVisible $mui.InstFilesPage.Log 0

  ; The old dialog extended past the right edge and covered the footer at 150% DPI.
  System::Alloc 16
  Pop $2
  System::Call 'user32::GetClientRect(p $HWNDPARENT, p r2)'
  System::Call '*$2(i, i, i.r3, i.r4)'
  System::Call 'user32::GetWindowRect(p $mui.InstFilesPage, p r2)'
  System::Call 'user32::MapWindowPoints(p 0, p $HWNDPARENT, p r2, i 2)'
  System::Call '*$2(i.r5, i.r6, i.r7, i.r8)'
  System::Free $2
  ${If} $5 != 0
  ${OrIf} $6 != 0
  ${OrIf} $7 != $3
  ${OrIf} $8 >= $4
    SetErrorLevel 3
  ${EndIf}

  ${NSD_GetStyle} $mui.InstFilesPage.Text $2
  IntOp $2 $2 & ${SS_ENDELLIPSIS}
  ${If} $2 == 0
    SetErrorLevel 2
  ${EndIf}
  SendMessage $0 ${BM_CLICK} 0 0
  !insertmacro CheckVisible $mui.InstFilesPage.Log 1
  SendMessage $0 ${BM_CLICK} 0 0
  !insertmacro CheckVisible $mui.InstFilesPage.Log 0
SectionEnd
