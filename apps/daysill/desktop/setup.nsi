Unicode True
RequestExecutionLevel user
SetCompressor /SOLID zlib
!include "MUI2.nsh"
!include "x64.nsh"
!define UninstallKey "Software\Microsoft\Windows\CurrentVersion\Uninstall\Daysill"
!define RunKey "Software\Microsoft\Windows\CurrentVersion\Run"
!define InstallPath "$LOCALAPPDATA\Programs\Daysill"
Name "Daysill"
OutFile "${OUTPUT}"
InstallDir "${InstallPath}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Daysill"
VIAddVersionKey "CompanyName" "Daysill contributors"
VIAddVersionKey "FileDescription" "Daysill Windows x64 Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Daysill contributors"
!define MUI_ICON "${BUILD}\Daysill.ico"
!define MUI_UNICON "${BUILD}\Daysill.ico"
!define MUI_WELCOMEPAGE_TEXT "$(Intro)"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Daysill.exe"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

LangString Intro ${LANG_ENGLISH} "Install Daysill ${VERSION} for this Windows account.$\r$\n$\r$\nLocation: $INSTDIR$\r$\n$\r$\nExit any running installation from the tray before upgrading. Local records are kept on upgrade and uninstall."
LangString Intro ${LANG_SIMPCHINESE} "将为当前 Windows 用户安装 Daysill · 晓暮 ${VERSION}。$\r$\n$\r$\n安装目录为 $INSTDIR$\r$\n$\r$\n升级前请先从托盘退出旧版。升级和卸载都会保留本机记录。"
LangString CloseFirst ${LANG_ENGLISH} "Exit Daysill from the tray and try again. No process will be stopped for you."
LangString CloseFirst ${LANG_SIMPCHINESE} "请从托盘退出 Daysill 后重试。安装程序不会强制结束进程。"
LangString Existing ${LANG_ENGLISH} "This folder is not a registered Daysill installation. To protect its contents, setup has stopped."
LangString Existing ${LANG_SIMPCHINESE} "目标目录不属于已登记的 Daysill 安装。为保留原有文件，操作已停止。"

!macro RequireClosed File
  ${If} ${FileExists} "$INSTDIR\${File}"
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\${File}", i 0x40000000, i 0, p 0, i 3, i 0x80, p 0)p.r0'
    ${If} $0 == -1
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(CloseFirst)" /SD IDOK
      SetErrorLevel 32
      Abort
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
  ${EndIf}
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Windows x64 required" /SD IDOK
    SetErrorLevel 1633
    Abort
  ${EndIf}
  SetRegView 64
  SetShellVarContext current
  StrCpy $INSTDIR "${InstallPath}"
  ReadRegStr $1 HKCU "${UninstallKey}" "InstallLocation"
  ${If} ${FileExists} "$INSTDIR\*.*"
  ${AndIf} $1 != $INSTDIR
    MessageBox MB_OK|MB_ICONSTOP "$(Existing)" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  !insertmacro RequireClosed "Daysill.exe"
  !insertmacro RequireClosed "runtime\node.exe"
FunctionEnd

Section "Daysill"
  !include "${BUILD}\install.nsh"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Daysill.lnk" "$INSTDIR\Daysill.exe"
  WriteRegStr HKCU "${UninstallKey}" "DisplayName" "Daysill"
  WriteRegStr HKCU "${UninstallKey}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UninstallKey}" "DisplayIcon" "$INSTDIR\Daysill.exe"
  WriteRegStr HKCU "${UninstallKey}" "Publisher" "Daysill contributors"
  WriteRegStr HKCU "${UninstallKey}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UninstallKey}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UninstallKey}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UninstallKey}" "NoModify" 1
  WriteRegDWORD HKCU "${UninstallKey}" "NoRepair" 1
  WriteRegDWORD HKCU "${UninstallKey}" "EstimatedSize" ${SIZEKB}
SectionEnd

Function un.onInit
  SetRegView 64
  SetShellVarContext current
  ReadRegStr $1 HKCU "${UninstallKey}" "InstallLocation"
  ${If} $INSTDIR != "${InstallPath}"
  ${OrIf} $1 != $INSTDIR
    MessageBox MB_OK|MB_ICONSTOP "$(Existing)" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  !insertmacro RequireClosed "Daysill.exe"
  !insertmacro RequireClosed "runtime\node.exe"
FunctionEnd

Section "Uninstall"
  StrCpy $0 0
  startup:
    EnumRegValue $1 HKCU "${RunKey}" $0
    StrCmp $1 "" done
    StrCpy $2 $1 8
    StrCmp $2 "Daysill-" 0 next
    ReadRegStr $3 HKCU "${RunKey}" "$1"
    StrCmp $3 '"$INSTDIR\Daysill.exe" --silent' 0 next
    ClearErrors
    DeleteRegValue HKCU "${RunKey}" "$1"
    IfErrors next startup
  next:
    IntOp $0 $0 + 1
    Goto startup
  done:
  !include "${BUILD}\uninstall.nsh"
  Delete "$SMPROGRAMS\Daysill.lnk"
  DeleteRegKey HKCU "${UninstallKey}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
