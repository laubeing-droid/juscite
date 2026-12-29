$ErrorActionPreference = 'Stop'
$repo = (Get-Location).Path
$lock = Get-Content -Raw -Encoding UTF8 tools/stack-lock.json | ConvertFrom-Json
$asarSrc = Join-Path $repo 'packaging\out\asar-src'
$appRes = Join-Path $repo 'packaging\out\app-dir\resources'
$b0r2 = Join-Path $repo 'packaging\out\b0r2-assets'
New-Item -ItemType Directory -Force -Path $asarSrc, $appRes, $b0r2, (Join-Path $repo 'packaging\out\dist') | Out-Null
$pkg = [ordered]@{ name = 'juscite'; version = [string]$lock.product.deliveredPackage; private = $true; author = 'laubeing-droid'; main = './out/main/index.js'; dependencies = @{} }
($pkg | ConvertTo-Json -Depth 4) | Set-Content -Encoding UTF8 (Join-Path $asarSrc 'package.json')
$tray = Join-Path $b0r2 'juscite-mark-bw-1024.png'
if (-not (Test-Path -LiteralPath $tray)) { Copy-Item -LiteralPath (Join-Path $repo 'shell-source\src\asset\img\juscite.png') -Destination $tray -Force }
$yml = Join-Path $appRes 'app-update.yml'
if (-not (Test-Path -LiteralPath $yml)) {
  Copy-Item -LiteralPath (Join-Path $repo 'packaging\assets-src\app-update.yml') -Destination $yml -Force
}
$rtNm = Join-Path $repo 'runtime\node_modules'
$faceNm = Join-Path $asarSrc 'juscite\node_modules'
& robocopy.exe $rtNm $faceNm /MIR /COPY:DAT /DCOPY:DAT /R:2 /W:2 /NFL /NDL /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy runtime/node_modules failed: exit $LASTEXITCODE" }
$global:LASTEXITCODE = 0
Write-Host 'cold packaging tree bootstrapped (face node_modules seeded from runtime/node_modules)'
