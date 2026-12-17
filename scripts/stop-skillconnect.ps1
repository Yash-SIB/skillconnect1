#Requires -Version 5.1
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'Medium')]
param([switch]$Force)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'skillconnect-manager.ps1')
$config = Get-DemoConfiguration
Write-Warning 'End active calls and meetings before shutting down the local demo.'
$lock = if (!$WhatIfPreference) { Enter-DemoLock $config }
$failed = @()
try {
    $state = Read-DemoState $config
    foreach ($service in $script:DemoShutdownOrder) {
        if (!$state.ContainsKey($service)) {
            Write-Host "$service has no managed process record."
            continue
        }
        $action = if ($Force) { 'Gracefully stop, then terminate verified processes if needed' } else { 'Gracefully stop verified processes' }
        if (!$PSCmdlet.ShouldProcess($service, $action)) { continue }
        try {
            if (Stop-DemoService $service $config $state[$service] -Force:$Force) {
                $state.Remove($service)
                Write-DemoLog $config "$service has no remaining verified managed processes."
            } else { $failed += $service }
        } catch {
            Write-Warning $_.Exception.Message
            $failed += $service
        } finally { Save-DemoState $config $state }
    }
    $sockets = Get-DemoSockets
    $ports = @($config.PostgresPort, $config.LiveKitPort, $config.WebPort, $config.ApiPort)
    foreach ($socket in @($sockets.Tcp | Where-Object LocalPort -In $ports) + @($sockets.Udp | Where-Object LocalPort -eq $config.MediaPort)) {
        Write-Host "Port $($socket.LocalPort) still has a binding owned by PID $($socket.OwningProcess)."
    }
} finally { if ($lock) { $lock.Dispose() } }
if ($failed.Count) { throw "Shutdown remains incomplete for $($failed -join ', ')." }
