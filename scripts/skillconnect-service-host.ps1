param(
    [Parameter(Mandatory)][ValidateSet('LiveKit', 'Next', 'Api')][string]$Service,
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$Nonce,
    [int]$Port,
    [string]$LiveKitConfig
)

# Keep native output out of persistent logs. It can include credential or session data.
switch ($Service) {
    LiveKit { & $Executable --config $LiveKitConfig *> $null }
    Next { & $Executable dev -H 127.0.0.1 -p $Port *> $null }
    Api { & $Executable run -tags skillconnect_local_media_demo ./cmd/server *> $null }
}
exit $LASTEXITCODE
