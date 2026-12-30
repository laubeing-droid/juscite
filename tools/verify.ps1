# verify.ps1 - Juscite 0.9.0 delivery verification (playbook 4.6)
# Sections: 1) identity scan (brand-scan.mjs)  2) integrity hashes
#           3) distribution artifacts
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify.ps1
#   powershell ... -File tools\verify.ps1 -Historical         # reproduce the 6f7aed19 failure
#   powershell ... -File tools\verify.ps1 -RegenerateHashes   # diagnostic export only
# NOTE: this file and integrity-hashes.txt MUST stay UTF-8 with BOM (PS 5.1).
# 2026-12-03 业主裁：原「隔离启动」分支（-TestRun 开关）已整体删除——它会搬移真实
# %APPDATA%\Juscite、按进程名强杀全部 Juscite 进程、删除数据根后还原，且无并发互斥。
# 成品启动验收改在独立虚拟机或独立账户内执行；专用守卫 probes/probe-b9-verify.mjs 同批删除。

param(
  [switch]$RegenerateHashes,
  [switch]$Historical,
  [string]$CandidateReference
)

$ErrorActionPreference = 'Stop'

$toolRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $toolRoot
$appDir   = Join-Path $repoRoot 'packaging\out\app-dir'
$distDir  = Join-Path $repoRoot 'packaging\out\dist'
$hashFile = Join-Path $toolRoot 'integrity-hashes.txt'

# An independent CI job captures the entire candidate tree before first launch.
# The default verifies a separate, archived build of the same product inputs.
# Historical mode keeps the original partial scope. Neither input is writable.
if ($Historical -and ($RegenerateHashes -or $PSBoundParameters.ContainsKey('CandidateReference'))) {
  throw 'Historical verification cannot be combined with another mode'
}
$usePinned = -not ($Historical -or $RegenerateHashes -or $PSBoundParameters.ContainsKey('CandidateReference'))
if ($RegenerateHashes) {
  $hashFile = Join-Path $repoRoot 'packaging\out\integrity-hashes.diagnostic.txt'
}
if ($PSBoundParameters.ContainsKey('CandidateReference')) {
  if ($RegenerateHashes -or -not $CandidateReference -or $env:GITHUB_JOB -ne 'package') {
    throw 'A Windows candidate requires an independent reference and cannot regenerate it'
  }
  & python (Join-Path $toolRoot 'windows_payload.py') validate $CandidateReference
  if ($LASTEXITCODE -ne 0) { throw 'Independent candidate identity check failed' }
  $hashFile = Join-Path $CandidateReference 'payload.txt'
}

# Expected distribution artifacts (real SHA-256, computed from the actual files).
# 2026-11-19 统一收口轮 0.4.0 口径 rebuild（三轨汇合：批1 ISSUES-05 接线 / 批3 前端接管
# 0.4.0 / 批7 wheel 许可核对）：tsc 发射编译 -> runtime/dist -> asar-src mirror ->
# shellbuild+shellmain（壳源入包）-> app.asar repack -> electron-builder --prepackaged
# NSIS + zip(7z app-dir 顶层扁平)。哈希由 gate.ps1 reanchor 步以 fresh readings 重锚
#（下方占位零值在链跑后被覆盖；链跑前按设计 fail-closed）。
$expectedArtifacts = @(
  @{ Path = 'Juscite-Setup-0.9.0-x64.exe'; Sha256 = '14b854c9da2dd7a8aa750a6e93b0a6416ed3ee93b74b0262fa434e8345433f9e' },
  @{ Path = 'Juscite-0.9.0-win-x64.zip'; Sha256 = 'd014c5be0d04d21789d58eb71f3be2ab78b49fe83ed4412d3b55faffd78c0f01' }
)

