!include "WordFunc.nsh"

!ifndef BUILD_UNINSTALLER
Var CodyUpdateLock

!macro customInstallMode
  ${If} ${isUpdated}
  ${AndIf} ${isForceRun}
    ${If} $installMode == "all"
      StrCpy $isForceMachineInstall "1"
    ${Else}
      StrCpy $isForceCurrentInstall "1"
    ${EndIf}
  ${EndIf}
!macroend

!macro customInit
  ${If} ${isUpdated}
  ${AndIf} ${isForceRun}
    ; The previous updater supplies /S. Show the progress page for it too.
    SetSilent normal
    ; For an all-users install, only the elevated installer holds the lock.
    ${If} $installMode == "CurrentUser"
    ${OrIf} ${UAC_IsAdmin}
      ; Exclusive access with FILE_FLAG_DELETE_ON_CLOSE. Windows clears it even if Setup exits early.
      System::Call 'kernel32::CreateFileW(w "$TEMP\cody-${APP_ID}-update.lock", i 0x40010000, i 0, p 0, i 2, i 0x04000102, p 0) p.r0'
      ${If} $0 == -1
        MessageBox MB_OK|MB_ICONEXCLAMATION "C.O.D.Y. Setup could not reserve the update. Close any other C.O.D.Y. Setup window and try again."
        SetErrorLevel 2
        Quit
      ${EndIf}
      StrCpy $CodyUpdateLock $0
    ${EndIf}
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW CodyShowUpdateProgress
!macroend

!macro customFinishPage
  !define MUI_PAGE_CUSTOMFUNCTION_PRE CodySkipUpdateFinishPage
  !ifndef HIDE_RUN_AFTER_FINISH
    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_FUNCTION CodyStartAfterManualSetup
  !endif
  !insertmacro MUI_PAGE_FINISH
!macroend

!macro customHeader
  Function CodyShowUpdateProgress
    ${If} ${isUpdated}
    ${AndIf} ${isForceRun}
      SendMessage $HWNDPARENT ${WM_SETTEXT} 0 "STR:Updating C.O.D.Y."
      !insertmacro MUI_HEADER_TEXT "Installing the C.O.D.Y. update" "C.O.D.Y. will reopen when Setup finishes."
    ${EndIf}
  FunctionEnd

  Function CodySkipUpdateFinishPage
    ${If} ${isUpdated}
    ${AndIf} ${isForceRun}
      Abort
    ${EndIf}
  FunctionEnd

  Function CodyStartAfterManualSetup
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  FunctionEnd

  Function .onInstSuccess
    ${If} ${isUpdated}
    ${AndIf} ${isForceRun}
      !insertmacro MUI_HEADER_TEXT "C.O.D.Y. update installed" "Opening C.O.D.Y."
      ${If} $CodyUpdateLock != ""
        System::Call 'kernel32::CloseHandle(p $CodyUpdateLock)'
      ${EndIf}
      StrCpy $0 "error"
      ${If} ${UAC_IsAdmin}
        ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "--updated"
      ${Else}
        ClearErrors
        Exec '"$appExe" --updated'
        ${IfNot} ${Errors}
          StrCpy $0 "ok"
        ${EndIf}
      ${EndIf}
      ${If} $0 != "ok"
      ${AndIf} $0 != "fallback"
        MessageBox MB_OK|MB_ICONINFORMATION "The update is installed. Open C.O.D.Y. from the Start menu."
      ${EndIf}
    ${EndIf}
  FunctionEnd
!macroend
!endif

