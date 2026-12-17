. (Join-Path $PSScriptRoot 'skillconnect-config.ps1')
. (Join-Path $PSScriptRoot 'skillconnect-processes.ps1')

$script:DemoServices = @('Postgres', 'LiveKit', 'Next', 'Api')
$script:DemoShutdownOrder = @('Api', 'Next', 'LiveKit', 'Postgres')

function Enter-DemoLock {
    param($Config)
    [void][IO.Directory]::CreateDirectory($Config.StateDirectory)
    try {
        [IO.File]::Open((Join-Path $Config.StateDirectory 'manager.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch { throw 'The SkillConnect manager lock is unavailable. Another start or stop may be running.' }
}

function Read-DemoState {
    param($Config)
    $path = Join-Path $Config.StateDirectory 'processes.json'
    $state = @{}
    if (Test-Path -LiteralPath $path -PathType Leaf) {
        try {
            $records = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
            foreach ($record in $records) {
                if (!$record -or $record.Service -notin $script:DemoServices -or $state.ContainsKey($record.Service) -or
                    $record.Nonce -notmatch '\A[a-f0-9]{32}\z') { throw 'Invalid ownership record.' }
                $state[$record.Service] = $record
            }
        } catch { throw 'The process ownership file is invalid. Inspect it before running start or stop.' }
    }
    $state
}

function Save-DemoState {
    param($Config, $State)
    $file = Join-Path $Config.StateDirectory 'processes.json'
    $temporary = Join-Path $Config.StateDirectory ([guid]::NewGuid().ToString('N') + '.tmp')
    try {
        [IO.File]::WriteAllText($temporary, (ConvertTo-Json -InputObject @($State.Values) -Depth 6))
        if ([IO.File]::Exists($file)) { [IO.File]::Replace($temporary, $file, (Join-Path $Config.StateDirectory 'processes.previous.json')) }
        else { [IO.File]::Move($temporary, $file) }
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
}

function Write-DemoLog {
    param($Config, [string]$Message)
    Add-Content -LiteralPath (Join-Path $Config.StateDirectory 'manager.log') -Value "$([DateTimeOffset]::Now.ToString('o')) $Message"
    Write-Host $Message
}

function Update-DemoOwnership {
    param($Config, $Record, $Processes)
    if (!$Record.Root) {
        if ($Record.Service -eq 'Postgres') {
            $found = $Processes | Where-Object {
                (Test-DemoPathEqual $_.ExecutablePath $Config.Postgres) -and
                $_.CommandLine -match "skillconnect\.manager_id=$($Record.Nonce)(?:[\s""]|$)"
            }
        } else {
            $worker = Join-Path $Config.Scripts 'skillconnect-service-host.ps1'
            $found = $Processes | Where-Object {
                (Test-DemoPathEqual $_.ExecutablePath $Config.PowerShell) -and $_.CommandLine -like "*$worker*" -and
                $_.CommandLine -match "(?:^|\s)-Nonce $($Record.Nonce)(?:\s|$)"
            }
        }
        if (@($found | Where-Object ProcessId).Count -gt 1) { throw "Multiple $($Record.Service) ownership markers were found." }
        $Record.Root = Get-DemoIdentity $found
    }
    $owned = @(Get-DemoOwnedProcesses $Record $Processes $Config)
    if ($Record.Root) {
        $Record.Children = @($owned | Where-Object ProcessId -ne $Record.Root.Id | ForEach-Object { Get-DemoIdentity $_ })
    }
    $owned
}

function Invoke-DemoPgCtl {
    param($Config, [string]$Arguments, [int]$TimeoutSeconds)
    # pg_ctl starts a detached server. Piping the native output through PowerShell 5.1
    # can retain the pipe in the new server and keep the caller waiting indefinitely.
    $command = Invoke-WithDemoEnvironment @{} {
        Start-Process -FilePath $Config.PgCtl -ArgumentList $Arguments -WindowStyle Hidden -PassThru
    }
    if (!$command.WaitForExit(($TimeoutSeconds + 5) * 1000)) { throw 'pg_ctl did not exit within its command deadline.' }
    return $command.ExitCode
}

function Start-DemoService {
    param([string]$Service, $Config, $Credentials, $Record, [int]$TimeoutSeconds)
    if ($Service -eq 'Postgres') {
        $options = "-h 127.0.0.1 -p $($Config.PostgresPort) -c skillconnect.manager_id=$($Record.Nonce)"
        $arguments = 'start -D "' + $Config.DataDirectory + '" -l "' + $Config.PostgresLog +
            '" -o "' + $options + '" -w -t ' + $TimeoutSeconds
        if (Invoke-DemoPgCtl $Config $arguments $TimeoutSeconds) {
            throw 'pg_ctl start failed. Inspect the dedicated PostgreSQL log.'
        }
        return
    }

    $environment = @{}
    $directory = $Config.Root
    switch ($Service) {
        LiveKit {
            $executable = $Config.LiveKitExecutable
            $options = '-LiveKitConfig "' + $Config.LiveKitConfig + '"'
            $environment.LIVEKIT_KEYS = "$($Credentials.LIVEKIT_API_KEY): $($Credentials.LIVEKIT_API_SECRET)"
        }
        Next {
            $executable = $Config.Next
            $options = "-Port $($Config.WebPort)"
            $directory = $Config.WebDirectory
        }
        Api {
            $executable = $Config.Go
            $options = ''
            $directory = $Config.ApiDirectory
            $environment = $Credentials.Clone()
            $environment.API_ADDR = "127.0.0.1:$($Config.ApiPort)"
            $environment.MVP_WEB_ADDR = "127.0.0.1:$($Config.WebPort)"
        }
    }
    $worker = Join-Path $Config.Scripts 'skillconnect-service-host.ps1'
    $arguments = '-NoProfile -NonInteractive -File "' + $worker + '" -Service ' + $Service +
        ' -Executable "' + $executable + '" -Nonce ' + $Record.Nonce + ' ' + $options
    $started = Invoke-WithDemoEnvironment $environment {
        Start-Process -FilePath $Config.PowerShell -ArgumentList $arguments -WorkingDirectory $directory -WindowStyle Hidden -PassThru
    }
    return $started
}

function Wait-DemoService {
    param([string]$Service, $Config, $Credentials, $Record, $Started, $State, [int]$TimeoutSeconds)
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $readiness = 'No listener'
    do {
        # Read the listeners first. A child that starts between the queries must not
        # appear as a listener with no corresponding process in the inventory.
        $sockets = Get-DemoSockets
        $processes = @(Get-DemoProcesses)
        $owned = @(Update-DemoOwnership $Config $Record $processes)
        if ($Started -and $Started.HasExited -and !$owned.Count) {
            throw "$Service exited before readiness with code $($Started.ExitCode)."
        }
        # Save observed children before an unexpected worker exit can orphan them.
        if ($owned.Count) { Save-DemoState $Config $State }
        $status = Get-DemoServiceStatus $Service $Config $sockets $processes $Record $Credentials
        $readiness = $status.Readiness
        if ($status.Readiness -eq 'Ready') {
            if ($status.Owner -ne 'Managed') { throw "$Service became ready under an unrelated process." }
            return
        }
        if ($status.ProcessId -and @($processes | Where-Object ProcessId -eq $status.ProcessId).Count -and
            !@($owned | Where-Object ProcessId -eq $status.ProcessId).Count) {
            throw "$Service port became occupied by an unrelated process."
        }
        Start-Sleep -Milliseconds 500
    } while ($timer.Elapsed.TotalSeconds -lt $TimeoutSeconds)
    throw "$Service timed out on its configured loopback port. Last readiness result was $readiness."
}

function Wait-DemoExit {
    param($Config, $Record, [int]$Seconds)
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        if (!@(Get-DemoOwnedProcesses $Record @(Get-DemoProcesses) $Config).Count) { return $true }
        Start-Sleep -Milliseconds 300
    } while ($timer.Elapsed.TotalSeconds -lt $Seconds)
    return $false
}

function Stop-DemoService {
    param([string]$Service, $Config, $Record, [switch]$Force)
    $processes = @(Get-DemoProcesses)
    $owned = @(Update-DemoOwnership $Config $Record $processes)
    if (!$owned.Count) { return $true }
    if ($Service -eq 'Postgres') {
        if ($Config.PostgresPort -eq 5432 -or !(Test-DemoIdentity (Get-DemoPostmaster $Config $processes) $Record.Root)) {
            throw 'Refusing to stop PostgreSQL because the managed postmaster could not be verified.'
        }
        $arguments = 'stop -D "' + $Config.DataDirectory + '" -m fast -w -t 20'
        if (Invoke-DemoPgCtl $Config $arguments 20) { Write-Warning 'pg_ctl reported a shutdown failure.' }
        return (Wait-DemoExit $Config $Record 5)
    }

    $root = $owned | Where-Object { Test-DemoIdentity $_ $Record.Root } | Select-Object -First 1
    if ($root) {
        $scriptPath = Join-Path $Config.Scripts 'skillconnect-console-stop.ps1'
        $ids = $owned.ProcessId -join ','
        $arguments = '-NoProfile -NonInteractive -File "' + $scriptPath + '" -RootProcessId ' +
            $root.ProcessId + ' -RootStarted ' + $Record.Root.Started + ' -VerifiedProcessIds ' + $ids
        $signal = Invoke-WithDemoEnvironment @{} {
            Start-Process -FilePath $Config.PowerShell -ArgumentList $arguments -WindowStyle Hidden -PassThru
        }
        if ($signal.WaitForExit(10000) -and $signal.ExitCode -eq 0 -and (Wait-DemoExit $Config $Record 15)) {
            return $true
        }
    }
    if (!$Force) {
        Write-Warning "$Service could not complete verified graceful shutdown. Use -Force to authorize terminating its recorded processes."
        return $false
    }
    # The verified root comes first to prevent it from starting more children during termination.
    foreach ($process in @(Get-DemoOwnedProcesses $Record @(Get-DemoProcesses) $Config | Sort-Object CreationDate)) {
        $current = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$($process.ProcessId)" -OperationTimeoutSec 5
        if (Test-DemoIdentity $current (Get-DemoIdentity $process)) {
            # A Process object opens a handle, so a reused PID cannot redirect this termination.
            $target = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue
            try {
                if ($target) {
                    $null = $target.Handle
                    if (!$target.HasExited -and [Math]::Abs($target.StartTime.ToUniversalTime().Ticks - $process.CreationDate.ToUniversalTime().Ticks) -le 10) {
                        $target.Kill()
                    }
                }
            } finally { if ($target) { $target.Dispose() } }
        }
    }
    return (Wait-DemoExit $Config $Record 10)
}

function Invoke-DemoStart {
    param($Config, $Credentials, [int]$TimeoutSeconds)
    $lock = Enter-DemoLock $Config
    $launched = @{}
    try {
        $state = Read-DemoState $Config
        $sockets = Get-DemoSockets
        $processes = @(Get-DemoProcesses)
        foreach ($service in $script:DemoServices) {
            if ($state[$service]) { $null = Update-DemoOwnership $Config $state[$service] $processes }
            $status = Get-DemoServiceStatus $service $Config $sockets $processes $state[$service] $Credentials
            if ($status.Readiness -notin @('Ready', 'Stopped')) {
                throw "$service preflight failed on port $($status.Tcp). $($status.Readiness)."
            }
        }
        foreach ($service in $script:DemoServices) {
            $status = Get-DemoServiceStatus $service $Config (Get-DemoSockets) @(Get-DemoProcesses) $state[$service] $Credentials
            if ($status.Readiness -eq 'Ready') {
                Write-DemoLog $Config "$service already ready ($($status.Owner), PID $($status.ProcessId))."
                continue
            }
            if ($status.Readiness -ne 'Stopped') { throw "$service is no longer clear to start. $($status.Readiness)." }

            $record = @{ Service = $service; Nonce = [guid]::NewGuid().ToString('N'); Root = $null; Children = @() }
            $state[$service] = $record
            $launched[$service] = $record
            Save-DemoState $Config $state
            Write-DemoLog $Config "Starting $service on 127.0.0.1:$($status.Tcp)."
            $started = Start-DemoService $service $Config $Credentials $record $TimeoutSeconds
            Wait-DemoService $service $Config $Credentials $record $started $state $TimeoutSeconds
            Write-DemoLog $Config "$service ready (managed)."
        }
        Save-DemoState $Config $state
    } catch {
        Write-DemoLog $Config "Startup stopped. $($_.Exception.Message)"
        foreach ($service in $script:DemoShutdownOrder) {
            if (!$launched.ContainsKey($service)) { continue }
            try {
                if (Stop-DemoService $service $Config $launched[$service]) {
                    $state.Remove($service)
                    Write-DemoLog $Config "Rolled back $service started by this invocation."
                }
            } catch { Write-Warning "Could not verify cleanup of $service. Its ownership record was retained." }
        }
        if ($null -ne $state) { Save-DemoState $Config $state }
        throw
    } finally { $lock.Dispose() }
}
