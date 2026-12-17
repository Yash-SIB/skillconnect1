#Requires -Version 5.1
[CmdletBinding()]
param(
    [string]$EnvironmentFile,
    [switch]$UseEncryptedEnvironment,
    [ValidateRange(5, 300)][int]$TimeoutSeconds = 60,
    [switch]$OpenBrowsers
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'skillconnect-manager.ps1')
$config = Get-DemoConfiguration $EnvironmentFile
Assert-DemoDependencies $config
$credentials = Get-DemoCredentials $config -UseEncryptedEnvironment:$UseEncryptedEnvironment
try { Invoke-DemoStart $config $credentials $TimeoutSeconds }
finally { $credentials.Clear() }
Write-Host "SkillConnect is ready at http://127.0.0.1:$($config.ApiPort)/login."
Write-Host "Manager log is $(Join-Path $config.StateDirectory 'manager.log')."
if ($OpenBrowsers) { & (Join-Path $PSScriptRoot 'open-skillconnect-browsers.ps1') }
