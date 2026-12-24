# Juscite test environment launcher. Run every test / gate / pre-packaging check through it.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\env.ps1 -cmd "node probes/absorb-run.mjs P03"
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\env.ps1 -Check        # show what resolves and what is missing
#
#   -wd <dir>   run the command in that directory (default: repository root)
#   -NoLock     skip the Node 26 check (not recommended)
#
# What it guarantees:
#   1. Node 26 only (anything else exits with code 3).
#   2. JUSCITE_* test variables are derived from the repository root; this file holds no machine paths.
#   3. Machine-specific tools come from existing environment variables or from tools\env.local.ps1
#      (git-ignored). Anything missing is named in a warning at start-up; probes that need it report NOT_RUN.
param(
  [string]$wd,
  [string]$cmd,
  [switch]$Check,
  [switch]$NoLock
)
$ErrorActionPreference = 'Continue'
$repoRoot = Split-Path -Parent $PSScriptRoot
if (-not $wd) { $wd = $repoRoot }
if (-not $Check -and [string]::IsNullOrWhiteSpace($cmd)) { Write-Error 'usage: -cmd "<command>"  (or -Check)'; exit 2 }

# 1) Node 26 only
$nodeVersion = (& node --version 2>$null)
if (-not $NoLock -and $nodeVersion -notmatch '^v26\.') { Write-Error "Node 26 required, found '$nodeVersion'"; exit 3 }

# 2) variables derived from the repository (never override a value that is already set)
$env:GIT_OPTIONAL_LOCKS = '0'
$env:UV_THREADPOOL_SIZE = '8'
if (-not $env:JUSCITE_PROBE_DATA_ROOT) { $env:JUSCITE_PROBE_DATA_ROOT = Join-Path $env:TEMP 'juscite-tests' }
if (-not $env:JUSCITE_PROBE_STAGE_ROOT) { $env:JUSCITE_PROBE_STAGE_ROOT = Join-Path $env:TEMP 'juscite-stage' }
# Node 的 os.tmpdir() 只读路径、不建目录；目录不存在时 mkdtemp 直接 ENOENT
foreach ($d in @($env:JUSCITE_PROBE_DATA_ROOT, $env:JUSCITE_PROBE_STAGE_ROOT)) {
  if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
}
$env:TEMP = $env:JUSCITE_PROBE_DATA_ROOT
$env:TMP = $env:JUSCITE_PROBE_DATA_ROOT
$env:JUSCITE_BUILD_REPO = $repoRoot
$env:JUSCITE_OFFICE_PYTHON = Join-Path $repoRoot 'packaging\assets-src\office-runtime\python\python.exe'
$env:JUSCITE_DOCX_WORKER = Join-Path $repoRoot 'packaging\assets-src\skills\legal_document_formatting\scripts\docx_worker.py'
$env:JUSCITE_INTERVIEW_RUNTIME = Join-Path $repoRoot 'packaging\out\app-dir\resources\interview-runtime'
$env:NODE_PATH = (@((Join-Path $repoRoot 'runtime\node_modules'), (Join-Path $repoRoot 'shell-source\node_modules')) -join ';')

# 3) machine-specific tools: tools\env.local.ps1 may override or extend anything above
$localFile = Join-Path $PSScriptRoot 'env.local.ps1'
if (Test-Path -LiteralPath $localFile) { . $localFile }

$tools = [ordered]@{
  'node 26'                   = $nodeVersion
  'JUSCITE_OFFICE_PYTHON'     = $env:JUSCITE_OFFICE_PYTHON
  'JUSCITE_DOCX_WORKER'       = $env:JUSCITE_DOCX_WORKER
  'JUSCITE_INTERVIEW_RUNTIME' = $env:JUSCITE_INTERVIEW_RUNTIME
  'JUSCITE_PROBE_LAYOUT_HOME' = $env:JUSCITE_PROBE_LAYOUT_HOME
  'JUSCITE_PANDOC'            = $env:JUSCITE_PANDOC
  'JUSCITE_PDF_GS'            = $env:JUSCITE_PDF_GS
  'JUSCITE_PDF_ICC'           = $env:JUSCITE_PDF_ICC
  'JUSCITE_PDF_JAVA'          = $env:JUSCITE_PDF_JAVA
  'JUSCITE_VERAPDF_HOME'      = $env:JUSCITE_VERAPDF_HOME
  'JUSCITE_SOFFICE'           = $env:JUSCITE_SOFFICE
}
$missing = @()
foreach ($k in $tools.Keys) {
  if ($k -eq 'node 26') { continue }
  $v = $tools[$k]
  if ([string]::IsNullOrWhiteSpace($v)) { $missing += "$k (not set)"; continue }
  if (-not (Test-Path -LiteralPath $v)) { $missing += "$k (path missing: $v)" }
}

if ($Check) {
  "repo root : $repoRoot"
  "data root : $env:JUSCITE_PROBE_DATA_ROOT"
  "stage root: $env:JUSCITE_PROBE_STAGE_ROOT"
  foreach ($k in $tools.Keys) { '{0,-27} {1}' -f $k, $tools[$k] }
  'missing   : ' + $(if ($missing.Count) { $missing -join '; ' } else { 'none' })
  exit 0
}
if ($missing.Count) { Write-Warning ('optional tools not resolved (probes needing them report NOT_RUN): ' + ($missing -join '; ')) }

Set-Location -LiteralPath $wd
Invoke-Expression $cmd
exit $LASTEXITCODE
