; Regression fixture for scope selection only. No installation, registry access or elevation.
Unicode true
RequestExecutionLevel user
SilentInstall silent
Name "PiDesk uninstall scope regression"
OutFile ".generated\scope-test.exe"

!include LogicLib.nsh
!include /CHARSET=UTF8 "pages.nsh"

Var installMode
Var perMachineInstallationFolder
Var perUserInstallationFolder
Var hasPerMachineInstallation
Var hasPerUserInstallation
Var ExplicitAllUsers
Var ExplicitCurrentUser
Var Report

!define isForAllUsers '$ExplicitAllUsers == "1"'
!define isForCurrentUser '$ExplicitCurrentUser == "1"'

; Keep the test away from builder's real registry and UAC operations.
!macro setInstallModePerAllUsers
  StrCpy $installMode "all"
  StrCpy $INSTDIR $perMachineInstallationFolder
!macroend

!macro setInstallModePerUser
  StrCpy $installMode "CurrentUser"
  StrCpy $INSTDIR $perUserInstallationFolder
!macroend

!macro CheckScope LABEL SOURCE INITIAL_MODE INITIAL_PATH ALL CURRENT EXPECTED_MODE EXPECTED_PATH
  StrCpy $OUTDIR "${SOURCE}"
  StrCpy $INSTDIR "${INITIAL_PATH}"
  StrCpy $installMode "${INITIAL_MODE}"
  StrCpy $hasPerMachineInstallation "1"
  StrCpy $hasPerUserInstallation "1"
  StrCpy $ExplicitAllUsers "${ALL}"
  StrCpy $ExplicitCurrentUser "${CURRENT}"
  !insertmacro customUnInit
  ${If} $installMode != "${EXPECTED_MODE}"
  ${OrIf} $INSTDIR != "${EXPECTED_PATH}"
    FileWrite $Report "FAIL ${LABEL}: mode=$installMode path=$INSTDIR$\r$\n"
    FileClose $Report
    SetErrorLevel 1
    Quit
  ${EndIf}
  FileWrite $Report "PASS ${LABEL}$\r$\n"
!macroend

Section
  FileOpen $Report "$EXEDIR\scope-test.log" w
  IfErrors reportFailed
  StrCpy $perMachineInstallationFolder "$EXEDIR\AllUsers"
  StrCpy $perUserInstallationFolder "$EXEDIR\CurrentUser"

  ; Simulate initMultiUser's per-user default when both installations exist.
  !insertmacro CheckScope "machine source, dual install" "$perMachineInstallationFolder" "CurrentUser" "$perUserInstallationFolder" 0 0 "all" "$perMachineInstallationFolder"
  !insertmacro CheckScope "user source, dual install" "$perUserInstallationFolder" "CurrentUser" "$perUserInstallationFolder" 0 0 "CurrentUser" "$perUserInstallationFolder"
  ; Explicit flags must keep builder's already selected scope, even from the other directory.
  !insertmacro CheckScope "machine source, explicit currentuser" "$perMachineInstallationFolder" "CurrentUser" "$perUserInstallationFolder" 0 1 "CurrentUser" "$perUserInstallationFolder"
  !insertmacro CheckScope "user source, explicit allusers" "$perUserInstallationFolder" "all" "$perMachineInstallationFolder" 1 0 "all" "$perMachineInstallationFolder"
  ; Unknown directories must not force a different registered installation.
  !insertmacro CheckScope "unknown source, user default" "$EXEDIR\Unknown" "CurrentUser" "$perUserInstallationFolder" 0 0 "CurrentUser" "$perUserInstallationFolder"
  !insertmacro CheckScope "unknown source, machine default" "$EXEDIR\Unknown" "all" "$perMachineInstallationFolder" 0 0 "all" "$perMachineInstallationFolder"

  FileClose $Report
  SetErrorLevel 0
  Goto done
  reportFailed:
    SetErrorLevel 2
  done:
SectionEnd
