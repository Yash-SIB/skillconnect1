# Local voice and video calls

**Messaging-only is the default.** Calling and screen sharing can be exercised in the explicit isolated synthetic demo below. The normal Go build refuses LiveKit settings. The [media security notes](media-security.md) track the unresolved admission issue.

## Windows PowerShell

Use the [verified messaging-only setup](mvp-delivery.md#exact-local-startup) with a fresh disposable PostgreSQL instance and synthetic employees. In the provisioned Go terminal, clear the LiveKit settings before starting the gateway.

```powershell
Remove-Item Env:SKILLCONNECT_LOCAL_MEDIA_DEMO, Env:LIVEKIT_URL, Env:LIVEKIT_API_KEY, Env:LIVEKIT_API_SECRET -ErrorAction SilentlyContinue
$env:SKILLCONNECT_MVP_ENABLED = 'true'
$env:API_ADDR = '127.0.0.1:8080'
$env:MVP_WEB_ADDR = '127.0.0.1:3000'
Push-Location apps/api
try { go run ./cmd/server } finally { Pop-Location }
```

Start Next.js separately with `npm.cmd --prefix apps/web run start -- -H 127.0.0.1 -p 3000`. Leave the SFU stopped in messaging-only mode.

## Isolated local calling demo

Use A and B on the same computer. Add C only for the three-browser meeting regression. Follow [the disposable fixture setup](mvp-delivery.md#exact-local-startup) and verify the PostgreSQL instance before migrating or bootstrapping it. Use the database name `skillconnect_mvp` on a dedicated, non-default loopback port. The server refuses this demo on port 5432 or when the database contains any other workspace or employee. Run Next.js separately on `127.0.0.1:3000` as in the messaging runbook.

Verify the local LiveKit archive against the [official release digest](https://github.com/livekit/livekit/releases/expanded_assets/v1.13.11) and generate a fresh SFU key pair for the demo. Keep this PowerShell terminal private and run it from the repository root. Start LiveKit without its built-in development credentials. The demo config uses loopback signaling on TCP 7880 and media on UDP 7882.

```powershell
$livekitExe = 'C:\path\to\livekit-server.exe'
$env:LIVEKIT_API_KEY = 'skillconnect-local-' + ([Guid]::NewGuid().ToString('N'))
$env:LIVEKIT_API_SECRET = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
$env:LIVEKIT_KEYS = $env:LIVEKIT_API_KEY + ': ' + $env:LIVEKIT_API_SECRET
$sf = Start-Process -FilePath $livekitExe -ArgumentList '--config infra/livekit-local.yaml' -WindowStyle Hidden -PassThru
try {
    $ready = $false
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
        if ($sf.HasExited) { throw 'LiveKit exited' }
        $status = curl.exe --noproxy '*' -s -o NUL -w '%{http_code}' --max-time 1 http://127.0.0.1:7880/
        if ($status -eq '200') { $ready = $true; break }
        Start-Sleep -Milliseconds 250
    }
    if (!$ready) { throw 'LiveKit did not become ready' }
    $tcp = @(Get-NetTCPConnection -OwningProcess $sf.Id -ErrorAction SilentlyContinue)
    $udp = @(Get-NetUDPEndpoint -OwningProcess $sf.Id -ErrorAction SilentlyContinue)
    if (!( $tcp | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.LocalPort -eq 7880 } ) -or
        !( $udp | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.LocalPort -eq 7882 } ) -or
        (@($tcp + $udp | Where-Object { $_.LocalAddress -notin '127.0.0.1','::1' }).Count -gt 0)) {
        throw 'LiveKit bindings are outside the local demo configuration'
    }

    Remove-Item Env:SKILLCONNECT_MVP_RBAC_TEST -ErrorAction SilentlyContinue
    $env:SKILLCONNECT_MVP_ENABLED = 'true'
    $env:SKILLCONNECT_LOCAL_MEDIA_DEMO = 'true'
    $env:API_ADDR = '127.0.0.1:8080'
    $env:MVP_WEB_ADDR = '127.0.0.1:3000'
    $env:LIVEKIT_URL = 'ws://127.0.0.1:7880'
    Push-Location apps/api
    try { go run -tags skillconnect_local_media_demo ./cmd/server } finally { Pop-Location }
} finally {
    if (!$sf.HasExited) { Stop-Process -Id $sf.Id; $sf.WaitForExit() }
    Remove-Item Env:LIVEKIT_KEYS, Env:LIVEKIT_URL, Env:LIVEKIT_API_KEY, Env:LIVEKIT_API_SECRET, Env:SKILLCONNECT_LOCAL_MEDIA_DEMO -ErrorAction SilentlyContinue
}
```

Launch two fresh Chromium profiles with the loopback ICE candidate option. Use the same option with a third profile for channel meetings. The option adds the local network adapter to the browser's WebRTC candidate list. [Chromium switch reference](https://chromium.googlesource.com/chromium/src/+/291304d3f15315aed50c1ecfeffb48e362e19188/content/public/common/content_switches.cc)

```powershell
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
foreach ($employee in 'a','b') {
    $profile = Join-Path $env:TEMP ('skillconnect-browser-' + $employee + '-' + ([Guid]::NewGuid().ToString('N')))
    Start-Process -FilePath $chrome -ArgumentList @('--allow-loopback-in-peer-connection', ('--user-data-dir="' + $profile + '"'), 'http://127.0.0.1:8080/login')
}
```
 Use only the synthetic access keys. Keep Go, Next.js, PostgreSQL, and LiveKit on loopback, with no tunnel, reverse proxy, or port forwarding to this fixture. The build tag and environment flag enable the demo only. The unresolved LiveKit admission issue belongs to the team lead.

## Two-person demonstration

1. In Chrome and Edge, open **http://127.0.0.1:8080/login** and sign in separately as employee-a and employee-b with the issued keys. Leave employee-b in **#general**.
2. In Chrome, open the DM with Employee B and click **Start voice call**. In Edge, confirm the incoming call appears and decline it. Chrome should show **Call declined**.
3. After five seconds, start another voice call and click **Cancel call** before answering. Confirm Edge dismisses the invitation. Try leaving another invitation unanswered for 30 seconds to verify **Missed call**.
4. Start a voice call again. Click **Accept** in Edge and grant microphone access in both browsers. Both browsers should connect automatically. Test two-way audio, mute and unmute, and **Back to messages** followed by **Return to call**. If playback is blocked, click **Enable call audio**.
5. End the call from either browser. Repeat with **Start video call** and grant camera access. Check the large remote video, local self-view, avatar fallback, and camera controls. Narrow a browser window and verify the control bar remains accessible. Send a text message after ending the call.
6. For physical media on one machine, use headphones. Some OS and camera combinations require two capture devices or one camera disabled at a time.

The [browser fixture runbook](realtime-mvp.md#powershell-setup) lists the synthetic keys required by the browser regression. Set `MVP_TEST_LOOPBACK_MEDIA=true` in the browser test terminal to add the loopback adapter. Set `MVP_TEST_EDGE` for direct calling and use the [group meeting setup](channel-meetings.md#three-browser-checklist) for group media. The suite uses real loopback LiveKit and synthetic capture devices. Its security assertions remain a separate release gate. See [the observed results and prior failure](media-security.md#existing-implementation-and-security-evidence).

```powershell
node apps/web/tests/mvp-browser.integration.mjs
```

## Verify local device recovery

1. Start a video call from Chrome and accept in Edge. Clear **Turn on my camera when I join** to start without video capture. Leave it selected to try the camera automatically. If Windows lets only Chrome use the built-in camera, Edge should still show Chrome's video and remain connected. Edge shows its own avatar and a camera warning.
2. Turn off Chrome's camera or close another app using it. In Edge, click **Retry camera**. Verify that Edge's self-view appears without rejoining.
3. Block microphone access for the gateway origin in Edge's site permissions before a call. Join, confirm the microphone warning, and verify that Edge still receives remote media. Allow the microphone in site settings, then click **Retry microphone** when the browser permits permission changes on the open page. Verify both-way audio. For a USB device, unplug it during a call and reconnect before retrying.
4. End the call in either browser. Check that both browsers release any camera and microphone they were using.

## Session and media behavior

The authenticated endpoint accepts or declines an invitation atomically. An authenticated socket signals both employees after commit. Each tab retrieves authorized state from REST on login, reconnect and periodically while open. One tab per employee may fetch its media token. A full page reload creates a fresh tab identifier. That page can recover and end the call, then place a new one. A minimized call keeps media connected while the document stays open. If both participants close their tabs without ending the call, the persisted call can stay busy until either employee ends it or it reaches the two-hour cap. Notifications are visual and in-app.

The Go server selects a distinct room for each accepted call. A two-minute admission token grants media only to the authenticated participant in that room. Video calls can publish camera. Screen video requires the current room-specific screen-sharing permission. LiveKit limits the room to two participants. The tested configuration disabled automatic room creation. LiveKit 1.13.11 still admitted earlier credentials after room closure. The SDK retains in-memory connection credentials and can receive refreshed credentials.

Ending the call deletes the LiveKit room. The worker also ends accepted calls when employee or DM membership is removed or after a two-hour cap. It retries failed room deletion. While LiveKit management is unreachable, existing media may persist. On the tested version, the SFU also accepted prior credentials after confirmed closure. Token expiry alone never ejects an existing participant. Signing out or closing the tab disconnects the browser. Session revocation with otherwise active membership has no per-session SFU ejection. The current pilot is messaging-only. Production deployment, TURN, media monitoring, and distributed event delivery require separate work.

For alternate local ports, update API_ADDR and MVP_WEB_ADDR, the Next.js port, and the gateway URL together. Set MVP_TEST_ORIGIN to that gateway origin for the browser test. Keep LiveKit settings clear when running the normal build.

For a three-employee channel meeting, use the [channel meeting runbook](channel-meetings.md). The existing two-employee DM flow uses separate rooms.

## Screen sharing

In desktop Chrome, Edge, or Brave, use SkillConnect through the loopback gateway locally or HTTPS in a deployed environment. While connected to a voice or video call or meeting, choose **Share screen** and select an available tab, window, or display in the browser picker. The browser and operating system control which capture targets are offered and can require extra permissions. Sharing works with the camera off. The attendee's microphone and camera controls remain independent. Screen audio is disabled.

For a manual direct-call check, call a coworker, turn off your camera, and cancel the first share prompt. Verify that both employees stay connected. Start sharing again and confirm the coworker sees the named presentation. Select **Back to messages** and return to the call, then stop sharing and verify that the presentation disappears while the call remains connected. Try the browser's own **Stop sharing** control and verify that ending the call clears the desktop capture indicator. For recovery, briefly interrupt the presenter’s network and verify the current presentation state once LiveKit reconnects. If the browser ended capture during the interruption, the presenter must select a source again.

Voice and video rooms share the same screen-video permission. The automated browser test uses synthetic frames and real LiveKit transport. Desktop source selection and OS permissions need manual verification.


Go evaluates workspace roles after migration 0005. Provision an owner explicitly before administering the workspace or creating workspace-wide channels. See [RBAC administration](rbac-administration.md).
