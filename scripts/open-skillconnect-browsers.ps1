#Requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param()

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'skillconnect-manager.ps1')
$config = Get-DemoConfiguration
$go = Get-Command go.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1
$config.Go = $go.Source
$status = Get-DemoServiceStatus 'Api' $config (Get-DemoSockets) @(Get-DemoProcesses) $null $null
if ($status.Readiness -ne 'Ready') { throw 'Start the verified local SkillConnect gateway before opening the demo profiles.' }

$root = Join-Path $env:LOCALAPPDATA 'SkillConnectDemo'
$browsers = @(
    @{ Employee = 'A'; Profile = 'Chrome'; File = Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe' },
    @{ Employee = 'B'; Profile = 'Edge-Diagnostic'; File = Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Microsoft\Edge\Application\msedge.exe' },
    @{ Employee = 'C'; Profile = 'Brave'; File = Join-Path $env:ProgramFiles 'BraveSoftware\Brave-Browser\Application\brave.exe' }
)
$processes = @(Get-DemoProcesses)
foreach ($browser in $browsers) {
    if (!(Test-Path -LiteralPath $browser.File -PathType Leaf)) { throw "Browser executable missing for Employee $($browser.Employee)." }
    $profile = Join-Path $root $browser.Profile
    $profileArgument = '--user-data-dir="' + $profile + '"'
    $profileRegex = '(?:^|\s)--user-data-dir=(?:"' + [regex]::Escape($profile) + '"|' +
        [regex]::Escape($profile) + ')(?:\s|$)'
    $incompatible = @($processes | Where-Object {
        (Test-DemoPathEqual $_.ExecutablePath $browser.File) -and $_.CommandLine -match $profileRegex -and
        $_.CommandLine -notmatch '(?:^|\s)--type=' -and $_.CommandLine -notmatch '(?:^|\s)--allow-loopback-in-peer-connection(?:\s|$)'
    })
    if ($incompatible.Count) { throw "Close the dedicated $($browser.Profile) window before relaunching with the loopback ICE flag." }
    $browser.ProfilePath = $profile
    $browser.Arguments = "--allow-loopback-in-peer-connection --no-first-run $profileArgument http://127.0.0.1:$($config.ApiPort)/login"
}
foreach ($browser in $browsers) {
    if ($PSCmdlet.ShouldProcess("Employee $($browser.Employee) profile $($browser.ProfilePath)", 'Open synthetic loopback login')) {
        [void][IO.Directory]::CreateDirectory($browser.ProfilePath)
        Invoke-WithDemoEnvironment @{} {
            Start-Process -FilePath $browser.File -ArgumentList $browser.Arguments
        }
    }
}
