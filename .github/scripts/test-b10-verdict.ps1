# Exercise the actual package verdict in child processes. No build or installed app required.
$ErrorActionPreference = 'Stop'
$root = Join-Path ([IO.Path]::GetTempPath()) ("b10-verdict-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $root | Out-Null
$receipt = Get-Content -Raw (Join-Path $PSScriptRoot '../../docs/handover/20261230/windows/52731313211/b10.json') | ConvertFrom-Json -AsHashtable
$scan = foreach ($pair in $receipt.checks) {
  $status, $id = $pair
  $detail = if ($status -ceq 'FAIL') {
    $items = @($receipt.issues[$id] | ForEach-Object { @{ name = $_[0]; issue = $_[1] } })
    $scope = if ($id -eq 'A6') { 'site-packages ' }
    "$scope" + '白名单外/缺声明：' + (ConvertTo-Json -InputObject $items -Compress)
  }
  "$status $id fixture  — $detail"
}
$tail = 'probe-b10-licenses: 19/23 checks PASS'

function Test-Verdict($Name, $Event, $Log, $ExitCode, $Warn, $Other = 'PASS', $Note = "exit=1 $tail") {
  $folder = Join-Path $root $Name
  $logs = Join-Path $folder 'ci-logs'
  New-Item -ItemType Directory -Path $logs -Force | Out-Null
  $summary = Join-Path $folder 'summary.md'
  $tsv = Join-Path $logs 'results.tsv'
  @("gate`tstatus`tseconds`tnote", "nsis silent install`t$Other`t1`tsample", "probe-b10-licenses`tFAIL`t1`t$Note") | Set-Content $tsv
  if ($Log) { ($Log + $tail) | Set-Content (Join-Path $logs 'probe-b10-licenses.log') }
  $before = (Get-FileHash $tsv).Hash
  $output = & pwsh -NoProfile -File (Join-Path $root 'verdict.ps1') $folder $Event $summary (Join-Path $PSScriptRoot 'ci-lib.ps1') 2>&1
  if ($LASTEXITCODE -ne $ExitCode -or [bool]($output -match '^::warning title=B10') -ne $Warn -or
      (Get-FileHash $tsv).Hash -ne $before) { throw "$Name unexpected verdict $output" }
  if ($Warn -and (Get-Content -Raw $summary) -notmatch 'probe-b10-licenses \| FAIL') { throw 'Lost the original failure' }
  Write-Host "PASS $Name"
}
try {
  @'
$ErrorActionPreference = 'Stop'
Set-Location $args[0]
$env:GITHUB_EVENT_NAME = $args[1]
$env:GITHUB_STEP_SUMMARY = $args[2]
. $args[3]
Write-CiSummary 'Package' -WindowsPackage
'@ | Set-Content (Join-Path $root 'verdict.ps1')
  Test-Verdict existing push $scan 0 $true
  Test-Verdict strict workflow_dispatch $scan 1 $false
  Test-Verdict product push $scan 1 $true FAIL
  Test-Verdict new-package push ($scan -replace 'cffi','another-package') 1 $false
  Test-Verdict license-change push ($scan -replace 'MPL-2.0','GPL-3.0-only') 1 $false
  Test-Verdict missing-dependency push ($scan -replace '^FAIL A4 .*','FAIL A4 missing pdfjs-dist') 1 $false
  Test-Verdict missing-log push $null 1 $false
  Test-Verdict truncated push $scan[0..21] 1 $false
  Test-Verdict timeout push $scan 1 $false PASS 'timeout after 10min'
} finally {
  Remove-Item -LiteralPath $root -Recurse -Force
}
