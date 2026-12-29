# gate.ps1 - D1-3 packaging-chain gate (one command, steps selectable)
#
# Canonical chain (writing scope = packaging/out + verify.ps1 SS3 anchors only;
# assembly-tree/reference-tree zero-write outside that):
#   mirror   robocopy /MIR runtime\dist -> packaging\out\asar-src\juscite\dist
#   deps     node packaging\scripts\cve-deps.mjs --apply (#165 S6 接线：face 树 ← runtime
#            prod 树同源换入（Pi 1.7.0/bs3 13.2.0 prebuilds）+ prod 剪枝 + 根树裁剪 +
#            声明面改写 —— 候选生产依赖闭包一次同源组装)
#   elayer   electron dist -> app-dir 电子层落位（#165 SR1 冻结项①：历史链无此步，顶层
#            exe/dll/.pak 群是 #122 rcedit 时代静态陈旧态 35.7.5，eb --prepackaged 原样
#            打进成品=出厂字节违锁。供体=shell-source\node_modules\electron\dist（唯一
#            供体，version 文件须 == stack-lock electron.packagedVersion，fail-closed）；
#            顶层文件铺位（electron.exe->Juscite.exe rcedit 品牌、LICENSE->LICENSE.electron.txt）
#            + locales /MIR + 陈旧层清退（45 已退役 libEGL/libGLESv2）；resources/ 与
#            out/ 为 app 自有面不碰；落位后 ELECTRON_RUN_AS_NODE process.versions 字节
#            断言 == stack-lock（SL-6 配置文本盲区在落位点闭合）
#   repack   node packaging\scripts\b9x-repack.mjs (asar pack + byte-audit + app-dir refresh)
#   eb       electron-builder --prepackaged ..\out\app-dir  (cwd packaging\repack;
#            PROXY ENV VARS ARE REMOVED FIRST - with a dead local proxy set eb hangs forever)
#   zip      7z flat-pack app-dir -> dist\Juscite-0.9.0-win-x64.zip (playbook SS4.4)
#   sha      SHA-256 of both distribution artifacts (fresh readings)
#   reanchor re-set tools\verify.ps1 SS3 $expectedArtifacts to those fresh readings,
#            then print the -RegenerateHashes / three-accounts checklist
#   manifest node probes\gen-probe-manifest.mjs -> probes\manifest.json (five categories)
#   contract node probes\probe-d1-contract-table.mjs (doc SS4.1 endpoints == runtime routes)
#   stacklock node probes\probe-d1-stack-lock.mjs (#165 S6：执行器终锁/bs3 候选闭包/
#            deliveredPackage 机检——链尾对最终产物复核唯一真源)
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\gate.ps1                      # full chain
#   powershell ... -File tools\gate.ps1 -Steps manifest,contract                            # light steps only
#   powershell ... -File tools\gate.ps1 -Steps mirror,deps,repack,eb,zip,sha,reanchor       # rebuild chain only
#   powershell ... -File tools\gate.ps1 -ListSteps
# NOTE: this file MUST stay UTF-8 with BOM (PS 5.1), same rule as tools\verify.ps1.

param(
  [string]$Steps = 'all',
  [string]$AssetsMode = 'verify',
  [switch]$ListSteps
)
# CLI-style "--Steps <value>" tolerance: if PowerShell did not bind it, pick it up from $args
if ($args.Count -ge 2 -and ($args[0] -eq '--Steps')) { $Steps = [string]$args[1] }
elseif ($args.Count -ge 1 -and ($args[0] -like '--Steps=*')) { $Steps = [string]($args[0] -replace '^--Steps=', '') }

$ErrorActionPreference = 'Stop'

$toolRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $toolRoot
$wsRoot   = Split-Path -Parent $repoRoot
$distDir     = Join-Path $repoRoot 'packaging\out\dist'
$appDir      = Join-Path $repoRoot 'packaging\out\app-dir'
$asarSrcDist = Join-Path $repoRoot 'packaging\out\asar-src\juscite\dist'
$asarSrc     = Join-Path $repoRoot 'packaging\out\asar-src'
$repackDir   = Join-Path $repoRoot 'packaging\repack'
$ebCli       = Join-Path $wsRoot '.tools\node_modules\electron-builder\cli.js'
$sevenZip    = if ($env:JUSCITE_7Z) { $env:JUSCITE_7Z } elseif (Get-Command 7z -ErrorAction SilentlyContinue) { (Get-Command 7z).Source } else { 'C:\Program Files\7-Zip\7z.exe' }
$verifyPs1   = Join-Path $toolRoot 'verify.ps1'
$artifacts   = @('Juscite-Setup-0.9.0-x64.exe', 'Juscite-0.9.0-win-x64.zip')

$order  = @('mirror', 'deps', 'elayer', 'node', 'shellbuild', 'renderer', 'shellmain', 'repack', 'wheels', 'assets', 'eb', 'zip', 'sha', 'reanchor', 'manifest', 'contract', 'stacklock')
$script:FreshSha = $null

