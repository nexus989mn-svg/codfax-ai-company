; Acrescenta a troca de senha a uma CODFAX já instalada, sem fechar nem reinstalar.
Unicode true
Name "CODFAX - nova senha"
OutFile "${SAIDA}"
Icon "${ORIGEM}\codfax.ico"
RequestExecutionLevel user
SilentInstall silent
Section
  StrCpy $INSTDIR "$LOCALAPPDATA\CODFAX"
  IfFileExists "$INSTDIR\app\scripts\env.mjs" tem
  MessageBox MB_OK "A CODFAX não está instalada neste computador."
  Abort
  tem:
  SetOutPath "$INSTDIR\app\scripts"
  File "..\scripts\nova-senha.mjs"
  SetOutPath "$INSTDIR\app"
  CreateShortcut "$SMPROGRAMS\CODFAX - nova senha.lnk" "$INSTDIR\runtime\node.exe" '"$INSTDIR\app\scripts\nova-senha.mjs"' "$INSTDIR\codfax.ico" 0 SW_SHOWNORMAL
  IfFileExists "$EXEDIR\so-instalar" fim
  Exec '"$INSTDIR\runtime\node.exe" "$INSTDIR\app\scripts\nova-senha.mjs"'
  fim:
SectionEnd
