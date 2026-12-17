$script:DemoCredentialNames = @(
    'DATABASE_URL', 'SKILLCONNECT_MVP_ENABLED', 'SKILLCONNECT_LOCAL_MEDIA_DEMO',
    'LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET',
    'MVP_EMPLOYEE_A_KEY_HASH', 'MVP_EMPLOYEE_B_KEY_HASH', 'MVP_EMPLOYEE_C_KEY_HASH'
)

function Get-DemoConfiguration {
    param([string]$EnvironmentFile)

    $repository = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $digest = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($repository.ToLowerInvariant())))
        $instance = $digest.Replace('-', '').Substring(0, 16)
    } finally { $sha.Dispose() }
    if (!$EnvironmentFile) {
        $EnvironmentFile = Join-Path $env:USERPROFILE 'Desktop\SkillConnect_Backup_2026-12-16\skillconnect-env-encrypted.xml'
    }
    $postgres = Join-Path $env:ProgramFiles 'PostgreSQL\18\bin'
    @{
        Root = $repository
        Scripts = $PSScriptRoot
        StateDirectory = Join-Path $env:LOCALAPPDATA "SkillConnectDemo\manager\$instance"
        EnvironmentFile = $EnvironmentFile
        DataDirectory = Join-Path $env:USERPROFILE 'skillconnect-postgres-permanent'
        PostgresLog = Join-Path $env:USERPROFILE 'skillconnect-postgres-permanent.log'
        Postgres = Join-Path $postgres 'postgres.exe'
        PgCtl = Join-Path $postgres 'pg_ctl.exe'
        PgIsReady = Join-Path $postgres 'pg_isready.exe'
        Psql = Join-Path $postgres 'psql.exe'
        Database = 'skillconnect_mvp'
        DatabaseRole = 'skillconnect_mvp_app'
        PostgresPort = 55457
        LiveKitExecutable = 'C:\tools\livekit\livekit-server.exe'
        LiveKitConfig = Join-Path $repository 'infra\livekit-local.yaml'
        LiveKitPort = 7880
        MediaPort = 7882
        WebPort = 3000
        ApiPort = 8080
        WebDirectory = Join-Path $repository 'apps\web'
        ApiDirectory = Join-Path $repository 'apps\api'
        Next = Join-Path $repository 'apps\web\node_modules\.bin\next.cmd'
        PowerShell = Join-Path $PSHOME 'powershell.exe'
    }
}

