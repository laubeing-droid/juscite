# com-office-fidelity.ps1 - Word engine preflight and single-instance COM batch orchestrator (#224).
#
# Anti-regression guard & Criterion 2 for #224:
#   1. Preflight detection for standalone WINWORD.EXE vs compatibility-layer proxy
#      sharing the Word.Application ProgID CLSID vs absent, emitting an explicit
#      verdict (standalone_word | compat_proxy | absent) and confidence level so
#      a compatibility proxy is never silently mistaken for standalone Word.
#   2. Single-instance COM orchestration (one COM server instance per engine,
#      opening/processing documents sequentially with strict try/finally Close(),
#      Quit(), and Marshal.ReleaseComObject), preventing per-file New-Object
#      RPC crashes (0x800706BA / 0x800706BE).
#
# Note: Re-testing real standalone WINWORD.EXE rendering/property fidelity
# (Criterion 1) requires a Windows host with standalone Microsoft Word installed.
#
# Usage:
#   Dot-source from a probe or script:
#     . tools/com-office-fidelity.ps1
#   CLI preflight:
#     pwsh -NoProfile -File tools/com-office-fidelity.ps1 -PreflightOnly
#   CLI single-instance batch verification (Windows with Office/WPS):
#     powershell -STA -NoProfile -File tools/com-office-fidelity.ps1 -Files a.docx,b.docx -ResultPath out.json
#   Cross-platform self-test (Linux or Windows):
#     pwsh -NoProfile -File tools/com-office-fidelity.ps1 -SelfTest

param(
  [switch]$PreflightOnly,
  [switch]$SelfTest,
  [string[]]$Files = @(),
  [ValidateSet('word', 'wps', 'both')]
  [string]$Engine = 'both',
  [string]$ResultPath = ''
)

function Test-IsWindowsPlatform {
  if ($env:OS -eq 'Windows_NT') { return $true }
  if ($PSVersionTable.PSEdition -eq 'Desktop') { return $true }
  if ($PSVersionTable.PSVersion.Major -ge 6) {
    $isWinVar = Get-Variable -Name IsWindows -ErrorAction SilentlyContinue
    if ($null -ne $isWinVar -and [bool]$isWinVar.Value) { return $true }
  }
  return $false
}

function Get-PathLeafCrossPlatform {
  param([string]$PathText)
  if ([string]::IsNullOrWhiteSpace($PathText)) { return '' }
  $parts = $PathText.Trim() -split '[\\/]+'
  for ($i = $parts.Length - 1; $i -ge 0; $i--) {
    if ($parts[$i] -ne '') { return $parts[$i] }
  }
  return ''
}

function Resolve-LocalServerExePath {
  param([string]$RawCommand)
  if ([string]::IsNullOrWhiteSpace($RawCommand)) { return '' }
  $cmd = $RawCommand.Trim()
  $exe = ''
  if ($cmd.StartsWith('"')) {
    $endQuote = $cmd.IndexOf('"', 1)
    if ($endQuote -gt 1) {
      $exe = $cmd.Substring(1, $endQuote - 1).Trim()
    }
  }
  if ($exe -eq '') {
    if ($cmd -match '^(?<exe>.+?\.exe)(?:\s|$)') {
      $exe = $Matches['exe'].Trim().Trim('"')
    } else {
      $exe = ($cmd -split '\s+', 2)[0].Trim('"')
    }
  }
  if ($exe -ne '') {
    try { $exe = [Environment]::ExpandEnvironmentVariables($exe) } catch {}
  }
  return $exe
}

function Get-RegistryDefaultValue {
  param([string[]]$CandidatePaths)
  foreach ($regPath in $CandidatePaths) {
    try {
      if (Test-Path -LiteralPath $regPath) {
        $props = Get-ItemProperty -LiteralPath $regPath -ErrorAction SilentlyContinue
        if ($null -ne $props) {
          $val = $props.'(default)'
          if (-not [string]::IsNullOrWhiteSpace([string]$val)) {
            return ([string]$val).Trim()
          }
        }
      }
    } catch {}
  }
  return ''
}

