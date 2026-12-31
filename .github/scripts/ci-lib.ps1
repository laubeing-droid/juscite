# Shared helpers for .github/workflows/win-gates.yml (dot-source from each step).
# Every gate records PASS / FAIL / ENV_LIMIT / NOT_RUN to ci-logs/results.tsv; nothing is
# silently skipped. ENV_LIMIT = failed for a named, documented environment reason (regex
# must match the captured output); anything else that is non-zero is FAIL.

$script:CiRoot = (Get-Location).Path
$script:CiLogs = Join-Path $script:CiRoot 'ci-logs'
$script:CiResults = Join-Path $script:CiLogs 'results.tsv'

function Initialize-Ci {
  New-Item -ItemType Directory -Force -Path $script:CiLogs | Out-Null
  if (-not (Test-Path -LiteralPath $script:CiResults)) {
    "gate`tstatus`tseconds`tnote" | Set-Content -Encoding UTF8 -LiteralPath $script:CiResults
  }
}

function Add-CiResult([string]$Name, [string]$Status, [double]$Seconds, [string]$Note) {
  Initialize-Ci
  $clean = ($Note -replace "[`t`r`n|]", ' ').Trim()
  if ($clean.Length -gt 160) { $clean = $clean.Substring(0, 160) }
  ("{0}`t{1}`t{2}`t{3}" -f $Name, $Status, [math]::Round($Seconds, 1), $clean) |
    Add-Content -Encoding UTF8 -LiteralPath $script:CiResults
  Write-Host ("[{0}] {1} ({2}s) {3}" -f $Status, $Name, [math]::Round($Seconds, 1), $clean)
}

function Skip-Gate([string]$Name, [string]$Reason) {
  Add-CiResult $Name 'NOT_RUN' 0 $Reason
}

