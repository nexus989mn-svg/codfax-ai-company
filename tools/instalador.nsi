Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
Name "CODFAX"
OutFile "${SAIDA}"
InstallDir "$LOCALAPPDATA\CODFAX"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
!define MUI_ICON "${ORIGEM}\codfax.ico"
!define MUI_UNICON "${ORIGEM}\codfax.ico"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Abrir a CODFAX agora"
!define MUI_FINISHPAGE_RUN_FUNCTION Abrir
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"
!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\CODFAX"
Function Abrir
  SetOutPath "$INSTDIR\app"
  ExecShell "open" "$SMPROGRAMS\CODFAX.lnk"
FunctionEnd
!macro Aberta un
Function ${un}Livre
  IfFileExists "$INSTDIR\runtime\node.exe" 0 fim
  tenta:
  ClearErrors
  FileOpen $0 "$INSTDIR\runtime\node.exe" a
  IfErrors 0 ok
  IfSilent 0 +2
  Abort
  MessageBox MB_RETRYCANCEL "A CODFAX está aberta. Feche a janela dela e toque em Repetir." IDRETRY tenta
  Abort
  ok:
  FileClose $0
  fim:
FunctionEnd
!macroend
!insertmacro Aberta ""
!insertmacro Aberta "un."
Section "CODFAX" principal
  SectionIn RO
  Call Livre
  ; troca so o programa; a pasta "dados" (empresa, banco e chaves) nunca e tocada
  RMDir /r "$INSTDIR\app"
  SetOutPath "$INSTDIR\runtime"
  File "${ORIGEM}\runtime\node.exe"
  SetOutPath "$INSTDIR"
  File "${ORIGEM}\codfax.ico"
  File /r "${ORIGEM}\app"
  WriteUninstaller "$INSTDIR\desinstalar.exe"
  SetOutPath "$INSTDIR\app"
  CreateShortcut "$SMPROGRAMS\CODFAX.lnk" "$INSTDIR\runtime\node.exe" '"$INSTDIR\app\scripts\local.mjs" --abrir' "$INSTDIR\codfax.ico" 0 SW_SHOWMINIMIZED
  CreateShortcut "$DESKTOP\CODFAX.lnk" "$INSTDIR\runtime\node.exe" '"$INSTDIR\app\scripts\local.mjs" --abrir' "$INSTDIR\codfax.ico" 0 SW_SHOWMINIMIZED
  CreateShortcut "$SMPROGRAMS\CODFAX - nova senha.lnk" "$INSTDIR\runtime\node.exe" '"$INSTDIR\app\scripts\nova-senha.mjs"' "$INSTDIR\codfax.ico" 0 SW_SHOWNORMAL
  WriteRegStr HKCU "${REG}" "DisplayName" "CODFAX"
  WriteRegStr HKCU "${REG}" "DisplayIcon" "$INSTDIR\codfax.ico"
  WriteRegStr HKCU "${REG}" "DisplayVersion" "${VERSAO}"
  WriteRegStr HKCU "${REG}" "UninstallString" '"$INSTDIR\desinstalar.exe"'
SectionEnd
Section /o "Ligar junto com o Windows" auto
  SetOutPath "$INSTDIR\app"
  CreateShortcut "$SMSTARTUP\CODFAX.lnk" "$INSTDIR\runtime\node.exe" '"$INSTDIR\app\scripts\local.mjs" --abrir' "$INSTDIR\codfax.ico" 0 SW_SHOWMINIMIZED
SectionEnd
Section "Uninstall"
  Call un.Livre
  Delete "$SMPROGRAMS\CODFAX.lnk"
  Delete "$SMPROGRAMS\CODFAX - nova senha.lnk"
  Delete "$DESKTOP\CODFAX.lnk"
  Delete "$SMSTARTUP\CODFAX.lnk"
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\runtime"
  Delete "$INSTDIR\codfax.ico"
  Delete "$INSTDIR\desinstalar.exe"
  DeleteRegKey HKCU "${REG}"
  ; os dados da empresa ficam em "dados", para nao perder nada sem querer
  RMDir "$INSTDIR"
SectionEnd