function Get-ComProgIdRegistration {
  param([Parameter(Mandatory)][string]$ProgId)
  $info = [ordered]@{
    progId        = $ProgId
    clsid         = ''
    localServer32 = ''
    localServerExe = ''
    localServerExists = $false
    treatAs       = ''
  }
  if (-not (Test-IsWindowsPlatform)) { return $info }

  $clsid = Get-RegistryDefaultValue @(
    "Registry::HKEY_CLASSES_ROOT\$ProgId\CLSID",
    "Registry::HKEY_CURRENT_USER\SOFTWARE\Classes\$ProgId\CLSID",
    "Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Classes\$ProgId\CLSID"
  )
  $info.clsid = $clsid
  if ($clsid -eq '') { return $info }

  $treatAs = Get-RegistryDefaultValue @(
    "Registry::HKEY_CLASSES_ROOT\CLSID\$clsid\TreatAs",
    "Registry::HKEY_CURRENT_USER\SOFTWARE\Classes\CLSID\$clsid\TreatAs",
    "Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Classes\CLSID\$clsid\TreatAs"
  )
  $info.treatAs = $treatAs
  $lookupClsid = if ($treatAs -ne '') { $treatAs } else { $clsid }

  $ls32 = Get-RegistryDefaultValue @(
    "Registry::HKEY_CLASSES_ROOT\CLSID\$lookupClsid\LocalServer32",
    "Registry::HKEY_CURRENT_USER\SOFTWARE\Classes\CLSID\$lookupClsid\LocalServer32",
    "Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Classes\CLSID\$lookupClsid\LocalServer32",
    "Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Classes\WOW6432Node\CLSID\$lookupClsid\LocalServer32",
    "Registry::HKEY_CLASSES_ROOT\WOW6432Node\CLSID\$lookupClsid\LocalServer32"
  )
  $info.localServer32 = $ls32
  $exe = Resolve-LocalServerExePath $ls32
  $info.localServerExe = $exe
  if ($exe -ne '') {
    try { $info.localServerExists = [bool](Test-Path -LiteralPath $exe -PathType Leaf) } catch { $info.localServerExists = $false }
  }
  return $info
}

function Find-StandaloneWinwordPaths {
  $found = New-Object System.Collections.Generic.List[string]
  $seen = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)
  if (-not (Test-IsWindowsPlatform)) { return @() }

  $addIfValid = {
    param([string]$Candidate)
    if ([string]::IsNullOrWhiteSpace($Candidate)) { return }
    $clean = $Candidate.Trim().Trim('"')
    try {
      if ((Get-PathLeafCrossPlatform $clean) -ieq 'WINWORD.EXE' -and (Test-Path -LiteralPath $clean -PathType Leaf)) {
        if ($seen.Add($clean)) { $found.Add($clean) }
      }
    } catch {}
  }

  $appPathVal = Get-RegistryDefaultValue @(
    'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Winword.exe',
    'Registry::HKEY_CURRENT_USER\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Winword.exe',
    'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\Winword.exe'
  )
  if ($appPathVal -ne '') { & $addIfValid (Resolve-LocalServerExePath $appPathVal) }

  $roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
  foreach ($base in $roots) {
    $officeDir = Join-Path $base 'Microsoft Office'
    if (-not (Test-Path -LiteralPath $officeDir -PathType Container)) { continue }
    try {
      $hits = Get-ChildItem -LiteralPath $officeDir -Filter 'WINWORD.EXE' -File -Recurse -Depth 3 -ErrorAction SilentlyContinue
      foreach ($h in $hits) { & $addIfValid $h.FullName }
    } catch {}
  }

  return @($found.ToArray())
}

