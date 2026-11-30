# verify.ps1 - Juscite 0.4.0 delivery verification (playbook 4.6)
# Sections: 1) identity scan (brand-scan.mjs)  2) integrity hashes
#           3) distribution artifacts         4) -TestRun (data-isolated launch)
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify.ps1
#   powershell ... -File tools\verify.ps1 -RegenerateHashes   # after skill/resource edits
#   powershell ... -File tools\verify.ps1 -TestRun            # launches the app (isolated)
# NOTE: this file and integrity-hashes.txt MUST stay UTF-8 with BOM (PS 5.1).

param(
  [switch]$RegenerateHashes,
  [switch]$TestRun
)

$ErrorActionPreference = 'Stop'

$toolRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $toolRoot
$appDir   = Join-Path $repoRoot 'packaging\out\app-dir'
$distDir  = Join-Path $repoRoot 'packaging\out\dist'
$hashFile = Join-Path $toolRoot 'integrity-hashes.txt'
$sevenZip = 'C:\Program Files\7-Zip\7z.exe'

# Expected distribution artifacts (real SHA-256, computed from the actual files).
# 2026-11-19 统一收口轮 0.4.0 口径 rebuild（三轨汇合：批1 ISSUES-05 接线 / 批3 前端接管
# 0.4.0 / 批7 wheel 许可核对）：tsc 发射编译 -> runtime/dist -> asar-src mirror ->
# shellbuild+shellmain（壳源入包）-> app.asar repack -> electron-builder --prepackaged
# NSIS + zip(7z app-dir 顶层扁平)。哈希由 gate.ps1 reanchor 步以 fresh readings 重锚
#（下方占位零值在链跑后被覆盖；链跑前按设计 fail-closed）。
$expectedArtifacts = @(
  @{ Path = 'Juscite-Setup-0.4.0-x64.exe'; Sha256 = '24ae8af08a4dbea799f5e664f21dfbb52e970f32373eb0b87301a08334a2d9d9' },
  @{ Path = 'Juscite-0.4.0-win-x64.zip'; Sha256 = 'bd20c7c855dc7e8f1b9e26826a671864aabfbd6519d62b1a48ff3c92cdad1790' }
)

function Write-Fail([string]$msg) { Write-Output ("[FAIL] " + $msg); exit 1 }
function Write-Pass([string]$msg) { Write-Output ("[PASS] " + $msg) }

# ---------------------------------------------------------------------------
# Manifest of business-critical files (relative to app-dir root).
# ---------------------------------------------------------------------------
$fixedManifest = @(
  'Juscite.exe',
  'resources\app.asar',
  'resources\app-update.yml',
  # 2026-11-21 批6-02：旧 error-report.config.json 作废移除（#16 白名单诊断包替代 GitHub 自动上报，
  # assets-src 正本与分发面残件已删——本清单行随之退役，基线 204→201 项=6 fixed+116 dist+79 sdk）
  # 2026-11-30 #165 S4R：旧内核 opencode.exe 清单项随 OpenCode 全仓清退退役（本门禁不再要求
  # 旧 EXE 在包；历史分发哈希记录=packaging/hashes/opencode.exe.sha256 保全）
  # 2026-11-30 #165 S6：better-sqlite3 行换 face 树 Node-API prebuilds 口径（13.2.0 终锁候选闭包，
  # 运行时真实解析位=juscite\node_modules；根树历史 build/Release 形态不再入清单）
  'resources\app.asar.unpacked\juscite\node_modules\better-sqlite3\prebuilds\win32-x64.node',
  # 2026-11-20 批1 清旧账：@openai/codex-win32-x64 随 CVE 裁树出包（根树死重；codex 二进制
  # 解析链=设置 codexBinaryPath/env/PATH，从不在 node_modules——codex-account.ts resolveCodexBinaryPath）
  'resources\app.asar.unpacked\juscite\node_modules\@napi-rs\canvas-win32-x64-msvc\skia.win32-x64-msvc.node'
)
function Get-Manifest {
  $items = New-Object System.Collections.Generic.List[string]
  foreach ($f in $fixedManifest) { $items.Add($f) }
  # 2026-11-24 #122 步2（验收①）：自家插件池+DSH shim 随包——两新树核增入清单
  # （打包镜像步落 app.asar.unpacked\juscite\plugins\dsh-engine 与 juscite\dsh-shims）
  # 2026-11-30 #165 S4R：@opencode-ai\sdk 子树清退出清单（SDK 随旧核出树，见 probes/probe-b10-licenses A3 负向断言）
  foreach ($sub in @('resources\app.asar.unpacked\juscite\dist', 'resources\app.asar.unpacked\juscite\plugins\dsh-engine', 'resources\app.asar.unpacked\juscite\dsh-shims')) {
    $base = Join-Path $appDir $sub
    if (-not (Test-Path $base)) { continue }
    Get-ChildItem -LiteralPath $base -Recurse -File | ForEach-Object {
      $rel = $_.FullName.Substring($appDir.Length + 1)
      $items.Add($rel)
    }
  }
  return $items
}

