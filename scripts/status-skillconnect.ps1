#Requires -Version 5.1
[CmdletBinding()]
param([string]$EnvironmentFile, [switch]$UseEncryptedEnvironment)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'skillconnect-manager.ps1')
$config = Get-DemoConfiguration $EnvironmentFile
$credentials = $null
try { $credentials = Get-DemoCredentials $config -UseEncryptedEnvironment:$UseEncryptedEnvironment }
catch { Write-Warning $_.Exception.Message }
foreach ($name in 'Go', 'Node') {
    $command = Get-Command "$name.exe" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { $config[$name] = $command.Source }
    else { Write-Warning "Missing dependency $name." }
}
try {
    $state = Read-DemoState $config
    $sockets = Get-DemoSockets
    $processes = @(Get-DemoProcesses)
    $results = foreach ($service in $script:DemoServices) {
        try { Get-DemoServiceStatus $service $config $sockets $processes $state[$service] $credentials }
        catch { Write-Warning "$service identity check failed. $($_.Exception.Message)" }
    }
    $results | Format-Table Service, Tcp, Udp, Listening, MediaBound, Identity, Owner, Readiness, ProcessId, Image -AutoSize
    Write-Host "PostgreSQL cluster $($config.DataDirectory)."
    Write-Host "API health check http://127.0.0.1:$($config.ApiPort)/health requires HTTP 200 and status ok."
} finally { if ($credentials) { $credentials.Clear() } }