function Resolve-WordEngineVerdict {
  param(
    [string]$WordClsid = '',
    [string]$WordLocalServer32 = '',
    [string]$WordLocalServerExe = '',
    [bool]$WordLocalServerExists = $false,
    [string]$KwpsClsid = '',
    [string]$KwpsLocalServerExe = '',
    [string[]]$WinwordPaths = @()
  )

  $wClsid = if ($null -ne $WordClsid) { $WordClsid.Trim() } else { '' }
  $wLs32  = if ($null -ne $WordLocalServer32) { $WordLocalServer32.Trim() } else { '' }
  $wExe   = if ($null -ne $WordLocalServerExe) { $WordLocalServerExe.Trim() } else { '' }
  if ($wExe -eq '' -and $wLs32 -ne '') { $wExe = Resolve-LocalServerExePath $wLs32 }
  $kClsid = if ($null -ne $KwpsClsid) { $KwpsClsid.Trim() } else { '' }
  $kExe   = if ($null -ne $KwpsLocalServerExe) { $KwpsLocalServerExe.Trim() } else { '' }
  $paths  = @($WinwordPaths | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })

  $hasWordClsid     = ($wClsid -ne '')
  $hasKwpsClsid     = ($kClsid -ne '')
  $hasWinwordOnDisk = ($paths.Count -gt 0)
  $lsLeaf           = Get-PathLeafCrossPlatform $wExe
  $lsIsWinword      = ($wExe -ne '') -and ($lsLeaf -ieq 'WINWORD.EXE')
  $sameAsKwps       = ($wExe -ne '') -and ($kExe -ne '') -and ($wExe -ieq $kExe)

  $verdict = 'absent'
  $confidence = 'none'
  $canVerifyStandalone = $false
  $degraded = $true
  $reason = ''

  if (-not $hasWordClsid) {
    $verdict = 'absent'
    $confidence = 'none'
    $canVerifyStandalone = $false
    $degraded = $true
    if ($hasWinwordOnDisk) {
      $reason = 'WINWORD.EXE found on disk, but Word.Application COM ProgID is not registered'
    } else {
      $reason = 'Word.Application ProgID is not registered and no standalone WINWORD.EXE was found'
    }
  } elseif ($wExe -ne '' -and ((-not $lsIsWinword) -or $sameAsKwps)) {
    $verdict = 'compat_proxy'
    $confidence = 'degraded_compat_proxy'
    $canVerifyStandalone = $false
    $degraded = $true
    $reason = "Word.Application LocalServer32 points to non-WINWORD binary ($wExe); degraded to compatibility proxy"
  } elseif ($lsIsWinword -and $WordLocalServerExists) {
    $verdict = 'standalone_word'
    $confidence = 'high'
    $canVerifyStandalone = $true
    $degraded = $false
    $reason = "Word.Application LocalServer32 resolves to standalone WINWORD.EXE ($wExe)"
  } elseif (-not $hasWinwordOnDisk) {
    $verdict = 'compat_proxy'
    $confidence = 'degraded_compat_proxy'
    $canVerifyStandalone = $false
    $degraded = $true
    $reason = "Word.Application CLSID ($wClsid) is registered without standalone WINWORD.EXE (LocalServer32 missing or unresolved); degraded to compatibility proxy"
  } elseif ($hasKwpsClsid) {
    $verdict = 'compat_proxy'
    $confidence = 'degraded_compat_proxy'
    $canVerifyStandalone = $false
    $degraded = $true
    $reason = "Word.Application CLSID ($wClsid) lacks verified WINWORD.EXE LocalServer32 while KWPS.Application ($kClsid) is registered; degraded to compatibility proxy"
  } else {
    $verdict = 'standalone_word'
    $confidence = 'medium'
    $canVerifyStandalone = $true
    $degraded = $false
    $reason = "Standalone WINWORD.EXE exists on disk with Word.Application CLSID ($wClsid) and no KWPS proxy; LocalServer32 not directly exposed"
  }

  return [ordered]@{
    verdict                 = $verdict
    confidence              = $confidence
    canVerifyStandaloneWord = $canVerifyStandalone
    degraded                = $degraded
    wordClsid               = $wClsid
    wordLocalServer32       = $wLs32
    wordLocalServerExe      = $wExe
    wordLocalServerExists   = [bool]$WordLocalServerExists
    kwpsClsid               = $kClsid
    kwpsLocalServerExe      = $kExe
    winwordPaths            = $paths
    reason                  = $reason
  }
}

