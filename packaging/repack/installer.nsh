; Custom NSIS hooks for Juscite Windows installer (#165).
; In silent mode (/S), cleanly terminate any leftover Juscite process before
; overwrite-upgrade instead of blocking on a modal dialog.
!macro customCheckAppRunning
  ${If} ${Silent}
    nsExec::ExecToStack 'taskkill.exe /IM Juscite.exe /T /F'
    Pop $0
    Pop $1
    Sleep 1500
  ${EndIf}
!macroend