# Run one command as a gate. Never throws; always records a result.
function Invoke-Gate {
  param(
    [Parameter(Mandatory)][string]$Name,
    [Parameter(Mandatory)][string]$Exe,
    [string[]]$ArgList = @(),
    [int]$TimeoutMin = 20,
    [string]$EnvLimit = '',
    [hashtable]$EnvVars = @{}
  )
  Initialize-Ci
  $safe = ($Name -replace '[^A-Za-z0-9._-]', '_')
  $outF = Join-Path $script:CiLogs "$safe.out.tmp"
  $errF = Join-Path $script:CiLogs "$safe.err.tmp"
  $logF = Join-Path $script:CiLogs "$safe.log"
  $saved = @{}
  foreach ($k in $EnvVars.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, [string]$EnvVars[$k]) }
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $exit = -1
  $timedOut = $false
  try {
    $p = Start-Process -FilePath $Exe -ArgumentList $ArgList -PassThru -NoNewWindow `
      -RedirectStandardOutput $outF -RedirectStandardError $errF -WorkingDirectory $script:CiRoot
    if (-not $p.WaitForExit($TimeoutMin * 60000)) {
      $timedOut = $true
      & taskkill.exe /PID $p.Id /T /F 2>&1 | Out-Null
      $global:LASTEXITCODE = 0
    } else { $p.WaitForExit(); $exit = $p.ExitCode }
  } catch {
    "launch error: $($_.Exception.Message)" | Set-Content -Encoding UTF8 -LiteralPath $errF
  } finally {
    foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) }
  }
  $sw.Stop()
  $text = ''
  foreach ($f in @($outF, $errF)) {
    if (Test-Path -LiteralPath $f) { $text += (Get-Content -Raw -Encoding UTF8 -LiteralPath $f) + "`n"; Remove-Item -LiteralPath $f -Force }
  }
  ("### {0}: {1} {2}`n{3}" -f $Name, $Exe, ($ArgList -join ' '), $text) | Set-Content -Encoding UTF8 -LiteralPath $logF
  $lines = @($text -split "`r?`n" | Where-Object { $_.Trim() })
  if ($Name -eq 'installed business UI and exported files' -or $Name -eq 'app-dir business UI') {
    $lines | Where-Object { $_ -match '^S165_SPLITTERS=\[[0-9,\[\]]{1,160}$' } | ForEach-Object { Write-Host "::notice::$_" }
  }
  $tail = if ($lines.Count -gt 0) { $lines[-1] } else { '' }
  if ($exit -ne 0 -and $Name -match '^app-dir |^installed |^gate.ps1|^verify.ps1|^ZIP |^Windows baseline |^current and historical |^license scanner |^full candidate') {
    if ($Name -match '^app-dir |^installed ') {
      $trace = ($lines | Where-Object { $_ -match 'waiting for (locator|getBy)|intercepts pointer|probe-(candidate-business-ui|installed-lawyer|installed-legacy-profile)\.mjs:\d+' -and $_ -notmatch 'token|password|cookie|secret|https?://' } | Select-Object -First 4) -join ' '
      if ($trace) { Write-Host ("::notice::{0} {1}" -f $Name, ($trace.Substring(0,[Math]::Min(700,$trace.Length)) -replace '%','%25')) }
    }
    if ($Name -eq 'gate.ps1 -Steps all') {
      $lines | Where-Object { $_ -match '^\[cve-deps\] .+：[@a-zA-Z0-9._/ ,+-]+$' } | ForEach-Object { Write-Host "::notice::$_" }
    }
    $summary = ($lines | Where-Object { $_ -match 'FAIL|Error:|AssertionError|Exception' } | Select-Object -Last 2) -join ' '
    $summary = ($summary -replace '%','%25' -replace '[\r\n]',' ')
    Write-Host ("::error::{0} {1}" -f $Name, $summary.Substring(0, [Math]::Min(480,$summary.Length)))
  }
  if ($timedOut) { Add-CiResult $Name 'FAIL' $sw.Elapsed.TotalSeconds "timeout after ${TimeoutMin}min"; return $false }
  if ($exit -eq 0) { Add-CiResult $Name 'PASS' $sw.Elapsed.TotalSeconds $tail; return $true }
  if ($EnvLimit -and ($text -match $EnvLimit)) {
    Add-CiResult $Name 'ENV_LIMIT' $sw.Elapsed.TotalSeconds "exit=$exit; matches documented env limit /$EnvLimit/"
    return $false
  }
  Write-Host "::group::tail of $Name"; $lines | Select-Object -Last 40 | ForEach-Object { Write-Host $_ }; Write-Host '::endgroup::'
  Add-CiResult $Name 'FAIL' $sw.Elapsed.TotalSeconds "exit=$exit $tail"
  return $false
}

function Invoke-NodeGate([string]$Name, [string[]]$ArgList, [int]$TimeoutMin = 20, [string]$EnvLimit = '', [hashtable]$EnvVars = @{}) {
  Invoke-Gate -Name $Name -Exe 'node' -ArgList $ArgList -TimeoutMin $TimeoutMin -EnvLimit $EnvLimit -EnvVars $EnvVars | Out-Null
}

function Invoke-NodeTestFiles([string]$Name, [string[]]$Patterns, [int]$TimeoutMin = 20) {
  $files = @($Patterns | ForEach-Object { Get-ChildItem -Path $_ -File -ErrorAction SilentlyContinue } | Sort-Object FullName -Unique | ForEach-Object { $_.FullName })
  if ($files.Count -eq 0) {
    Add-CiResult $Name 'FAIL' 0 ('no test files matched: ' + ($Patterns -join ', '))
    return
  }
  Invoke-NodeGate $Name (@('--test') + $files) $TimeoutMin
}