function Assert-DemoDependencies {
    param($Config)
    foreach ($name in 'Postgres', 'PgCtl', 'PgIsReady', 'Psql', 'LiveKitExecutable', 'LiveKitConfig', 'Next', 'PowerShell') {
        if (!(Test-Path -LiteralPath $Config[$name] -PathType Leaf)) {
            throw "Missing dependency $name at $($Config[$name])."
        }
    }
    foreach ($name in 'go.exe', 'node.exe', 'Get-NetTCPConnection', 'Get-NetUDPEndpoint', 'Get-CimInstance') {
        if (!(Get-Command $name -ErrorAction SilentlyContinue)) { throw "Missing dependency $name." }
    }
    $Config.Go = (Get-Command go.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    $Config.Node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source

    $versionFile = Join-Path $Config.DataDirectory 'PG_VERSION'
    if ($Config.PostgresPort -eq 5432 -or !(Test-Path -LiteralPath $versionFile -PathType Leaf) -or
        (Get-Content -LiteralPath $versionFile -Raw).Trim() -ne '18' -or
        !(Test-Path -LiteralPath (Join-Path $Config.DataDirectory 'global\pg_control') -PathType Leaf)) {
        throw 'The dedicated PostgreSQL 18 data directory could not be verified.'
    }
    # Validate the supported demo configuration, including the absence of extra listeners.
    # Compare non-comment YAML lines in order so nested and duplicate keys cannot override a bind.
    $actual = @(Get-Content -LiteralPath $Config.LiveKitConfig | ForEach-Object {
        ($_ -split '#', 2)[0].TrimEnd()
    } | Where-Object { $_ })
    $expected = @(
        "port: $($Config.LiveKitPort)", 'bind_addresses: [127.0.0.1]', 'rtc:',
        '  node_ip: 127.0.0.1', '  tcp_port: 0', "  udp_port: $($Config.MediaPort)",
        '  enable_loopback_candidate: true', '  ips:', '    includes: [127.0.0.1/32]',
        'logging:', '  level: info', 'room:', '  auto_create: false'
    )
    if (($actual -join "|") -cne ($expected -join "|")) {
        throw 'LiveKit configuration differs from the supported loopback demo configuration.'
    }
}

function Get-DemoDatabaseCredential {
    param([string]$Value, $Config)
    $uri = $null
    if (![uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$uri) -or
        $uri.Scheme -notin @('postgresql', 'postgres') -or
        $uri.Host -ne '127.0.0.1' -or $uri.Port -ne $Config.PostgresPort -or
        $uri.AbsolutePath -cne "/$($Config.Database)" -or $uri.Fragment -or
        $uri.Query -cne '?sslmode=disable') {
        throw 'DATABASE_URL must identify the dedicated loopback database with sslmode=disable and no additional options.'
    }
    $parts = $uri.UserInfo -split ':', 2
    if ($parts.Count -ne 2 -or [uri]::UnescapeDataString($parts[0]) -cne $Config.DatabaseRole) {
        throw 'DATABASE_URL must use the dedicated application role and password.'
    }
    $password = [uri]::UnescapeDataString($parts[1])
    if ([string]::IsNullOrWhiteSpace($password) -or $password -match '[\x00\r\n]') {
        throw 'DATABASE_URL has an invalid password field.'
    }
    $password
}

function Assert-DemoCredentials {
    param($Values, $Config)
    $missing = @($script:DemoCredentialNames | Where-Object { [string]::IsNullOrWhiteSpace($Values[$_]) })
    if ($missing.Count) { throw "Missing required configuration $($missing -join ', ')." }
    $null = Get-DemoDatabaseCredential $Values.DATABASE_URL $Config
    if ($Values.SKILLCONNECT_MVP_ENABLED -cne 'true' -or $Values.SKILLCONNECT_LOCAL_MEDIA_DEMO -cne 'true') {
        throw 'The two synthetic demo opt-in variables must be true.'
    }
    if ($Values.LIVEKIT_URL -cne "ws://127.0.0.1:$($Config.LiveKitPort)" -or
        $Values.LIVEKIT_API_KEY -notmatch '^[A-Za-z0-9_-]+$' -or
        $Values.LIVEKIT_API_SECRET.Length -lt 32 -or $Values.LIVEKIT_API_SECRET -match '\s|[\x00-\x1f]') {
        throw 'LiveKit URL or credential format is invalid for the loopback demo.'
    }
    $hashes = @($Values.MVP_EMPLOYEE_A_KEY_HASH, $Values.MVP_EMPLOYEE_B_KEY_HASH, $Values.MVP_EMPLOYEE_C_KEY_HASH)
    if (@($hashes | Where-Object { $_ -notmatch '\A[0-9a-fA-F]{64}\z' }).Count -or
        @($hashes | Sort-Object -Unique).Count -ne 3) {
        throw 'The three employee key hashes must be valid and distinct.'
    }
}

function Get-DemoCredentials {
    param($Config, [switch]$UseEncryptedEnvironment)
    $current = @{}
    foreach ($name in $script:DemoCredentialNames) {
        $current[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    }
    if (!$UseEncryptedEnvironment -and !@($current.Values | Where-Object { [string]::IsNullOrWhiteSpace($_) }).Count) {
        Assert-DemoCredentials $current $Config
        return $current
    }

    if (!(Test-Path -LiteralPath $Config.EnvironmentFile -PathType Leaf)) {
        throw "Encrypted environment file not found at $($Config.EnvironmentFile)."
    }
    try { $backup = Import-Clixml -LiteralPath $Config.EnvironmentFile -ErrorAction Stop }
    catch { throw 'Could not import the encrypted environment file.' }
    if ($backup -isnot [System.Collections.IDictionary]) { throw 'The encrypted environment file must contain a hashtable.' }
    $restored = @{}
    foreach ($name in $script:DemoCredentialNames) {
        if (!$backup.Contains($name) -or !$backup[$name]) { continue }
        $secure = $null
        try {
            $secure = if ($backup[$name] -is [Security.SecureString]) { $backup[$name] } else {
                ConvertTo-SecureString -String $backup[$name] -ErrorAction Stop
            }
            $buffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
            try { $restored[$name] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($buffer) }
            finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($buffer) }
        } catch { throw "Could not decrypt $name. Use the original Windows account and machine." }
        finally { if ($secure) { $secure.Dispose() } }
        if (!$UseEncryptedEnvironment -and $current[$name] -and $current[$name] -cne $restored[$name]) {
            throw "The existing process setting $name conflicts with the encrypted backup. Explicitly select -UseEncryptedEnvironment to use the backup for child processes."
        }
    }
    Assert-DemoCredentials $restored $Config
    return $restored
}

function Invoke-WithDemoEnvironment {
    param([hashtable]$ChildEnvironment, [scriptblock]$Action)
    $names = @($script:DemoCredentialNames + @('LIVEKIT_KEYS', 'API_ADDR', 'MVP_WEB_ADDR',
        'SKILLCONNECT_MVP_RBAC_TEST') + @(Get-ChildItem Env:PG*, Env:LIVEKIT_* | ForEach-Object { $_.Name }) +
        @($ChildEnvironment.Keys) | Sort-Object -Unique)
    $saved = @{}
    try {
        foreach ($name in $names) {
            $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
            [Environment]::SetEnvironmentVariable($name, $ChildEnvironment[$name], 'Process')
        }
        & $Action
    } finally {
        foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
    }
}
