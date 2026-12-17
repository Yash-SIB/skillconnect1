#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\skillconnect-manager.ps1')

function Assert-Equal($Actual, $Expected, [string]$Label) {
    if ($Actual -cne $Expected) { throw "Failed $Label." }
    Write-Host "Passed $Label."
}
function Assert-Throws([scriptblock]$Action, [string]$Pattern, [string]$Label) {
    try { $null = & $Action } catch {
        if ($_.Exception.Message -notmatch $Pattern) { throw "Unexpected error in $Label. $($_.Exception.Message)" }
        Write-Host "Passed $Label."
        return
    }
    throw "Expected a failure in $Label."
}

$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('skillconnect-manager-tests-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($testRoot)
$config = Get-DemoConfiguration
$config.StateDirectory = $testRoot
$config.EnvironmentFile = Join-Path $testRoot 'fixture.xml'
$sentinel = 'disposable-test-sentinel'
$values = @{
    DATABASE_URL = "postgresql://skillconnect_mvp_app:$sentinel@127.0.0.1:55457/skillconnect_mvp?sslmode=disable"
    SKILLCONNECT_MVP_ENABLED = 'true'
    SKILLCONNECT_LOCAL_MEDIA_DEMO = 'true'
    LIVEKIT_URL = 'ws://127.0.0.1:7880'
    LIVEKIT_API_KEY = 'fixture_key'
    LIVEKIT_API_SECRET = "$sentinel-fixture-only"
    MVP_EMPLOYEE_A_KEY_HASH = ('a' * 64)
    MVP_EMPLOYEE_B_KEY_HASH = ('b' * 64)
    MVP_EMPLOYEE_C_KEY_HASH = ('c' * 64)
}
$backup = @{}
foreach ($key in $values.Keys) {
    $secure = ConvertTo-SecureString -String $values[$key] -AsPlainText -Force
    try { $backup[$key] = ConvertFrom-SecureString -SecureString $secure }
    finally { $secure.Dispose() }
}

Invoke-WithDemoEnvironment @{} {
    Assert-Throws { Get-DemoCredentials $config } 'not found' 'missing encrypted file'
    $backup | Export-Clixml -LiteralPath $config.EnvironmentFile
    $restored = Get-DemoCredentials $config -UseEncryptedEnvironment
    Assert-Equal ($restored.DATABASE_URL -ceq $values.DATABASE_URL) $true 'DPAPI backup recovery'
    Assert-Equal ([bool]$env:DATABASE_URL) $false 'backup recovery stays out of the parent environment'

    $incomplete = $backup.Clone()
    $incomplete.Remove('LIVEKIT_API_SECRET')
    $incomplete | Export-Clixml -LiteralPath $config.EnvironmentFile
    Assert-Throws { Get-DemoCredentials $config -UseEncryptedEnvironment } 'Missing required configuration LIVEKIT_API_SECRET' 'missing required credential'
    $backup | Export-Clixml -LiteralPath $config.EnvironmentFile

    $wrong = $values.Clone()
    $wrong.DATABASE_URL = $wrong.DATABASE_URL.Replace(':55457/', ':5432/')
    Assert-Throws { Assert-DemoCredentials $wrong $config } 'dedicated loopback database' 'wrong database port'
    $wrong.DATABASE_URL = $values.DATABASE_URL + '&host=elsewhere'
    Assert-Throws { Assert-DemoCredentials $wrong $config } 'no additional options' 'database target override'
    $missingDependency = $config.Clone()
    $missingDependency.Next = Join-Path $testRoot 'absent-next.cmd'
    Assert-Throws { Assert-DemoDependencies $missingDependency } 'Missing dependency Next' 'missing dependency detection'
}

Invoke-WithDemoEnvironment $values {
    $missingFile = $config.Clone()
    $missingFile.EnvironmentFile = Join-Path $testRoot 'absent.xml'
    Assert-Equal ((Get-DemoCredentials $missingFile).LIVEKIT_API_KEY -ceq $values.LIVEKIT_API_KEY) $true 'complete process configuration takes precedence'
    Invoke-WithDemoEnvironment @{} {
        Assert-Equal ([bool]$env:LIVEKIT_API_SECRET) $false 'unrelated child environment excludes credentials'
    }
    Assert-Equal ($env:LIVEKIT_API_SECRET -ceq $values.LIVEKIT_API_SECRET) $true 'child scope restores the caller environment'
}
Invoke-WithDemoEnvironment @{ LIVEKIT_API_KEY = 'a_different_fixture_key' } {
    Assert-Throws { Get-DemoCredentials $config } 'conflicts' 'partial environment conflict'
    Assert-Equal ((Get-DemoCredentials $config -UseEncryptedEnvironment).LIVEKIT_API_KEY -ceq $values.LIVEKIT_API_KEY) $true 'explicit encrypted selection'
}

$socket = [pscustomobject]@{ LocalPort = 3000; LocalAddress = '127.0.0.1'; OwningProcess = 987 }
$unrelated = [pscustomobject]@{
    ProcessId = 987; ExecutablePath = 'C:\unrelated\service.exe'; CommandLine = 'unrelated'
}
$probe = Get-DemoServiceStatus Next $config @{ Tcp = @($socket); Udp = @() } @($unrelated) $null $null
Assert-Equal $probe.Listening $true 'unrelated listener is detected'
Assert-Equal $probe.Identity 'Unverified' 'listener and verified process are distinct'
Assert-Equal $probe.Readiness 'Port conflict' 'unrelated listener fails closed'

$original = [pscustomobject]@{ ProcessId = 22; CreationDate = [datetime]::UtcNow }
$replacement = [pscustomobject]@{ ProcessId = 22; CreationDate = [datetime]::UtcNow.AddMinutes(1) }
Assert-Equal (Test-DemoIdentity $replacement (Get-DemoIdentity $original)) $false 'reused PID is not accepted as a tracked process'

# Replace service operations to exercise startup order, idempotence, preflight and rollback without
# touching the real services. Ownership state and locking still use the production implementation.
$script:trace = New-Object 'Collections.Generic.List[string]'
$script:services = @{ Postgres = 'Stopped'; LiveKit = 'Stopped'; Next = 'Stopped'; Api = 'Stopped' }
$script:failService = ''
function Get-DemoProcesses { @() }
function Get-DemoSockets { @{ Tcp = @(); Udp = @() } }
function Get-DemoServiceStatus($Service, $Config, $Sockets, $Processes, $Record, $Credentials) {
    [pscustomobject]@{ Tcp = 1; Owner = $(if ($Record) { 'Managed' } else { 'External' }); Readiness = $script:services[$Service] }
}
function Start-DemoService($Service, $Config, $Credentials, $Record, $TimeoutSeconds) {
    $script:trace.Add("start $Service")
    if ($Service -eq $script:failService) { throw 'Synthetic startup failure' }
    $script:services[$Service] = 'Ready'
}
function Wait-DemoService {}
function Stop-DemoService($Service, $Config, $Record) {
    $script:trace.Add("stop $Service")
    $script:services[$Service] = 'Stopped'
    return $true
}

Invoke-DemoStart $config $values 5
Assert-Equal ($script:trace -join ',') 'start Postgres,start LiveKit,start Next,start Api' 'cold-start dependency order'
Invoke-DemoStart $config $values 5
Assert-Equal $script:trace.Count 4 'repeated startup avoids duplicates'
$state = Read-DemoState $config
Assert-Equal $state.Count 4 'ownership survives state reload'
$held = Enter-DemoLock $config
try { Assert-Throws { Enter-DemoLock $config } 'lock is unavailable' 'exclusive manager lock' }
finally { $held.Dispose() }

$state.Clear()
Save-DemoState $config $state
Assert-Equal (Read-DemoState $config).Count 0 'empty ownership state reloads'
$script:trace.Clear()
$script:services = @{ Postgres = 'Ready'; LiveKit = 'Stopped'; Next = 'Port conflict'; Api = 'Stopped' }
Assert-Throws { Invoke-DemoStart $config $values 5 } 'Next preflight failed' 'all ports validated before startup'
Assert-Equal $script:trace.Count 0 'conflict leaves pre-existing services alone'

$script:services.Next = 'Stopped'
$script:failService = 'Next'
Assert-Throws { Invoke-DemoStart $config $values 5 } 'Synthetic startup failure' 'startup failure is reported'
Assert-Equal ($script:trace -join ',') 'start LiveKit,start Next,stop Next,stop LiveKit' 'rollback is scoped to this invocation'
Assert-Equal $script:services.Postgres 'Ready' 'external PostgreSQL survives rollback'
Assert-Equal (@(Get-ChildItem -LiteralPath $testRoot -File | Select-String -SimpleMatch $sentinel).Count) 0 'logs, ownership and encrypted fixtures contain no plaintext sentinel'
Write-Host 'SkillConnect manager tests passed.'