function Get-Sha256Hex([string]$filePath) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [System.IO.File]::OpenRead($filePath)
  try { return [System.BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
  finally { $stream.Dispose(); $sha.Dispose() }
}
function Write-Fail([string]$msg) { Write-Output ("[FAIL] " + $msg); exit 1 }
function Write-Pass([string]$msg) { Write-Output ("[PASS] " + $msg) }

if ($ListSteps) {
  Write-Output ("steps: " + ($order -join ', ') + " | 'all' = full chain")
  Write-Output ("default chain: " + ($order -join ' -> '))
  exit 0
}

# parse -Steps (canonical order enforced regardless of how the caller listed them)
$sel = @($Steps.ToLower() -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($sel.Count -eq 0) { Write-Fail "empty -Steps; valid: $($order -join ',') | all" }
if ($sel -contains 'all') { $selected = $order }
else {
  $unknown = @($sel | Where-Object { $order -notcontains $_ })
  if ($unknown.Count -gt 0) { Write-Fail "unknown step(s): $($unknown -join ', '); valid: $($order -join ',') | all" }
  $selected = @($order | Where-Object { $sel -contains $_ })
}
Write-Output ("[gate] steps: " + ($selected -join ' -> '))

function Step-Node {
  & node (Join-Path $repoRoot 'packaging\scripts\stage-node-runtime.mjs')
  if ($LASTEXITCODE -ne 0) { Write-Fail 'private Node runtime staging failed' }
  & node (Join-Path $repoRoot 'packaging\scripts\stage-anonymizer-runtime.mjs')
  if ($LASTEXITCODE -ne 0) { Write-Fail 'public anonymizer runtime staging failed' }
  & node (Join-Path $repoRoot 'packaging\scripts\stage-laws-subset.mjs')
  if ($LASTEXITCODE -ne 0) { Write-Fail 'immutable law subset staging failed' }
  & node (Join-Path $repoRoot 'packaging\scripts\stage-intake-ocr.mjs')
  if ($LASTEXITCODE -ne 0) { Write-Fail 'local intake OCR runtime staging failed' }
}

function Step-Mirror {
  Write-Output '=== [mirror] robocopy /MIR runtime\dist -> asar-src\juscite\dist ==='
  $src = Join-Path $repoRoot 'runtime\dist'
  if (-not (Test-Path -LiteralPath $src)) { Write-Fail 'runtime\dist missing - build first: tsc -p runtime/tsconfig.json' }
  & robocopy.exe $src $asarSrcDist /MIR /COPY:DAT /DCOPY:DAT /R:2 /W:2 /NFL /NDL /NP | Out-Null
  $rc = $LASTEXITCODE
  if ($rc -ge 8) { Write-Fail "robocopy /MIR failed: exit $rc (0-7 = ok)" }
  # A clean assembly has no historical face manifest. Keep Node ESM resolution
  # and dependency declarations tied to the actual runtime source package.
  Copy-Item -LiteralPath (Join-Path $repoRoot 'runtime\package.json') -Destination (Join-Path $asarSrc 'juscite\package.json') -Force
  & node (Join-Path $repoRoot 'packaging\scripts\bundle-runtime-cli.mjs') (Join-Path $asarSrc 'juscite')
  if ($LASTEXITCODE -ne 0) { Write-Fail 'runtime boot bundle build failed' }
  Write-Pass "mirror ok (robocopy exit $rc)"
}

function Step-Deps {
  Write-Output '=== [deps] node packaging\scripts\cve-deps.mjs --apply (face <- runtime prod 闭包同源，#165 S6) ==='
  $nodeExe = 'node'
  & $nodeExe (Join-Path $repoRoot 'packaging\scripts\cve-deps.mjs') --apply
  if ($LASTEXITCODE -ne 0) { Write-Fail "cve-deps --apply failed: exit $LASTEXITCODE" }
  Write-Pass 'deps ok (asar-src face = runtime prod 树候选闭包；bs3 13.2.0 prebuilds 口径)'
}

function Step-ELayer {
  # #165 SR1（2026-11-30 冻结项①修复）：app-dir 电子层落位。历史链内无此步——顶层
  # exe/dll/.pak 群是 #122 rcedit 时代静态陈旧态（35.7.5/22.16.0/ABI133），eb
  # --prepackaged 原样打进成品=出厂字节违锁。供体=shell-source\node_modules\electron\dist
  # （S0 起唯一供体）；version 文件须 == stack-lock electron.packagedVersion（fail-closed，
  # .electron-dist 旧层 35.7.5 从此不入链）。
  Write-Output '=== [elayer] electron dist -> app-dir 电子层落位（供体=shell-source\node_modules\electron\dist，#165 SR1） ==='
  # Old electron-builder runs left this specific helper in the staging tree.
  # Refuse unknown bytes instead of deleting an unrelated executable.
  $helper = Join-Path $appDir 'resources\elevate.exe'
  if (Test-Path -LiteralPath $helper) {
    if ((Get-Sha256Hex $helper) -ne '9b1fbf0c11c520ae714af8aa9af12cfd48503eedecd7398d8992ee94d1b4dc37') {
      Write-Fail "unknown elevation helper in staging: $helper (use a clean output tree)"
    }
    Remove-Item -LiteralPath $helper -Force
    Write-Output 'removed retired electron-updater helper from prior build'
  }
  $donor = Join-Path $repoRoot 'shell-source\node_modules\electron\dist'
  if (-not (Test-Path -LiteralPath (Join-Path $donor 'electron.exe'))) { Write-Fail "electron donor dist missing: $donor (先 npm ci shell-source 并补齐 dist)" }
  # stack-lock.json 为无 BOM UTF-8；PS 5.1 Get-Content 默认 ANSI 会读成乱码炸 JSON——
  # 显式 UTF-8 读入（与 tools/verify.ps1 同口径）
  $lock = [System.IO.File]::ReadAllText((Join-Path $toolRoot 'stack-lock.json'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
  $donorVersion = ([System.IO.File]::ReadAllText((Join-Path $donor 'version'))).Trim()
  if ($donorVersion -ne $lock.electron.packagedVersion) {
    Write-Fail "donor dist version $donorVersion != stack-lock electron.packagedVersion $($lock.electron.packagedVersion)（供体与唯一真源失同步，fail-closed）"
  }
  Write-Pass "donor version file == stack-lock: $donorVersion"

  # 顶层文件铺位（改写映射=历史装配约定；resources/ 不在枚举内=app.asar/app-update.yml 零风险；
  # debug.log 为运行时垃圾不入拷贝集）
  $rename = @{ 'electron.exe' = 'Juscite.exe'; 'LICENSE' = 'LICENSE.electron.txt' }
  $expected = New-Object System.Collections.Generic.List[string]
  foreach ($ent in (Get-ChildItem -LiteralPath $donor -File)) {
    if ($ent.Name -eq 'debug.log') { continue }
    $target = if ($rename.ContainsKey($ent.Name)) { $rename[$ent.Name] } else { $ent.Name }
    Copy-Item -LiteralPath $ent.FullName -Destination (Join-Path $appDir $target) -Force
    $expected.Add($target)
  }
  Write-Pass "top-level layer copied from donor ($($expected.Count) files; electron.exe->Juscite.exe, LICENSE->LICENSE.electron.txt)"

  # locales /MIR（45 语言包全集替换 35 时代集合）
  & robocopy.exe (Join-Path $donor 'locales') (Join-Path $appDir 'locales') /MIR /COPY:DAT /DCOPY:DAT /R:2 /W:2 /NFL /NDL /NP | Out-Null
  $rc = $LASTEXITCODE
  if ($rc -ge 8) { Write-Fail "locales robocopy /MIR failed: exit $rc (0-7 = ok)" }
  Write-Pass "locales /MIR ok (robocopy exit $rc)"

  # 陈旧层清退：顶层 electron 形态文件不在供体集 -> 具名删除（45 已退役 libEGL/libGLESv2）；
  # debug.log=运行时垃圾容忍；其余未知顶层文件=FAIL（防误删 app 自有面）
  $retired = @()
  foreach ($f in (Get-ChildItem -LiteralPath $appDir -File)) {
    if ($expected -contains $f.Name) { continue }
    if ($f.Name -eq 'debug.log') { continue }
    if ($f.Extension -match '^\.(dll|pak|bin|dat|exe|html|txt)$') {
      Remove-Item -LiteralPath $f.FullName -Force
      $retired += $f.Name
      continue
    }
    Write-Fail "unknown app-dir top-level file after layer placement (not in donor set, not electron-layer shaped): $($f.Name)"
  }
  if ($retired.Count -gt 0) { Write-Pass ("stale layer retired: " + ($retired -join ', ')) } else { Write-Pass 'stale layer: none' }

  # Juscite.exe 品牌化（rcedit 图标+六字段，arch02 §6 基线；版本=stack-lock deliveredPackage）
  $rcedit = Join-Path $wsRoot '.tools\node_modules\rcedit\bin\rcedit-x64.exe'
  if (-not (Test-Path -LiteralPath $rcedit)) { Write-Fail "rcedit not found: $rcedit" }
  $exePath = Join-Path $appDir 'Juscite.exe'
  $rel = $lock.product.deliveredPackage
  & $rcedit $exePath --set-icon (Join-Path $repoRoot 'packaging\repack\icon.ico')
  if ($LASTEXITCODE -ne 0) { Write-Fail "rcedit set-icon failed: exit $LASTEXITCODE" }
  foreach ($kv in @(@('CompanyName','laubeing-droid'), @('ProductName','Juscite'), @('FileDescription','Juscite'), @('InternalName','Juscite'), @('OriginalFilename','Juscite.exe'), @('LegalCopyright','(c) 2026 laubeing-droid'))) {
    & $rcedit $exePath --set-version-string $kv[0] $kv[1]
    if ($LASTEXITCODE -ne 0) { Write-Fail "rcedit set-version-string $($kv[0]) failed: exit $LASTEXITCODE" }
  }
  & $rcedit $exePath --set-file-version $rel
  if ($LASTEXITCODE -ne 0) { Write-Fail "rcedit set-file-version failed: exit $LASTEXITCODE" }
  & $rcedit $exePath --set-product-version $rel
  if ($LASTEXITCODE -ne 0) { Write-Fail "rcedit set-product-version failed: exit $LASTEXITCODE" }
  Write-Pass "Juscite.exe rcedit brand+icon ok (version=$rel, arch02 §6 六字段基线)"

  # Never assume RUN_AS_NODE is honoured: inspect the exact placed binary before
  # executing it, otherwise a version probe could launch the product main.
  $fuseCheck = "const fs=require('node:fs'),b=fs.readFileSync(process.argv[1]),s=Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'),p=b.indexOf(s);if(p<0||b[p+s.length]!==1||b[p+s.length+2]!==49)throw Error('placed RunAsNode fuse is not enabled');console.log('placed RunAsNode fuse enabled')"
  & node -e $fuseCheck $exePath
  if ($LASTEXITCODE -ne 0) { Write-Fail 'placed Electron RunAsNode fuse verification failed; executable was not launched' }

  # 落位后字节级断言：placed exe process.versions == stack-lock（SL-6 配置文本盲区在落位点闭合）
  # GUI 子系统 exe 在 PS `&` 下不回灌 stdout（实测 PS 5.1）——用 Process 显式管道捕获
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exePath
  $psi.Arguments = '-p "JSON.stringify(process.versions)"'
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables.Clear()
  foreach ($name in @('SystemRoot', 'WINDIR')) { if ([Environment]::GetEnvironmentVariable($name)) { $psi.EnvironmentVariables[$name] = [Environment]::GetEnvironmentVariable($name) } }
  $psi.EnvironmentVariables['ELECTRON_RUN_AS_NODE'] = '1'
  $probe = [System.Diagnostics.Process]::Start($psi)
  $pvStdout = $probe.StandardOutput.ReadToEnd()
  if (-not $probe.WaitForExit(60000)) { $probe.Kill(); Write-Fail 'process.versions probe did not exit within 60s' }
  $pvText = @($pvStdout -split '\r?\n' | Where-Object { $_.TrimStart().StartsWith('{') } | Select-Object -Last 1)[0]
  if (-not $pvText) { Write-Fail 'placed Juscite.exe process.versions probe returned no JSON line' }
  $pv = ($pvText.Trim() | ConvertFrom-Json)
  foreach ($kv in @(@('electron', $lock.electron.packagedVersion), @('node', $lock.electron.node), @('modules', [string]$lock.electron.nodeAbi))) {
    $got = [string]$pv.($kv[0])
    if ($got -ne [string]$kv[1]) { Write-Fail "placed Juscite.exe process.versions.$($kv[0])=$got != lock $($kv[1])（电子层落位失败）" }
  }
  Write-Pass ("placed Juscite.exe bytes == stack-lock: electron=$($pv.electron) node=$($pv.node) modules=$($pv.modules)")
}

function Step-Repack {
  Write-Output '=== [repack] node packaging\scripts\b9x-repack.mjs ==='
  & node (Join-Path $repoRoot 'packaging\scripts\b9x-repack.mjs')
  if ($LASTEXITCODE -ne 0) { Write-Fail "b9x-repack failed: exit $LASTEXITCODE" }
  Write-Pass 'repack ok (asar pack + dist byte-audit + app-dir resources refresh)'
}

function Step-Wheels {
  Write-Output '=== [wheels] robocopy /MIR packaging\pip-wheels -> app-dir\out\renderer\pip-wheels (R6 offline fallback, ISSUES-01) ==='
  $src = Join-Path $repoRoot 'packaging\pip-wheels'
  if (-not (Test-Path -LiteralPath $src)) { Write-Fail 'packaging\pip-wheels missing (R6 offline wheel set)' }
  $dst = Join-Path $appDir 'out\renderer\pip-wheels'
  & robocopy.exe $src $dst /MIR /COPY:DAT /DCOPY:DAT /R:2 /W:2 /NFL /NDL /NP | Out-Null
  $rc = $LASTEXITCODE
  if ($rc -ge 8) { Write-Fail "wheels robocopy failed: exit $rc (0-7 = ok)" }
  Write-Pass "wheels ok (robocopy exit $rc, dst: $dst)"
}

function Step-ShellBuild {
  Write-Output '=== [shellbuild] shell-source build: emitting tsc + build-preload inline (R3/C5/B0-R shell main) ==='
  $shellRoot = Join-Path $repoRoot 'shell-source'
  if (-not (Test-Path -LiteralPath (Join-Path $shellRoot 'package.json'))) { Write-Fail "shell-source missing: $shellRoot" }
  Push-Location $shellRoot
  try {
    # tsc never removes obsolete JS. Clean the shell outputs before a full
    # build so stale files cannot enter ASAR via the later directory mirror.
    if ($selected -contains 'renderer') {
      & npm.cmd run clean
      if ($LASTEXITCODE -ne 0) { Write-Fail 'shell output cleanup failed' }
    }
    & node (Join-Path $shellRoot 'node_modules\typescript\bin\tsc') -p tsconfig.node.json
    if ($LASTEXITCODE -ne 0) { Write-Fail "shell tsc failed: exit $LASTEXITCODE" }
    & node (Join-Path $shellRoot 'scripts\build-preload.mjs')
    if ($LASTEXITCODE -ne 0) { Write-Fail "build-preload failed: exit $LASTEXITCODE" }
  } finally { Pop-Location }
  Write-Pass 'shellbuild ok (out/main/*.js CJS + out/preload inlined 112+7 channels)'
}

function Step-Renderer {
  Push-Location (Join-Path $repoRoot 'shell-source')
  try {
    & npm.cmd run build:renderer
    if ($LASTEXITCODE -ne 0) { Write-Fail 'renderer source build failed' }
  } finally { Pop-Location }
}

function Step-ShellMain {
  Write-Output '=== [shellmain] replace asar-src shell main with rebuilt sources (B0-R shell-source join-in) ==='
  $shellRoot = Join-Path $repoRoot 'shell-source'
  # 1) asar-src package.json: main -> rebuilt entry; drop "type":"module" (rebuilt main is CJS .js;
  #    vendored node-side artifacts are already .cjs; renderer chunks load via Chromium, type-agnostic).
  $pkgPath = Join-Path $asarSrc 'package.json'
  if (-not (Test-Path -LiteralPath $pkgPath)) { Write-Fail "asar-src package.json missing: $pkgPath" }
  $pkg = [System.IO.File]::ReadAllText($pkgPath)
  if ($pkg -match '"main"\s*:\s*"\./out/main/index\.js"') {
    Write-Pass 'asar-src package.json already current (main -> rebuilt entry; idempotent)'
  } else {
    $pkg2 = $pkg -replace '"main"\s*:\s*"[^"]*"', '"main": "./out/main/index.js"'
    if ($pkg2 -eq $pkg) { Write-Fail 'package.json main anchor not found' }
    $pkg3 = $pkg2 -replace '"type"\s*:\s*"module"\s*,\s*\r?\n', ''
    $utf8 = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText($pkgPath, $pkg3, $utf8)
    Write-Pass 'asar-src package.json: main -> ./out/main/index.js; "type":"module" removed'
  }
  # 2) rebuilt main + preload + shared replace vendored ones in asar-src (mirror = exact copy)
  #    shared/channels.js is required by BOTH main and preload compile output - missing it kills the shell at module load.
  foreach ($pair in @(@('out\main', 'main'), @('out\preload', 'preload'), @('out\shared', 'shared'), @('out\renderer', 'renderer'))) {
    $src = Join-Path $shellRoot $pair[0]
    $dst = Join-Path $asarSrc ("out\" + $pair[1])
    if (-not (Test-Path -LiteralPath $src)) { Write-Fail "shell build output missing: $src" }
    & robocopy.exe $src $dst /MIR /COPY:DAT /DCOPY:DAT /R:2 /W:2 /NFL /NDL /NP | Out-Null
    $rc = $LASTEXITCODE
    if ($rc -ge 8) { Write-Fail ("shellmain robocopy failed for " + $pair[0] + ": exit $rc") }
  }
  Write-Pass 'shellmain ok (asar-src out/main + out/preload = rebuilt sources; dev-hot-entry.cjs unreferenced)'
}

function Step-Assets {
  # issue #6 assets normalization gate: verify (default) = assets-src baseline hashes vs
  # app-dir mapped faces full compare (__pycache__/.pyc extras = informational count, not
  # failure); -AssetsMode repair = backfill missing/mismatched from assets-src canonical
  # tree. Writing scope (repair) = packaging\out\app-dir only.
  Write-Output ("=== [assets] gen-assets-manifest.mjs " + $AssetsMode + " (assets-src canonical vs app-dir) ===")
  if (@('verify','repair') -notcontains $AssetsMode.ToLower()) { Write-Fail "unknown -AssetsMode: $AssetsMode (verify|repair)" }
  $nodeExe = 'node'
  & $nodeExe (Join-Path $repoRoot 'packaging\scripts\gen-assets-manifest.mjs') $AssetsMode.ToLower()
  if ($LASTEXITCODE -ne 0) { Write-Fail "assets $AssetsMode failed: exit $LASTEXITCODE" }
  Write-Pass "assets ok ($AssetsMode; canonical tree vs app-dir full compare)"
  # P12-W02（A0646/G028/A0651/A0652）assets 步骤后追加三步（任一失败 exit 1 中断）：
  # canonical tabular 指令再生 → 仅生成资产范围 git diff 漂移检查 → DOCX 双向对账
  # 与母本中立性 lint。不在产品启动写磁盘；构建期 gate 面专用。
  Write-Output '=== [assets] workflow-schema: generate-tabular-skills.py (canonical regenerate) ==='
  & py -X utf8 (Join-Path $repoRoot 'packaging\scripts\workflow-schema\generate-tabular-skills.py')
  if ($LASTEXITCODE -ne 0) { Write-Fail "generate-tabular-skills failed: exit $LASTEXITCODE" }
  Write-Output '=== [assets] workflow-schema drift check: git diff --quiet -- packaging/assets-src/skills ==='
  & git diff --quiet -- packaging/assets-src/skills
  if ($LASTEXITCODE -ne 0) {
    $drifted = & git diff --name-only -- packaging/assets-src/skills
    Write-Fail ("canonical regenerate drift detected in packaging/assets-src/skills: " + (($drifted | Select-Object -First 20) -join ', '))
  }
  Write-Output '=== [assets] workflow-schema: workflow_validation.py + validate-workflow-assets.py ==='
  & py -X utf8 (Join-Path $repoRoot 'packaging\scripts\workflow-schema\workflow_validation.py')
  if ($LASTEXITCODE -ne 0) { Write-Fail "workflow_validation failed: exit $LASTEXITCODE" }
  & py -X utf8 (Join-Path $repoRoot 'packaging\scripts\workflow-schema\validate-workflow-assets.py')
  if ($LASTEXITCODE -ne 0) { Write-Fail "validate-workflow-assets failed: exit $LASTEXITCODE" }
  Write-Pass 'assets ok (workflow-schema regenerate idempotent + drift clean + docx reconcile + mike lint)'
}

function Step-Eb {
  Write-Output '=== [eb] electron-builder --prepackaged ..\out\app-dir (proxy env stripped) ==='
  if (-not (Test-Path -LiteralPath $appDir)) { Write-Fail "app-dir missing: $appDir" }
  if (-not (Test-Path -LiteralPath $ebCli)) { Write-Fail "electron-builder cli not found: $ebCli" }
  # eb does update/toolchain network checks through got() - with a proxy env pointing at a
  # dead local proxy it blocks forever. Strip before spawn; never print the values.
  foreach ($name in @('HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','FTP_PROXY','http_proxy','https_proxy','all_proxy','ftp_proxy')) {
    Remove-Item -LiteralPath ("Env:" + $name) -ErrorAction SilentlyContinue
  }
  $log = Join-Path $repackDir ("gate-eb-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
  Push-Location $repackDir
  try {
    & node $ebCli --prepackaged $appDir 2>&1 | Tee-Object -FilePath $log
  } finally { Pop-Location }
  if ($LASTEXITCODE -ne 0) { Write-Fail "electron-builder failed: exit $LASTEXITCODE (log: $log)" }
  if (Test-Path -LiteralPath (Join-Path $appDir 'resources\elevate.exe')) {
    Write-Fail 'NSIS mutated the application tree with an unused elevation helper'
  }
  Write-Pass "eb ok (NSIS rebuilt from app-dir; log: $log)"
}

function Step-Zip {
  Write-Output '=== [zip] 7z flat-pack app-dir -> dist\Juscite-0.9.0-win-x64.zip ==='
  if (-not (Test-Path -LiteralPath $sevenZip)) { Write-Fail "7z not found: $sevenZip" }
  $zipPath = Join-Path $distDir $artifacts[1]
  Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
  Push-Location $appDir
  try { & $sevenZip a -tzip -mx=9 $zipPath '*' | Out-Null } finally { Pop-Location }
  if ($LASTEXITCODE -ne 0) { Write-Fail "7z pack failed: exit $LASTEXITCODE" }
  Write-Pass ("zip ok: " + (Get-Item -LiteralPath $zipPath).Length + " B (flat layout, Juscite.exe at root)")
}

function Step-Sha {
  Write-Output '=== [sha] SHA-256 of both distribution artifacts ==='
  $script:FreshSha = @{}
  foreach ($name in $artifacts) {
    $p = Join-Path $distDir $name
    if (-not (Test-Path -LiteralPath $p)) { Write-Fail "artifact missing: $p" }
    $h = Get-Sha256Hex $p
    $script:FreshSha[$name] = $h
    Write-Pass ($name + " sha256 " + $h + " (" + (Get-Item -LiteralPath $p).Length + " B)")
  }
}

function Step-Reanchor {
  Write-Output '=== [reanchor] re-set tools\verify.ps1 SS3 $expectedArtifacts to fresh readings ==='
  if (-not $script:FreshSha) { Write-Fail 'reanchor needs same-run fresh readings - include step: sha' }
  $text = [System.IO.File]::ReadAllText($verifyPs1)
  $changed = $false
  foreach ($name in $artifacts) {
    $h = $script:FreshSha[$name]
    $pattern = "Path\s*=\s*'" + [regex]::Escape($name) + "'\s*;\s*Sha256\s*=\s*'[0-9a-fA-F]{64}'"
    $rx = New-Object System.Text.RegularExpressions.Regex($pattern)
    $m = $rx.Match($text)
    if (-not $m.Success) { Write-Fail "verify.ps1 SS3 anchor line not found for: $name" }
    if ($m.Value -like "*'$($h.ToLower())'*") { Write-Pass "$name anchor already current" ; continue }
    $text = $rx.Replace($text, ("Path = '" + $name + "'; Sha256 = '" + $h.ToLower() + "'"), 1)
    $changed = $true
    Write-Pass "$name anchor -> $($h.ToLower())"
  }
  if ($changed) {
    [System.IO.File]::WriteAllText($verifyPs1, $text, (New-Object System.Text.UTF8Encoding $true))
    Write-Pass 'verify.ps1 written (UTF-8 BOM preserved)'
  }
  Write-Output '[NEXT] three-accounts checklist (manual, by design):'
  Write-Output '  1) powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify.ps1 -RegenerateHashes   # rebuild integrity baseline'
  Write-Output '  2) powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify.ps1                      # full re-run -> ALL CHECKS PASSED'
  Write-Output '  3) sync docs/internal/VERIFICATION.md (current-delivery table) + docs/internal/HANDOFF.md artifact hashes (three accounts: verify.ps1 SS3 / VERIFICATION / HANDOFF)'
}

function Step-Manifest {
  Write-Output '=== [manifest] probe manifest (five categories) ==='
  & node (Join-Path $repoRoot 'probes\gen-probe-manifest.mjs')
  if ($LASTEXITCODE -ne 0) { Write-Fail "gen-probe-manifest failed: exit $LASTEXITCODE" }
  Write-Pass 'manifest ok (probes/manifest.json)'
}

function Step-Contract {
  Write-Output '=== [contract] doc SS4.1 endpoints == runtime route registration surface ==='
  & node (Join-Path $repoRoot 'probes\probe-d1-contract-table.mjs')
  if ($LASTEXITCODE -ne 0) { Write-Fail "probe-d1-contract-table failed: exit $LASTEXITCODE" }
  Write-Pass 'contract ok (named diff report: zero diff)'
}

function Step-StackLock {
  Write-Output '=== [stacklock] probes\probe-d1-stack-lock.mjs (终锁/候选闭包/deliveredPackage 机检，#165 S6) ==='
  & node (Join-Path $repoRoot 'probes\probe-d1-stack-lock.mjs')
  if ($LASTEXITCODE -ne 0) { Write-Fail "probe-d1-stack-lock failed: exit $LASTEXITCODE" }
  Write-Pass 'stacklock ok (版本唯一真源全绿)'
}

foreach ($step in $selected) {
  switch ($step) {
    'mirror'      { Step-Mirror }
    'deps'        { Step-Deps }
    'elayer'      { Step-ELayer }
    'node'        { Step-Node }
    'shellbuild'  { Step-ShellBuild }
    'renderer'    { Step-Renderer }
    'shellmain'   { Step-ShellMain }
    'repack'      { Step-Repack }
    'wheels'   { Step-Wheels }
    'assets'   { Step-Assets }
    'eb'       { Step-Eb }
    'zip'      { Step-Zip }
    'sha'      { Step-Sha }
    'reanchor' { Step-Reanchor }
    'manifest' { Step-Manifest }
    'contract' { Step-Contract }
    'stacklock' { Step-StackLock }
  }
}
Write-Pass 'GATE DONE (selected steps all green)'
exit 0
