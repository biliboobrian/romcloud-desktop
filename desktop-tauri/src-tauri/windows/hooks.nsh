; Désinstallation : mode console retiré (voir src/shell_mode.rs). Sans cela, la session suivante
; chercherait RomCloud comme bureau et n'afficherait qu'un écran noir. Rien pendant une mise à jour
; (l'installeur lance l'ancien désinstalleur avec /UPDATE, RomCloud reste au même endroit).
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    ReadRegStr $R9 HKCU "Software\Microsoft\Windows NT\CurrentVersion\Winlogon" "Shell"
    StrCmp $R9 '"$INSTDIR\${MAINBINARYNAME}.exe" --shell' 0 +2
      DeleteRegValue HKCU "Software\Microsoft\Windows NT\CurrentVersion\Winlogon" "Shell"
  ${EndIf}
!macroend
