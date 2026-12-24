param(
  [Parameter(Mandatory = $true)][string]$ExePath,
  [Parameter(Mandatory = $true)][string]$Version
)
# Align the exe version resource with the release version (playbook §4.2).
# Only the two version fields are touched; brand fields stay as rcedit'd
# by the baseline pipeline (arch02 §6).
# rcedit lives in the workspace tools dir (sibling of the repo); JUSCITE_TOOLS_ROOT overrides it.
$toolsRoot = $env:JUSCITE_TOOLS_ROOT
if (-not $toolsRoot) { $toolsRoot = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) '..\.tools' }
$rcedit = Join-Path $toolsRoot 'node_modules\rcedit\bin\rcedit-x64.exe'
& $rcedit $ExePath --set-file-version $Version --set-product-version $Version
$code = $LASTEXITCODE
Write-Output ("RCEEDIT_EXIT=" + $code)
if ($code -ne 0) { exit 1 } else { exit 0 }