function Get-Sha256Hex([string]$filePath) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [System.IO.File]::OpenRead($filePath)
  try { return [System.BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
  finally { $stream.Dispose(); $sha.Dispose() }
}
function Write-Fail([string]$msg) { Write-Output ("[FAIL] " + $msg); exit 1 }
function Write-Pass([string]$msg) { Write-Output ("[PASS] " + $msg) }

# ---------------------------------------------------------------------------
# Manifest of business-critical files (relative to app-dir root).
# ---------------------------------------------------------------------------
$fixedManifest = @(
  'Juscite.exe',
  'resources\app.asar',
  'resources\app.asar.unpacked\juscite\boot\serve-entry.js',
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
  if ($CandidateReference -or $usePinned) {
    # Retain fixed required files even if absent from BOTH builds.
    $full = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
    foreach ($item in $items) { [void]$full.Add($item) }
    Get-ChildItem -LiteralPath $appDir -Force -Recurse -File | ForEach-Object {
      [void]$full.Add($_.FullName.Substring($appDir.Length + 1))
    }
    return $full
  }
  return $items
}

# ---------------------------------------------------------------------------
# Section 1 - identity / legacy-name scan (delegates to tools/brand-scan.mjs)
# ---------------------------------------------------------------------------
Write-Output '=== [1/3] identity scan (brand-scan.mjs over assembled app-dir) ==='
& node (Join-Path $toolRoot 'brand-scan.mjs') --dir $appDir
if ($LASTEXITCODE -ne 0) { Write-Fail 'identity scan reported violations (see output above)' }
Write-Pass 'identity scan clean'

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
    $h = Get-Sha256Hex $abs
    $lines.Add($h + '  ' + ($rel -replace '\\', '/'))
  }
  $lines.Sort()
  [System.IO.File]::WriteAllLines($hashFile, $lines, (New-Object System.Text.UTF8Encoding $true))
  Write-Pass ("regenerated " + $lines.Count + " hashes -> " + $hashFile)
} else {
  if ($usePinned) {
    $hashFile = Join-Path ([System.IO.Path]::GetTempPath()) ([System.IO.Path]::GetRandomFileName())
    try {
      & python (Join-Path $toolRoot 'windows_baseline.py') manifest $hashFile
      if ($LASTEXITCODE -ne 0) { throw 'Pinned Windows baseline validation failed' }
      $rows = [System.IO.File]::ReadAllLines($hashFile)
    } finally {
      if (Test-Path -LiteralPath $hashFile) { Remove-Item -LiteralPath $hashFile -Force }
    }
  } else {
    if (-not (Test-Path -LiteralPath $hashFile)) { Write-Fail 'Reference manifest missing' }
    $rows = [System.IO.File]::ReadAllLines($hashFile)
  }
  $bad = 0; $checked = 0; $missing = 0; $mismatched = 0; $total = 0
  $comparer = if ($Historical) { [System.StringComparer]::OrdinalIgnoreCase } else { [System.StringComparer]::Ordinal }
  $expectedSet = New-Object 'System.Collections.Generic.HashSet[string]' ($comparer)
  foreach ($row in $rows) {
    if ([string]::IsNullOrWhiteSpace($row)) { continue }
    $total++
    $parts = $row -split '  ', 2
    if ($parts.Count -ne 2) { Write-Fail ("unparseable hash row: " + $row) }
    $rel = ($parts[1] -replace '/', '\')
    [void]$expectedSet.Add($rel)
    $abs = Join-Path $appDir $rel
    if (-not (Test-Path -LiteralPath $abs)) { Write-Output ("[FAIL] missing " + $rel); $bad++; $missing++; continue }
    $h = Get-Sha256Hex $abs
    $checked++
    if (-not [string]::Equals($h, $parts[0], [System.StringComparison]::Ordinal)) {
      Write-Output ("[FAIL] hash mismatch " + $rel); $bad++; $mismatched++
    }
  }
  $unexpected = 0
  foreach ($rel in $manifest) {
    $normRel = ($rel -replace '/', '\')
    if (-not $expectedSet.Contains($normRel)) {
      Write-Output ("[FAIL] unexpected " + $normRel); $bad++; $unexpected++
    }
  }
  if ($bad -gt 0) { Write-Fail ("$bad hash failures ($missing missing, $mismatched mismatched, $unexpected unexpected) of $total baseline ($checked hashed)") }
  Write-Pass ("integrity hashes verified: " + $checked + " files")
}

# ---------------------------------------------------------------------------
# Section 3 - distribution artifacts exist and match expected SHA-256
# ---------------------------------------------------------------------------
Write-Output '=== [3/3] distribution artifacts ==='
foreach ($a in $expectedArtifacts) {
  $p = Join-Path $distDir $a.Path
  if (-not (Test-Path -LiteralPath $p)) { Write-Fail ("artifact missing: " + $a.Path) }
  $h = Get-Sha256Hex $p
  if (-not [string]::Equals($h, $a.Sha256, [System.StringComparison]::Ordinal)) {
    Write-Fail ("artifact hash mismatch: " + $a.Path + " expected " + $a.Sha256 + " got " + $h)
  }
  Write-Pass ($a.Path + " sha256 " + $h)
}

if ($RegenerateHashes) {
  Write-Output 'Diagnostic inventory only. No baseline was changed or verified.'
} else {
  Write-Pass 'ALL CHECKS PASSED'
}
exit 0