# Compare the original probe output with the Windows findings from run 52731313211.
# Only a complete scan with no new findings can be advisory on a development push.
function Get-B10PushWarning($Row, [string[]]$Log) {
  if ($env:GITHUB_EVENT_NAME -cne 'push' -or $Row.status -cne 'FAIL') { return }
  $previous = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot '../../docs/handover/20261230/windows/52731313211/b10.json') | ConvertFrom-Json -AsHashtable
  $checks = @($Log | Where-Object { $_ -cmatch '^(PASS|FAIL) ' })
  if ($checks.Count -ne $previous.checks.Count) { return }
  $issues = @()
  $failed = 0
  for ($i = 0; $i -lt $checks.Count; $i++) {
    $id = $previous.checks[$i][1]
    if ($checks[$i].StartsWith("PASS $id ")) { continue }
    if ($id -cnotin @('A2','A4','A5','A6') -or $checks[$i] -cnotmatch "^FAIL $id .*?(\[\{.*\}\])$") { return }
    $items = ConvertFrom-Json -InputObject $Matches[1] -NoEnumerate -ErrorAction Stop
    if ($id -ceq 'A6' -and $checks[$i] -cnotmatch ' — site-packages ') { return }
    $failed++
    $seen = @()
    foreach ($item in $items) {
      $found = @($previous.issues[$id] | Where-Object { $_[0] -ceq $item.name -and $_[1] -ceq $item.issue })
      if ($found.Count -ne 1 -or $item.name -cin $seen) { return }
      $seen += $item.name
      $issues += "$id $($item.name) $($item.issue)"
    }
  }
  $score = "$($checks.Count - $failed)/$($checks.Count)"
  $tail = "probe-b10-licenses: $score checks PASS"
  if (!$failed -or $Row.note -cne "exit=1 $tail" -or $Log -cnotcontains $tail) { return }
  return "B10 FAIL ($score passed). Existing license findings are advisory on push only. Distribution remains blocked. " + ($issues -join ' / ')
}

function Write-CiSummary([string]$Title, [switch]$WindowsPackage) {
  Initialize-Ci
  $rows = @(Import-Csv -Delimiter "`t" -LiteralPath $script:CiResults)
  $md = @("## $Title", '', '| gate | status | s | note |', '|---|---|---:|---|')
  foreach ($r in $rows) { $md += ('| {0} | {1} | {2} | {3} |' -f $r.gate, $r.status, $r.seconds, $r.note) }
  $counts = $rows | Group-Object status | ForEach-Object { '{0}={1}' -f $_.Name, $_.Count }
  $md += ''; $md += ('**Totals:** ' + ($counts -join ', '))
  $failed = @($rows | Where-Object { $_.status -eq 'FAIL' })
  if ($WindowsPackage) {
    $audit = @($rows | Where-Object gate -eq 'probe-b10-licenses')
    if ($audit.Count -ne 1 -or $audit[0].status -notin @('PASS','FAIL')) { throw 'Missing or incomplete B10 audit' }
    $warning = Get-B10PushWarning $audit[0] (Get-Content -Encoding UTF8 -LiteralPath (Join-Path $script:CiLogs 'probe-b10-licenses.log') -ErrorAction Stop)
    if ($warning) {
      Write-Host "::warning title=B10 license audit::$warning"
      $md += @('', "> [!WARNING]", "> $warning")
      $failed = @($failed | Where-Object gate -ne 'probe-b10-licenses')
    }
  }
  Write-Host ("::notice::{0} {1}" -f $Title, ($counts -join ', '))
  $focus = @($rows | Where-Object { $_.gate -match '^installed |^cold-start |^nsis |^gates-five|^probe-213|^privacy P10|^probe-b10|^verify.ps1 |^current and historical |^Windows baseline |^license scanner |^ZIP ' })
  if ($focus.Count -gt 0) {
    $items = $focus | ForEach-Object { "{0} {1} {2}s" -f $_.gate, $_.status, $_.seconds }
    Write-Host ("::notice::" + ($items -join ', '))
  }
  if ($env:GITHUB_STEP_SUMMARY) { $md | Out-File -FilePath $env:GITHUB_STEP_SUMMARY -Encoding utf8 -Append }
  $md | ForEach-Object { Write-Host $_ }
  if ($failed.Count -gt 0) { Write-Host ("::error::{0} gate(s) FAILED: {1}" -f $failed.Count, (($failed | ForEach-Object { $_.gate }) -join ', ')); exit 1 }
  $global:LASTEXITCODE = 0
}

