function Test-DemoPathEqual {
    param([string]$Left, [string]$Right)
    $Left -and $Right -and $Left.Replace('/', '\').TrimEnd('\') -ieq $Right.Replace('/', '\').TrimEnd('\')
}

function Get-DemoProcesses {
    Get-CimInstance -ClassName Win32_Process -OperationTimeoutSec 5 -ErrorAction Stop
}

function Get-DemoIdentity {
    param($Process)
    if ($Process -and $Process.CreationDate) {
        @{ Id = [int]$Process.ProcessId; Started = $Process.CreationDate.ToUniversalTime().Ticks.ToString() }
    }
}

function Test-DemoIdentity {
    param($Process, $Identity)
    $actual = Get-DemoIdentity $Process
    $actual -and $Identity -and $actual.Id -eq $Identity.Id -and $actual.Started -ceq $Identity.Started
}

function Get-DemoOwnedProcesses {
    param($Record, $Processes, $Config)
    if (!$Record) { return }
    $root = $Processes | Where-Object { Test-DemoIdentity $_ $Record.Root } | Select-Object -First 1
    $selected = @{}
    if ($root) {
        if ($Record.Nonce -notmatch '\A[a-f0-9]{32}\z') { throw 'Invalid ownership record.' }
        if ($Record.Service -eq 'Postgres') {
            $verified = (Test-DemoPathEqual $root.ExecutablePath $Config.Postgres) -and
                $root.CommandLine -match "skillconnect\.manager_id=$($Record.Nonce)(?:[\s""]|$)"
        } else {
            $worker = Join-Path $Config.Scripts 'skillconnect-service-host.ps1'
            $verified = (Test-DemoPathEqual $root.ExecutablePath $Config.PowerShell) -and
                $root.CommandLine -like "*$worker*" -and $root.CommandLine -match "(?:^|\s)-Nonce $($Record.Nonce)(?:\s|$)"
        }
        if ($verified) {
            $selected[[int]$root.ProcessId] = $root
        } else {
            # CIM can keep an exiting process row after its command line has disappeared.
            $current = Get-Process -Id $root.ProcessId -ErrorAction SilentlyContinue
            try {
                if ($current -and !$current.HasExited) { throw "The recorded $($Record.Service) process could not be verified." }
            } finally { if ($current) { $current.Dispose() } }
        }
    }
    foreach ($identity in $Record.Children) {
        foreach ($process in $Processes) {
            if (Test-DemoIdentity $process $identity) { $selected[[int]$process.ProcessId] = $process }
        }
    }
    do {
        $previousCount = $selected.Count
        foreach ($process in $Processes) {
            $parent = $selected[[int]$process.ParentProcessId]
            if ($parent -and $process.CreationDate -ge $parent.CreationDate) {
                $selected[[int]$process.ProcessId] = $process
            }
        }
    } while ($selected.Count -gt $previousCount)
    $selected.Values
}

function Get-DemoSockets {
    $tcp = @(Get-NetTCPConnection -State Listen -ErrorAction Stop)
    $udp = @(Get-NetUDPEndpoint -ErrorAction Stop)
    @{ Tcp = $tcp; Udp = $udp }
}

function Get-DemoPostmaster {
    param($Config, $Processes)
    $file = Join-Path $Config.DataDirectory 'postmaster.pid'
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { return }
    $lines = @(Get-Content -LiteralPath $file -TotalCount 4 -ErrorAction Stop)
    $postmasterId = 0
    $epoch = 0L
    if ($lines.Count -lt 4 -or ![int]::TryParse($lines[0], [ref]$postmasterId) -or $postmasterId -le 0 -or
        ![long]::TryParse($lines[2], [ref]$epoch)) { throw 'The dedicated postmaster.pid is incomplete or invalid.' }
    if (!(Test-DemoPathEqual $lines[1] $Config.DataDirectory)) { throw 'The postmaster data directory differs from the dedicated cluster.' }
    $process = $Processes | Where-Object ProcessId -eq $postmasterId | Select-Object -First 1
    if (!$process) { throw 'The dedicated cluster has a stale PID file. Inspect it with pg_ctl status.' }
    $started = [DateTimeOffset]$process.CreationDate
    if (!(Test-DemoPathEqual $process.ExecutablePath $Config.Postgres) -or
        [Math]::Abs($started.ToUnixTimeSeconds() - $epoch) -gt 15 -or $lines[3] -ne $Config.PostgresPort) {
        throw 'The process or port in the dedicated postmaster.pid could not be verified.'
    }
    $process
}

function Test-DemoHttp {
    param([int]$Port, [string]$Path, [string]$Expected)
    $response = $null
    try {
        $request = [Net.HttpWebRequest]::Create("http://127.0.0.1:$Port$Path")
        $request.Proxy = $null
        $request.AllowAutoRedirect = $false
        $request.Timeout = 1500
        $request.ReadWriteTimeout = 1500
        $response = $request.GetResponse()
        if ([int]$response.StatusCode -ne 200) { return $false }
        if (!$Expected) { return $true }
        $reader = [IO.StreamReader]::new($response.GetResponseStream())
        try {
            $buffer = New-Object char[] 128
            $read = $reader.ReadBlock($buffer, 0, $buffer.Length)
            if (!$read -or $read -ge $buffer.Length) { return $false }
            $body = (-join $buffer[0..($read - 1)]).Trim()
            if ($Expected -eq 'health') { return (ConvertFrom-Json -InputObject $body -ErrorAction Stop).status -ceq 'ok' }
            return $body -ceq $Expected
        } finally { $reader.Dispose() }
    } catch {
        if ($_.Exception.Response) { $_.Exception.Response.Dispose() }
        return $false
    } finally { if ($response) { $response.Dispose() } }
}

function Test-DemoDatabase {
    param($Config, $Credentials)
    $password = Get-DemoDatabaseCredential $Credentials.DATABASE_URL $Config
    Invoke-WithDemoEnvironment @{ PGPASSWORD = $password; PGSSLMODE = 'disable'; PGCONNECT_TIMEOUT = '2'; PGOPTIONS = '-c statement_timeout=2000 -c default_transaction_read_only=on' } {
        $ErrorActionPreference = 'Continue'
        $arguments = @('-h', '127.0.0.1', '-p', $Config.PostgresPort, '-d', $Config.Database, '-U', $Config.DatabaseRole)
        & $Config.PgIsReady @arguments -t 2 *> $null
        if ($LASTEXITCODE) { return $false }
        $probe = & $Config.Psql @arguments -w -X -A -t -v ON_ERROR_STOP=1 -c "select concat_ws('|',current_database(),session_user,host(inet_server_addr()),inet_server_port())" 2>$null
        return ($LASTEXITCODE -eq 0 -and $probe -ceq "$($Config.Database)|$($Config.DatabaseRole)|127.0.0.1|$($Config.PostgresPort)")
    }
}

function Get-DemoServiceStatus {
    param([string]$Service, $Config, $Sockets, $Processes, $Record, $Credentials)
    $port = if ($Service -eq 'Next') { $Config.WebPort } else { $Config["$($Service)Port"] }
    $listeners = @($Sockets.Tcp | Where-Object LocalPort -eq $port)
    $media = @($Sockets.Udp | Where-Object { $Service -eq 'LiveKit' -and $_.LocalPort -eq $Config.MediaPort })
    $owned = @(Get-DemoOwnedProcesses $Record $Processes $Config)
    $status = [ordered]@{
        Service = $Service; Tcp = $port; Udp = $(if ($Service -eq 'LiveKit') { $Config.MediaPort })
        Listening = [bool]$listeners.Count; MediaBound = [bool]$media.Count
        Identity = 'Absent'; Owner = 'None'; Readiness = 'Stopped'; ProcessId = $null; Image = $null
    }
    $postmaster = if ($Service -eq 'Postgres') { Get-DemoPostmaster $Config $Processes }
    if (!$listeners.Count -and !$media.Count) {
        if ($owned.Count -or $postmaster) {
            $status.Identity = 'Verified'; $status.Readiness = 'Starting or stopping'
            $status.Owner = if ($owned.Count) { 'Managed' } else { 'External' }
        }
        return [pscustomobject]$status
    }
    $status.Identity = 'Unverified'; $status.Owner = 'Unknown'; $status.Readiness = 'Port conflict'
    if ($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1') { return [pscustomobject]$status }
    $status.ProcessId = [int]$listeners[0].OwningProcess
    $process = $Processes | Where-Object ProcessId -eq $status.ProcessId | Select-Object -First 1
    if (!$process -or !$process.ExecutablePath) { return [pscustomobject]$status }
    $status.Image = $process.Name

    $verified = switch ($Service) {
        Postgres { $postmaster -and $postmaster.ProcessId -eq $process.ProcessId }
        LiveKit {
            if (!$process.CommandLine) { break }
            $configPath = $Config.LiveKitConfig.Replace('\', '/')
            (Test-DemoPathEqual $process.ExecutablePath $Config.LiveKitExecutable) -and
                $process.CommandLine.Replace('\', '/') -match ('(?:^|\s)--config\s+"?' + [regex]::Escape($configPath) + '"?(?:\s|$)') -and
                $media.Count -eq 1 -and $media[0].LocalAddress -eq '127.0.0.1' -and $media[0].OwningProcess -eq $status.ProcessId
        }
        Next {
            if (!$process.CommandLine) { break }
            $nextPath = (Join-Path $Config.WebDirectory 'node_modules\next\dist').Replace('\', '/')
            (Test-DemoPathEqual $process.ExecutablePath $Config.Node) -and $process.CommandLine.Replace('\', '/') -like "*$nextPath/*"
        }
        Api {
            if ($Config.Go -and $process.Name -eq 'server.exe') {
                $ErrorActionPreference = 'Continue'
                $metadata = & $Config.Go version -m $process.ExecutablePath 2>$null
                ($metadata -match '^\s*path\s+skillconnect/api/cmd/server\s*$') -and
                    ($metadata -match '^\s*build\s+-tags=skillconnect_local_media_demo\s*$')
            } else { $false }
        }
    }
    if (!$verified -or @($Sockets.Tcp + $Sockets.Udp | Where-Object {
        $_.OwningProcess -eq $status.ProcessId -and $_.LocalAddress -notin @('127.0.0.1', '::1')
    }).Count) { return [pscustomobject]$status }
    $status.Identity = 'Verified'
    $status.Owner = if (@($owned | Where-Object ProcessId -eq $status.ProcessId).Count) { 'Managed' } else { 'External' }
    $status.Readiness = switch ($Service) {
        Postgres {
            if (!$Credentials) { 'Credentials unavailable' } elseif (Test-DemoDatabase $Config $Credentials) { 'Ready' } else { 'Database check failed' }
        }
        LiveKit { if (Test-DemoHttp $port '/' 'OK') { 'Ready' } else { 'Signaling check failed' } }
        Next { if (Test-DemoHttp $port '/login') { 'Ready' } else { 'HTTP check failed' } }
        Api { if (Test-DemoHttp $port '/health' 'health') { 'Ready' } else { 'Health check failed' } }
    }
    [pscustomobject]$status
}
