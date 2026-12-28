; Custom NSIS hooks for Juscite Windows installer (#165).
; In silent mode (/S), cleanly terminate any leftover Juscite process and
; uninstall a prior copy in $INSTDIR with /S _?=$INSTDIR before installing.
; User data directories (%APPDATA% / JUSCITE_DATA_ROOT) are never deleted.
!macro customInit
  ${If} ${Silent}
    ${If} ${FileExists} "$INSTDIR\Uninstall Juscite.exe"
      nsExec::ExecToStack 'taskkill.exe /IM Juscite.exe /T /F'
      Pop $0
      Pop $1
      Sleep 1500
      ExecWait '"$INSTDIR\Uninstall Juscite.exe" /S _?=$INSTDIR' $0
      Delete "$INSTDIR\Uninstall Juscite.exe"
      Sleep 1000
    ${EndIf}
  ${EndIf}
!macroend

!macro customCheckAppRunning
  ${If} ${Silent}
    nsExec::ExecToStack 'taskkill.exe /IM Juscite.exe /T /F'
    Pop $0
    Pop $1
    Sleep 1500
  ${EndIf}
!macroend