# Packaged-app cold start: launch with an isolated data root, wait for owner.json, then kill.
# Returns a hashtable; caller decides pass/fail. Detects %APPDATA%\Juscite writes (#191).
function Test-ColdStart([string]$Exe, [string]$DataRoot, [int]$WaitSec = 40) {
  $appdata = Join-Path $env:APPDATA 'Juscite'
  if (Test-Path -LiteralPath $DataRoot) { Remove-Item -Recurse -Force -LiteralPath $DataRoot }
  New-Item -ItemType Directory -Force -Path $DataRoot | Out-Null
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $Exe
  $psi.Arguments = '--disable-gpu'
  $psi.WorkingDirectory = Split-Path -Parent $Exe
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables['JUSCITE_DATA_ROOT'] = $DataRoot
  $psi.EnvironmentVariables['JUSCITE_SKIP_LOCAL_ENV'] = '1'
  $proc = [System.Diagnostics.Process]::Start($psi)
  $outTask = $proc.StandardOutput.ReadToEndAsync()
  $errTask = $proc.StandardError.ReadToEndAsync()
  $owner = Join-Path $DataRoot 'owner.json'
  $deadline = (Get-Date).AddSeconds($WaitSec)
  $exitedEarly = $false
  while ((Get-Date) -lt $deadline) {
    if ($proc.HasExited) { $exitedEarly = $true; break }
    if (Test-Path -LiteralPath $owner) { Start-Sleep -Seconds 4; break }
    Start-Sleep -Milliseconds 500
  }
  $alive = -not $proc.HasExited
  if ($alive) { & taskkill.exe /PID $proc.Id /T /F 2>&1 | Out-Null; $global:LASTEXITCODE = 0; $proc.WaitForExit(10000) | Out-Null }
  $stderr = if ($errTask.Wait(3000)) { $errTask.Result } else { '' }
  $stdout = if ($outTask.Wait(3000)) { $outTask.Result } else { '' }
  $leaked = @()
  if (Test-Path -LiteralPath $appdata) { $leaked = @(Get-ChildItem -LiteralPath $appdata -Recurse -Force | ForEach-Object { $_.FullName }) }
  return @{
    Alive = $alive; ExitedEarly = $exitedEarly; Owner = (Test-Path -LiteralPath $owner)
    AppdataLeak = $leaked; Stderr = $stderr; Stdout = $stdout
    Ok = ($alive -and (Test-Path -LiteralPath $owner) -and ($leaked.Count -eq 0) -and ($stderr -notmatch 'Cannot find module'))
  }
}

# Run an NSIS installer/uninstaller with a hard timeout and diagnostic capture on hang.
function Invoke-InstallerStep([string]$Label, [string]$Exe, [string]$Arguments, [int]$TimeoutSec = 600) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $p = Start-Process -FilePath $Exe -ArgumentList $Arguments -PassThru
  $finished = $p.WaitForExit($TimeoutSec * 1000)
  $sw.Stop()
  if (-not $finished) {
    $procs = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'Juscite|Uninstall|Un_' } | ForEach-Object { "$($_.Name)($($_.Id))" })
    Write-Host ("TIMEOUT {0} after {1}s; active={2}" -f $Label, [math]::Round($sw.Elapsed.TotalSeconds, 1), ($procs -join ','))
    & taskkill.exe /PID $p.Id /T /F 2>&1 | Out-Null
    $global:LASTEXITCODE = 0
    return @{ TimedOut = $true; ExitCode = -1; Seconds = $sw.Elapsed.TotalSeconds; Active = ($procs -join ',') }
  }
  $p.WaitForExit()
  return @{ TimedOut = $false; ExitCode = $p.ExitCode; Seconds = $sw.Elapsed.TotalSeconds; Active = '' }
}
