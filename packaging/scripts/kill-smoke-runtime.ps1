# Kill any leftover node process running the runtime smoke test (serve-entry.js).
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | ForEach-Object {
  if ($_.CommandLine -like '*serve-entry.js*') {
    Stop-Process -Id $_.ProcessId -Force
    Write-Output ("killed " + $_.ProcessId)
  }
}
Write-Output "done"