function Get-WordEnginePreflight {
  $wordReg = Get-ComProgIdRegistration -ProgId 'Word.Application'
  $kwpsReg = Get-ComProgIdRegistration -ProgId 'KWPS.Application'
  $winwordPaths = Find-StandaloneWinwordPaths

  return Resolve-WordEngineVerdict `
    -WordClsid $wordReg.clsid `
    -WordLocalServer32 $wordReg.localServer32 `
    -WordLocalServerExe $wordReg.localServerExe `
    -WordLocalServerExists ([bool]$wordReg.localServerExists) `
    -KwpsClsid $kwpsReg.clsid `
    -KwpsLocalServerExe $kwpsReg.localServerExe `
    -WinwordPaths $winwordPaths
}

function Release-ComObjectSafe {
  param($ComObject)
  if ($null -eq $ComObject) { return }
  try {
    if ([System.Runtime.InteropServices.Marshal]::IsComObject($ComObject)) {
      [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($ComObject)
    }
  } catch {}
}

function Invoke-SingleInstanceComBatch {
  param(
    [Parameter(Mandatory)][string]$EngineName,
    [Parameter(Mandatory)][string]$ProgId,
    [Parameter(Mandatory)][string[]]$FilePaths,
    [scriptblock]$CreateComObject = $null,
    [scriptblock]$InspectDocument = $null
  )

  $batch = [ordered]@{
    engine        = $EngineName
    progId        = $ProgId
    orchestration = 'single_instance'
    instanceCount = 0
    filesTotal    = @($FilePaths).Count
    filesOk       = 0
    filesFailed   = 0
    results       = @()
    error         = $null
  }

  $app = $null
  $items = New-Object System.Collections.Generic.List[object]

  try {
    if ($null -ne $CreateComObject) {
      $app = & $CreateComObject $ProgId
    } else {
      $app = New-Object -ComObject $ProgId
    }
    $batch.instanceCount = 1
    try { $app.Visible = $false } catch {}
    try { $app.DisplayAlerts = 0 } catch {}

    foreach ($filePath in $FilePaths) {
      $entry = [ordered]@{
        file   = $filePath
        opened = $false
      }
      $doc = $null
      try {
        # Open(FileName, ConfirmConversions=false, ReadOnly=true)
        $doc = $app.Documents.Open($filePath, $false, $true)
        $entry.opened = $true
        if ($null -ne $InspectDocument) {
          $extra = & $InspectDocument $doc $app $filePath
          if ($extra -is [System.Collections.IDictionary]) {
            foreach ($k in $extra.Keys) { $entry[$k] = $extra[$k] }
          }
        } else {
          $entry.paragraphs = $doc.Paragraphs.Count
          $entry.tables = $doc.Tables.Count
          $entry.textLength = ([string]$doc.Content.Text).Length
        }
        $batch.filesOk += 1
      } catch {
        $entry.error = $_.Exception.Message
        $batch.filesFailed += 1
      } finally {
        if ($null -ne $doc) {
          try { $doc.Close(0) } catch {}
          Release-ComObjectSafe $doc
          $doc = $null
        }
      }
      $items.Add($entry)
    }
  } catch {
    $batch.error = $_.Exception.Message
    foreach ($filePath in $FilePaths) {
      $items.Add([ordered]@{
        file   = $filePath
        opened = $false
        error  = $batch.error
      })
      $batch.filesFailed += 1
    }
  } finally {
    if ($null -ne $app) {
      try { $app.Quit(0) } catch { try { $app.Quit() } catch {} }
      Release-ComObjectSafe $app
      $app = $null
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
  }

  $batch.results = @($items.ToArray())
  return $batch
}

function Invoke-ComOfficeFidelitySelfTest {
  $pass = 0
  $fail = 0
  $assertEq = {
    param([string]$Id, $Actual, $Expected)
    if ($Actual -eq $Expected) {
      $script:stPass += 1
      Write-Host ("PASS [{0}] {1} == {2}" -f $Id, $Actual, $Expected)
    } else {
      $script:stFail += 1
      Write-Host ("FAIL [{0}] got={1} expected={2}" -f $Id, $Actual, $Expected)
    }
  }
  $script:stPass = 0
  $script:stFail = 0

  # 1. Standalone Word (high confidence)
  $v1 = Resolve-WordEngineVerdict `
    -WordClsid '{000209FF-0000-0000-C000-000000000046}' `
    -WordLocalServer32 '"C:\Program Files\Microsoft Office\Root\Office16\WINWORD.EXE" /Automation' `
    -WordLocalServerExists $true `
    -WinwordPaths @('C:\Program Files\Microsoft Office\Root\Office16\WINWORD.EXE')
  & $assertEq 'T1-standalone-verdict' $v1.verdict 'standalone_word'
  & $assertEq 'T1-standalone-confidence' $v1.confidence 'high'
  & $assertEq 'T1-standalone-canVerify' $v1.canVerifyStandaloneWord $true
  & $assertEq 'T1-standalone-degraded' $v1.degraded $false

  # 2. Exact #224 compat proxy: Word CLSID registered, no LocalServer32, KWPS sibling CLSID, 0 WINWORD.EXE
  $v2 = Resolve-WordEngineVerdict `
    -WordClsid '{000209FF-0000-0000-C000-000000000046}' `
    -WordLocalServer32 '' `
    -WordLocalServerExists $false `
    -KwpsClsid '{000209FF-0000-4b30-A977-D214852036FF}' `
    -WinwordPaths @()
  & $assertEq 'T2-issue224-proxy-verdict' $v2.verdict 'compat_proxy'
  & $assertEq 'T2-issue224-proxy-confidence' $v2.confidence 'degraded_compat_proxy'
  & $assertEq 'T2-issue224-proxy-canVerify' $v2.canVerifyStandaloneWord $false
  & $assertEq 'T2-issue224-proxy-degraded' $v2.degraded $true

  # 3. Hijacked LocalServer32 pointing to non-WINWORD proxy binary even with WINWORD.EXE on disk
  $v3 = Resolve-WordEngineVerdict `
    -WordClsid '{000209FF-0000-0000-C000-000000000046}' `
    -WordLocalServer32 '"C:\Program Files\Kingsoft\WPS Office\office6\wps.exe" /Automation' `
    -WordLocalServerExists $true `
    -WinwordPaths @('C:\Program Files\Microsoft Office\Office16\WINWORD.EXE')
  & $assertEq 'T3-hijacked-ls32-verdict' $v3.verdict 'compat_proxy'
  & $assertEq 'T3-hijacked-ls32-canVerify' $v3.canVerifyStandaloneWord $false

  # 4. Absent (windows-latest CI runner)
  $v4 = Resolve-WordEngineVerdict
  & $assertEq 'T4-absent-verdict' $v4.verdict 'absent'
  & $assertEq 'T4-absent-confidence' $v4.confidence 'none'
  & $assertEq 'T4-absent-canVerify' $v4.canVerifyStandaloneWord $false

  # 5. Ambiguous: Word CLSID without LocalServer32, WINWORD on disk, KWPS also registered -> compat_proxy
  $v5 = Resolve-WordEngineVerdict `
    -WordClsid '{000209FF-0000-0000-C000-000000000046}' `
    -KwpsClsid '{000209FF-0000-4b30-A977-D214852036FF}' `
    -WinwordPaths @('C:\Program Files\Microsoft Office\Office16\WINWORD.EXE')
  & $assertEq 'T5-ambiguous-kwps-verdict' $v5.verdict 'compat_proxy'

  # 6. Medium standalone: Word CLSID without LocalServer32, WINWORD on disk, NO KWPS
  $v6 = Resolve-WordEngineVerdict `
    -WordClsid '{000209FF-0000-0000-C000-000000000046}' `
    -WinwordPaths @('C:\Program Files\Microsoft Office\Office16\WINWORD.EXE')
  & $assertEq 'T6-virtualized-standalone-verdict' $v6.verdict 'standalone_word'
  & $assertEq 'T6-virtualized-standalone-confidence' $v6.confidence 'medium'

  # 7. Single-instance COM batch orchestration: 7 sequential files, 1 factory call, 1 Quit(), per-doc Close()
  $state = [ordered]@{ created = 0; opened = @(); closed = 0; quit = 0 }
  $mockFactory = {
    param($progId)
    $state.created += 1
    $docs = New-Object PSObject
    $docs | Add-Member -MemberType ScriptMethod -Name Open -Value {
      param($path, $confirm, $readOnly)
      $state.opened += $path
      if ($path -like '*bad-doc.docx') { throw 'simulated per-doc open error' }
      $doc = New-Object PSObject -Property @{
        Paragraphs = [PSCustomObject]@{ Count = 5 }
        Tables     = [PSCustomObject]@{ Count = 1 }
        Content    = [PSCustomObject]@{ Text = "content:$path" }
      }
      $doc | Add-Member -MemberType ScriptMethod -Name Close -Value { param($save) $state.closed += 1 }
      return $doc
    }
    $appObj = New-Object PSObject -Property @{
      Visible       = $true
      DisplayAlerts = 1
      Documents     = $docs
    }
    $appObj | Add-Member -MemberType ScriptMethod -Name Quit -Value { param($save) $state.quit += 1 }
    return $appObj
  }
  $sampleFiles = @('d1.docx', 'd2.docx', 'bad-doc.docx', 'd4.docx', 'd5.docx', 'd6.docx', 'd7.docx')
  $b = Invoke-SingleInstanceComBatch -EngineName 'word' -ProgId 'Word.Application' -FilePaths $sampleFiles -CreateComObject $mockFactory
  & $assertEq 'T7-single-instance-count' $state.created 1
  & $assertEq 'T7-sequential-opened' $state.opened.Count 7
  & $assertEq 'T7-docs-closed' $state.closed 6
  & $assertEq 'T7-quit-once' $state.quit 1
  & $assertEq 'T7-batch-ok-count' $b.filesOk 6
  & $assertEq 'T7-batch-fail-count' $b.filesFailed 1

  # 8. Live Get-WordEnginePreflight returns valid schema without throwing
  $live = Get-WordEnginePreflight
  $liveValid = ($live.verdict -in @('standalone_word', 'compat_proxy', 'absent')) -and (-not [string]::IsNullOrWhiteSpace($live.confidence))
  & $assertEq 'T8-live-preflight-valid' $liveValid $true
  Write-Host ("LIVE-PREFLIGHT: {0}" -f ($live | ConvertTo-Json -Compress -Depth 4))

  Write-Host ("com-office-fidelity selftest pass={0} fail={1}" -f $script:stPass, $script:stFail)
  if ($script:stFail -gt 0) { exit 1 }
  exit 0
}

# CLI entrypoint only when executed directly (not dot-sourced).
if ($MyInvocation.InvocationName -ne '.') {
  if ($SelfTest) {
    Invoke-ComOfficeFidelitySelfTest
  }
  $preflight = Get-WordEnginePreflight
  $out = [ordered]@{
    preflight = $preflight
  }
  Write-Host ("PREFLIGHT verdict={0} confidence={1} canVerifyStandaloneWord={2} degraded={3} reason={4}" -f `
    $preflight.verdict, $preflight.confidence, $preflight.canVerifyStandaloneWord, $preflight.degraded, $preflight.reason)

  if (-not $PreflightOnly -and @($Files).Count -gt 0) {
    if ($Engine -eq 'word' -or $Engine -eq 'both') {
      $out.word = Invoke-SingleInstanceComBatch -EngineName 'word' -ProgId 'Word.Application' -FilePaths $Files
    }
    if ($Engine -eq 'wps' -or $Engine -eq 'both') {
      $out.wps = Invoke-SingleInstanceComBatch -EngineName 'wps' -ProgId 'KWPS.Application' -FilePaths $Files
    }
  }

  $json = $out | ConvertTo-Json -Depth 6
  if (-not [string]::IsNullOrWhiteSpace($ResultPath)) {
    [IO.File]::WriteAllText($ResultPath, $json, (New-Object System.Text.UTF8Encoding($false)))
  } else {
    Write-Host $json
  }
}