# ---------------------------------------------------------------------------
# Section 1 - identity / legacy-name scan (delegates to tools/brand-scan.mjs)
# ---------------------------------------------------------------------------
if (-not $TestRun) {
  Write-Output '=== [1/3] identity scan (brand-scan.mjs over assembled app-dir) ==='
  & node (Join-Path $toolRoot 'brand-scan.mjs') --dir $appDir
  if ($LASTEXITCODE -ne 0) { Write-Fail 'identity scan reported violations (see output above)' }
  Write-Pass 'identity scan clean'
}

# ---------------------------------------------------------------------------
# Section 2 - integrity hashes (generate / verify, same code path both ways)
# ---------------------------------------------------------------------------
Write-Output '=== [2/3] integrity hashes ==='
$manifest = Get-Manifest
if ($RegenerateHashes) {
  $lines = New-Object System.Collections.Generic.List[string]
  foreach ($rel in $manifest) {
    $abs = Join-Path $appDir $rel
    if (-not (Test-Path -LiteralPath $abs)) { Write-Fail ("manifest file missing: " + $rel) }
    $h = (Get-FileHash -LiteralPath $abs -Algorithm SHA256).Hash.ToLowerInvariant()
    $lines.Add($h + '  ' + ($rel -replace '\\', '/'))
  }
  $lines.Sort()
  [System.IO.File]::WriteAllLines($hashFile, $lines, (New-Object System.Text.UTF8Encoding $true))
  Write-Pass ("regenerated " + $lines.Count + " hashes -> " + $hashFile)
} else {
  if (-not (Test-Path $hashFile)) { Write-Fail 'integrity-hashes.txt missing (run -RegenerateHashes once)' }
  $rows = [System.IO.File]::ReadAllLines($hashFile)
  $bad = 0; $checked = 0
  foreach ($row in $rows) {
    if ([string]::IsNullOrWhiteSpace($row)) { continue }
    $parts = $row -split '  ', 2
    if ($parts.Count -ne 2) { Write-Fail ("unparseable hash row: " + $row) }
    $rel = ($parts[1] -replace '/', '\')
    $abs = Join-Path $appDir $rel
    if (-not (Test-Path -LiteralPath $abs)) { Write-Output ("[FAIL] missing " + $rel); $bad++; continue }
    $h = (Get-FileHash -LiteralPath $abs -Algorithm SHA256).Hash.ToLowerInvariant()
    $checked++
    if (-not [string]::Equals($h, $parts[0], [System.StringComparison]::Ordinal)) {
      Write-Output ("[FAIL] hash mismatch " + $rel); $bad++
    }
  }
  if ($bad -gt 0) { Write-Fail ($bad.ToString() + " hash failures of " + $checked) }
  Write-Pass ("integrity hashes verified: " + $checked + " files")
}

# ---------------------------------------------------------------------------
# Section 3 - distribution artifacts exist and match expected SHA-256
# ---------------------------------------------------------------------------
if (-not $TestRun) {
  Write-Output '=== [3/3] distribution artifacts ==='
  foreach ($a in $expectedArtifacts) {
    $p = Join-Path $distDir $a.Path
    if (-not (Test-Path -LiteralPath $p)) { Write-Fail ("artifact missing: " + $a.Path) }
    $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()
    if (-not [string]::Equals($h, $a.Sha256, [System.StringComparison]::Ordinal)) {
      Write-Fail ("artifact hash mismatch: " + $a.Path + " expected " + $a.Sha256 + " got " + $h)
    }
    Write-Pass ($a.Path + " sha256 " + $h)
  }
}

# ---------------------------------------------------------------------------
# Section 4 - -TestRun: data-isolated launch check from the portable zip
# ---------------------------------------------------------------------------
if ($TestRun) {
  Write-Output '=== [-TestRun] isolated launch check ==='
  $zip = Join-Path $distDir 'Juscite-0.4.0-win-x64.zip'
  if (-not (Test-Path -LiteralPath $zip)) { Write-Fail 'portable zip not found' }
  $userData = Join-Path $env:APPDATA 'Juscite'
  $backup = $null
  if (Test-Path -LiteralPath $userData) {
    $backup = Join-Path $env:TEMP ("juscite-userdata-backup-" + (Get-Date -Format 'yyyyMMddHHmmss'))
    Move-Item -LiteralPath $userData -Destination $backup
    Write-Output ("backed up userData -> " + $backup)
  }
  $runDir = Join-Path $env:TEMP ("juscite-test-" + (Get-Date -Format 'yyyyMMddHHmmss'))
  New-Item -ItemType Directory -Path $runDir | Out-Null
  try {
    & $sevenZip x ("-o" + $runDir) $zip | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Fail '7z extraction of portable zip failed' }
    $exe = Join-Path $runDir 'Juscite.exe'
    if (-not (Test-Path -LiteralPath $exe)) { Write-Fail 'Juscite.exe not at zip root (layout broken)' }
    $proc = Start-Process -FilePath $exe -WorkingDirectory $runDir -PassThru
    Start-Sleep -Seconds 15
    $live = @(Get-Process -Name 'Juscite' -ErrorAction SilentlyContinue)
    if ($live.Count -lt 1) { Write-Fail 'no Juscite process alive after 15s' }
    $titled = @($live | Where-Object { $_.MainWindowTitle -like 'Juscite*' })
    if ($titled.Count -lt 1) { Write-Fail 'no window titled Juscite*' }
    Write-Pass ("processes: " + $live.Count + ", windowed: " + $titled.Count)
    # 2026-11-30 #165 S6：单核进程取证——旧内核 opencode 进程必须缺位；Juscite 进程
    # 全部来自本次解包目录（无装机/旧包目录进程混入）。Pi-only 拓扑下 runtime 由壳以
    # ELECTRON_RUN_AS_NODE 拉起（进程名同为 Juscite.exe），故独立 node 执行核出现即异常。
    $legacyCore = @(Get-Process -Name 'opencode' -ErrorAction SilentlyContinue)
    if ($legacyCore.Count -gt 0) { Write-Fail ("legacy opencode core process alive (single-core violation): " + $legacyCore.Count) }
    Write-Pass 'single-core: no legacy opencode process'
    $foreign = @($live | Where-Object { $_.Path -and ($_.Path -notlike ($runDir + '*')) })
    if ($foreign.Count -gt 0) { Write-Fail ("Juscite processes outside this extraction (stale install mixing in): " + (($foreign | ForEach-Object { $_.Path }) -join ', ')) }
    Write-Pass ("process tree clean: all Juscite processes under " + $runDir)
    # 2026-11-30 #165 SR1：出厂执行器字节级断言（批E 冻结项①门禁补位）。SL-6 只核
    # stack-lock==electron-builder.yml==shell-source 三处配置文本=盲区；本断言对解包实物
    # Juscite.exe 以 ELECTRON_RUN_AS_NODE 瞬时探针取 process.versions，逐项 == stack-lock
    # 唯一真源（electron/node/modules）——出厂电子层字节违锁（35.7.5/22.16.0/133 一类）
    # 从此在 -TestRun 具名 FAIL，不再只核配置文本。
    # stack-lock.json 为无 BOM UTF-8；PS 5.1 Get-Content 默认 ANSI 会读成乱码炸 JSON——显式 UTF-8 读入
    $lock = [System.IO.File]::ReadAllText((Join-Path $toolRoot 'stack-lock.json'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    # GUI 子系统 exe 在 PS `&` 下不回灌 stdout（实测 PS 5.1）——用 Process 显式管道捕获；
    # ELECTRON_RUN_AS_NODE 瞬时探针只作用于本子进程环境，不影响已启动的 GUI 实例
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $exe
    $psi.Arguments = '-p "JSON.stringify(process.versions)"'
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $null = $psi.EnvironmentVariables
    $psi.EnvironmentVariables['ELECTRON_RUN_AS_NODE'] = '1'
    $probe = [System.Diagnostics.Process]::Start($psi)
    $pvStdout = $probe.StandardOutput.ReadToEnd()
    if (-not $probe.WaitForExit(60000)) { $probe.Kill(); Write-Fail 'process.versions probe did not exit within 60s' }
    $pvText = @($pvStdout -split '\r?\n' | Where-Object { $_.TrimStart().StartsWith('{') } | Select-Object -Last 1)[0]
    if (-not $pvText) { Write-Fail 'factory Juscite.exe process.versions probe returned no JSON line' }
    $pv = ($pvText.Trim() | ConvertFrom-Json)
    $mism = @()
    foreach ($kv in @(@('electron', $lock.electron.packagedVersion), @('node', $lock.electron.node), @('modules', [string]$lock.electron.nodeAbi))) {
      $got = [string]$pv.($kv[0])
      if ($got -ne [string]$kv[1]) { $mism += ("$($kv[0])=$got want $($kv[1])") }
    }
    if ($mism.Count -gt 0) { Write-Fail ("factory Juscite.exe process.versions != stack-lock: " + ($mism -join '; ')) }
    Write-Pass ("factory executor bytes == stack-lock: electron=$($pv.electron) node=$($pv.node) modules=$($pv.modules)")
    if (-not (Test-Path -LiteralPath $userData)) { Write-Fail 'userData dir not initialized' }
    $markers = @('logs', 'device-id.json', 'gui-update-schedule.json') | Where-Object { Test-Path -LiteralPath (Join-Path $userData $_) }
    if ($markers.Count -lt 1) { Write-Output '[WARN] no known userData marker found (review manually)' }
    else { Write-Pass ("userData markers: " + ($markers -join ', ')) }
  } finally {
    Get-Process -Name 'Juscite' -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Seconds 2
    if (Test-Path -LiteralPath $runDir) { Remove-Item -LiteralPath $runDir -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $userData) { Remove-Item -LiteralPath $userData -Recurse -Force -ErrorAction SilentlyContinue }
    if ($backup -and (Test-Path -LiteralPath $backup)) { Move-Item -LiteralPath $backup -Destination $userData; Write-Output 'userData backup restored' }
  }
  Write-Pass 'isolated launch check finished'
}

Write-Pass 'ALL CHECKS PASSED'
exit 0