!macro customInstall
  ${If} ${isUpdated}
  ${AndIf} ${isForceRun}
    !insertmacro MUI_HEADER_TEXT "Finishing the C.O.D.Y. update" "Checking Windows components before reopening C.O.D.Y."
  ${EndIf}
  InitPluginsDir
  DetailPrint "Preparing C.O.D.Y. engine prerequisites..."
  SetRegView 64
  ReadRegStr $3 HKLM "SYSTEM\CurrentControlSet\Control\Session Manager\Environment" "PROCESSOR_ARCHITECTURE"
  ${If} $3 == "ARM64"
    StrCpy $3 "arm64"
  ${Else}
    StrCpy $3 "x64"
  ${EndIf}
  ReadRegDWORD $1 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\$3" "Installed"
  ReadRegStr $2 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\$3" "Version"
  StrCpy $4 "0"
  ${If} $1 == 1
  ${AndIf} $2 != ""
    StrCpy $0 $2 1
    ${If} $0 == "v"
      StrCpy $2 $2 "" 1
    ${EndIf}
    ${VersionCompare} "$2" "14.51.36247.0" $0
    ${If} $0 != 2
      StrCpy $4 "1"
    ${EndIf}
  ${EndIf}
  ${If} $4 != "1"
  File /oname=$PLUGINSDIR\cody-vc-runtime.exe "${BUILD_RESOURCES_DIR}\vc_redist.x64.exe"
  ExecWait '"$PLUGINSDIR\cody-vc-runtime.exe" /install /quiet /norestart' $0
  ${If} $0 == 3010
    SetRebootFlag true
  ${ElseIf} $0 != 0
  ${AndIf} $0 != 1638
    MessageBox MB_ICONSTOP "The Microsoft runtime could not be installed (code $0). Run C.O.D.Y. setup again with permission to install its prerequisites."
    Abort
  ${EndIf}
  ${EndIf}
  ; WebView2 is normally present on Windows 11. Install it automatically if absent.
  SetRegView 32
  ReadRegStr $1 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ReadRegStr $2 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${If} $1 == ""
  ${OrIf} $1 == "0.0.0.0"
    ${If} $2 == ""
    ${OrIf} $2 == "0.0.0.0"
      DetailPrint "Preparing Microsoft WebView2 for drawing and 3D..."
      File /oname=$PLUGINSDIR\cody-webview.exe "${BUILD_RESOURCES_DIR}\MicrosoftEdgeWebview2Setup.exe"
      ExecWait '"$PLUGINSDIR\cody-webview.exe" /silent /install' $0
      ${If} $0 != 0
        MessageBox MB_ICONSTOP "WebView2 setup could not finish (code $0). Connect to the Internet and run C.O.D.Y. setup again."
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ; Browser sign-in returns to C.O.D.Y.; the CODY engine is bundled.
  WriteRegStr HKCU "Software\Classes\cody" "" "URL:CODY"
  WriteRegStr HKCU "Software\Classes\cody" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\cody\DefaultIcon" "" '"$INSTDIR\C.O.D.Y.exe",0'
  WriteRegStr HKCU "Software\Classes\cody\shell\open\command" "" '"$INSTDIR\C.O.D.Y.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\heyclicky" "" "URL:C.O.D.Y. account connection"
  WriteRegStr HKCU "Software\Classes\heyclicky" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\heyclicky\DefaultIcon" "" '"$INSTDIR\C.O.D.Y.exe",0'
  WriteRegStr HKCU "Software\Classes\heyclicky\shell\open\command" "" '"$INSTDIR\C.O.D.Y.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\clicky" "" "URL:C.O.D.Y. account connection"
  WriteRegStr HKCU "Software\Classes\clicky" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\clicky\DefaultIcon" "" '"$INSTDIR\C.O.D.Y.exe",0'
  WriteRegStr HKCU "Software\Classes\clicky\shell\open\command" "" '"$INSTDIR\C.O.D.Y.exe" "%1"'
  ${If} ${isUpdated}
  ${AndIf} ${isForceRun}
    SetAutoClose true
  ${EndIf}
!macroend

!macro customUnInstall
  ReadRegStr $0 HKCU "Software\Classes\cody\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\C.O.D.Y.exe" "%1"'
    DeleteRegKey HKCU "Software\Classes\cody"
  ${EndIf}
  ReadRegStr $0 HKCU "Software\Classes\heyclicky\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\C.O.D.Y.exe" "%1"'
    DeleteRegKey HKCU "Software\Classes\heyclicky"
  ${EndIf}
  ReadRegStr $0 HKCU "Software\Classes\clicky\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\C.O.D.Y.exe" "%1"'
    DeleteRegKey HKCU "Software\Classes\clicky"
  ${EndIf}
!macroend
