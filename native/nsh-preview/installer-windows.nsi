Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma

!include "MUI2.nsh"
!include "x64.nsh"
!include "WordFunc.nsh"
!include "nsDialogs.nsh"

Var Stage
Var Downgrade
Var ProfileSource
Var ProfileInput
!define PRODUCT "SuperPoE2 NSH Preview"
!define APP_EXE "superpoe-nsh-preview.exe"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\com.yoyofx.superpoe.nshpreview"

Name "${PRODUCT}"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\${PRODUCT}"

!insertmacro MUI_PAGE_WELCOME
Page custom ProfilePage ProfilePageLeave
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro LockSetup
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\SuperPoE2-NshPreview-Setup") p .r1 ?e'
  Pop $0
  ${If} $1 == 0
  ${OrIf} $0 == 183
    MessageBox MB_ICONSTOP|MB_OK "Another NSH preview setup may be running. Close it and retry."
    Abort
  ${EndIf}
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP|MB_OK "This preview requires Windows x64."
    Abort
  ${EndIf}
  SetShellVarContext current
  !insertmacro LockSetup
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${PRODUCT}"
  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "DisplayVersion"
  ${VersionCompare} "$0" "${VERSION}" $1
  ${If} $0 != ""
  ${AndIf} $1 == 1
    MessageBox MB_ICONQUESTION|MB_YESNO|MB_DEFBUTTON2 "Roll back SuperPoE2 NSH Preview from $0 to ${VERSION}? Setup will check your profile before changing the installation." /SD IDNO IDYES +2
    Abort
    StrCpy $Downgrade "1"
  ${EndIf}
  System::Call 'kernel32::SetEnvironmentVariableW(w "SUPERPOE_NSH_ROLLBACK_PROFILE", p 0)'
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "installer-profile.ps1"
  File "installer-transaction.ps1"
FunctionEnd

Function CheckProfile
  StrCpy $0 $ProfileSource
  System::Call 'kernel32::SetEnvironmentVariableW(w "SUPERPOE_NSH_ROLLBACK_PROFILE", w r0) i .r1'
  ${If} $1 == 0
    StrCpy $0 "1"
    StrCpy $1 "Could not pass the selected profile folder to setup."
    Return
  ${EndIf}
  nsExec::ExecToStack /OEM '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\installer-transaction.ps1" -Install "$INSTDIR" -Stage "$PLUGINSDIR" -Shortcut "$SMPROGRAMS\${PRODUCT}.lnk" -Version "${VERSION}" -CheckProfile'
  Pop $0
  Pop $1
FunctionEnd

Function ProfilePage
  ${If} $Downgrade != "1"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "Rollback profile" "Check the NSH configuration before installing the older version."
  Call CheckProfile
  ${If} $0 == "0"
    StrCpy $1 "This profile passes the v1 compatibility check."
  ${EndIf}
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 34u "Leave the folder blank to keep the current profile. To use a pre-migration NSH profile copy, choose its folder. Setup will keep the current profile in a separate folder."
  Pop $0
  ${NSD_CreateLabel} 0 37u 100% 32u "$1"
  Pop $0
  ${NSD_CreateDirRequest} 0 72u 76% 13u "$ProfileSource"
  Pop $ProfileInput
  ${NSD_CreateBrowseButton} 79% 71u 21% 15u "Browse..."
  Pop $0
  ${NSD_OnClick} $0 BrowseProfile
  nsDialogs::Show
FunctionEnd

Function BrowseProfile
  Pop $0
  ${NSD_GetText} $ProfileInput $0
  nsDialogs::SelectFolderDialog "Choose a pre-migration NSH profile folder" "$0"
  Pop $0
  ${If} $0 != error
    ${NSD_SetText} $ProfileInput "$0"
  ${EndIf}
FunctionEnd

Function ProfilePageLeave
  ${NSD_GetText} $ProfileInput $ProfileSource
  Call CheckProfile
  ${If} $0 != "0"
    MessageBox MB_ICONSTOP|MB_OK "Setup cannot use this profile.$\r$\n$1"
    Abort
  ${EndIf}
FunctionEnd

Section "Install"
  ClearErrors
  CreateDirectory "$LOCALAPPDATA\Programs"
  GetTempFileName $Stage "$LOCALAPPDATA\Programs"
  IfErrors prepareFailed
  Delete "$Stage"
  SetOutPath "$Stage"
  File /oname=legacy-files.txt "${LEGACY_FILES}"
  SetOutPath "$Stage\new"
  WriteUninstaller "$Stage\new\Uninstall.exe"
  File /r "${PAYLOAD}\*"
  IfErrors installFailed
  nsExec::ExecToStack /OEM '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\installer-transaction.ps1" -Install "$INSTDIR" -Stage "$Stage" -Shortcut "$SMPROGRAMS\${PRODUCT}.lnk" -Version "${VERSION}" -LegacyHash "${LEGACY_HASH}"'
  Pop $0
  Pop $1
  SetOutPath "$TEMP"
  StrCmp $0 "0" installDone
  StrCmp $0 "1" installFailed
  MessageBox MB_ICONSTOP|MB_OK "Setup could not complete recovery. Retained staging files at $Stage.$\r$\n$1" /SD IDOK
  Abort
  installFailed:
    SetOutPath "$TEMP"
    RMDir /r "$Stage"
    MessageBox MB_ICONSTOP|MB_OK "Setup did not complete.$\r$\n$1" /SD IDOK
    Abort
  prepareFailed:
    MessageBox MB_ICONSTOP|MB_OK "Could not prepare staging files for NSH Preview." /SD IDOK
    Abort
  installDone:
    RMDir /r "$Stage"
    ${If} $1 != ""
      MessageBox MB_ICONINFORMATION|MB_OK "$1" /SD IDOK
    ${EndIf}
SectionEnd

Function un.onInit
  SetShellVarContext current
  !insertmacro LockSetup
  StrCmp $INSTDIR "$LOCALAPPDATA\Programs\${PRODUCT}" permitted
  MessageBox MB_ICONSTOP|MB_OK "This uninstaller can only remove the default NSH preview installation."
  Abort
  permitted:
FunctionEnd

!macro RequireOrdinaryDirectory PATH
  System::Call 'kernel32::GetFileAttributesW(w "${PATH}") i .r0'
  ${If} $0 != -1
    IntOp $0 $0 & 0x400
    ${If} $0 != 0
      Goto linkedDirectory
    ${EndIf}
  ${EndIf}
!macroend

Section "Uninstall"
  !insertmacro RequireOrdinaryDirectory "$INSTDIR"
  !include "${CHECK_DIRS}"
  ClearErrors
  Delete "$INSTDIR\${APP_EXE}"
  IfErrors uninstallFailed
  !include "${DELETE_FILES}"
  IfErrors uninstallFailed
  !include "${REMOVE_DIRS}"
  Delete "$SMPROGRAMS\${PRODUCT}.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  Delete "$INSTDIR\Uninstall.exe"
  SetOutPath "$TEMP"
  RMDir "$INSTDIR"
  Goto uninstallDone
  linkedDirectory:
    MessageBox MB_ICONSTOP|MB_OK "Uninstall cannot traverse a linked directory. User data has been kept." /SD IDOK
    Abort
  uninstallFailed:
    MessageBox MB_ICONSTOP|MB_OK "Close the NSH preview and retry uninstall. User data has been kept."
    Abort
  uninstallDone:
SectionEnd
