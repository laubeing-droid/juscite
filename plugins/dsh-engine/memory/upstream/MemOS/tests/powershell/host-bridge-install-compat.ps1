param([string]$Installer = (Join-Path $PSScriptRoot '..\..\install.ps1'))
$ErrorActionPreference = 'Stop'
$Tokens = $null
$ParseErrors = $null
$Ast = [System.Management.Automation.Language.Parser]::ParseFile(
    (Resolve-Path $Installer), [ref]$Tokens, [ref]$ParseErrors)
if ($ParseErrors.Count) { throw ($ParseErrors | Out-String) }
$Definition = $Ast.Find({ param($Node)
    $Node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
    $Node.Name -eq 'Invoke-HostBridgeGatewayChecked'
}, $true)
Invoke-Expression $Definition.Extent.Text
$Policy = $Ast.Find({ param($Node)
    $Node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
    $Node.Name -eq 'Enable-HostBridgeMemoryPlugin'
}, $true)
if (-not $Policy) { throw 'Missing host policy helper' }
Invoke-Expression $Policy.Extent.Text

# Exercise the real PowerShell helper with a fake native command boundary.
function cmd.exe {
    param([Parameter(ValueFromRemainingArguments = $true)][object[]]$Arguments)
    $Command = [string]$Arguments[-1]
    $script:Calls.Add($Command)
    $global:LASTEXITCODE = 0
    if ($Command -eq 'host_bridge gateway stop --help') {
        if ($script:Modern) { return 'Options: --force  Allow stop from a non-interactive shell' }
        return 'Options: --json'
    }
    if ($Command -eq 'host_bridge config --help') {
        if ($script:Modern) { return 'validate' }
        return 'get set'
    }
    if ($Command -eq 'host_bridge plugins enable --help') {
        $Probe = Get-Content $env:HOST_BRIDGE_CONFIG_PATH -Raw | ConvertFrom-Json
        if ($Probe.plugins.enabled -ne $false) { throw 'Help probe can start plugins' }
        $script:ProbeDir = $env:HOST_BRIDGE_STATE_DIR
        if ($script:Modern) { return '--accept-capabilities' }
        return 'enable <id>'
    }
    if ($Command -eq $script:FailPolicy) { $global:LASTEXITCODE = 19; return 'simulated policy failure' }
    if ($script:Fail) { $global:LASTEXITCODE = 17; return 'simulated service failure' }
    if ($script:Modern -and $Command -eq 'host_bridge gateway stop') {
        $global:LASTEXITCODE = 1
        return 'Re-run with --force from a non-interactive shell'
    }
    return 'Service action completed'
}

foreach ($Modern in @($false, $true)) {
    $script:Modern = $Modern
    $script:Fail = $false
    $script:Calls = New-Object 'System.Collections.Generic.List[string]'
    Invoke-HostBridgeGatewayChecked -Action stop
    $Expected = if ($Modern) { 'host_bridge gateway stop --force' } else { 'host_bridge gateway stop' }
    if ($script:Calls[-1] -ne $Expected) { throw "Wrong stop command: $($script:Calls[-1])" }
    Invoke-HostBridgeGatewayChecked -Action start
    if ($script:Calls[-1] -ne 'host_bridge gateway start') { throw 'Start received stop-only arguments' }
    Write-Output "PASS gateway stop/start (modern=$Modern)"
}
$script:Fail = $true
$Caught = $false
try { Invoke-HostBridgeGatewayChecked -Action start } catch { $Caught = $true }
if (-not $Caught) { throw 'Native service failure was ignored' }
Write-Output 'PASS native failure propagation'

$script:Fail = $false
$OriginalState = $env:HOST_BRIDGE_STATE_DIR
$OriginalConfig = $env:HOST_BRIDGE_CONFIG_PATH
foreach ($Modern in @($false, $true)) {
    $script:Modern = $Modern
    $script:FailPolicy = ''
    $script:Calls.Clear()
    Enable-HostBridgeMemoryPlugin
    $Accepted = $script:Calls.Contains('host_bridge plugins enable memos-local-plugin --accept-capabilities')
    if ($Accepted -ne $Modern) { throw 'Capability consent feature detection failed' }
    if ($env:HOST_BRIDGE_STATE_DIR -ne $OriginalState -or $env:HOST_BRIDGE_CONFIG_PATH -ne $OriginalConfig) { throw 'Host paths not restored' }
    if (Test-Path $script:ProbeDir) { throw 'Temporary help configuration leaked' }
    Write-Output "PASS host policy (modern=$Modern)"
}
$script:Modern = $true
foreach ($Failure in @('host_bridge config validate', 'host_bridge plugins enable memos-local-plugin --accept-capabilities')) {
    $script:FailPolicy = $Failure
    $Caught = $false
    try { Enable-HostBridgeMemoryPlugin } catch { $Caught = $true }
    if (-not $Caught) { throw 'Host policy failure was ignored' }
    if ($env:HOST_BRIDGE_STATE_DIR -ne $OriginalState -or $env:HOST_BRIDGE_CONFIG_PATH -ne $OriginalConfig) { throw 'Host paths not restored after failure' }
    if (Test-Path $script:ProbeDir) { throw 'Temporary help configuration leaked after failure' }
    Write-Output "PASS failure propagation: $Failure"
}
