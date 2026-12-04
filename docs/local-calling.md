# Local voice and video calls

Use [the realtime MVP setup](realtime-mvp.md) to prepare PostgreSQL 18 and provision two separate employee access keys. Run the migration command in that runbook before restarting the Go server. Migration 0003 adds call records and an active DM membership view. It leaves existing messages and conversations in place.

## Windows PowerShell

Use Node.js 22.22 or newer in the 22.x line, Go 1.25+, and PostgreSQL 18. Obtain Windows AMD64 LiveKit 1.13.11 and verify its release digest. Run these commands from the feature worktree root. [Official LiveKit release](https://github.com/livekit/livekit/releases/tag/v1.13.11)

In terminal 1, start the local SFU with the checked-in configuration. Keep signaling on loopback and UDP media on private IPv4 adapters. Keep the UDP port private.

```powershell
& 'C:\path\to\livekit-server.exe' --dev --config .\infra\livekit-local.yaml
```

In terminal 2, use the database and gateway environment from the realtime MVP setup. Apply the migrations, then start the authenticated Go gateway.

```powershell
$env:LIVEKIT_URL = 'ws://127.0.0.1:7880'
$env:LIVEKIT_API_KEY = 'devkey'
$env:LIVEKIT_API_SECRET = 'secret'
Set-Location apps/api
go run ./cmd/migrate
go run ./cmd/server
```

The sample credentials are specific to LiveKit's local development mode and belong only in the Go process environment. Leaving all three variables unset keeps messaging available and omits the call endpoints. Partial or non-loopback configuration fails startup.

In terminal 3, build and start the private Next.js origin.

```powershell
npm.cmd --prefix apps/web ci
npm.cmd run build
npm.cmd --prefix apps/web run start -- -H 127.0.0.1 -p 3000
```

## Two-person demonstration

1. In Chrome and Edge, open **http://127.0.0.1:8080/login** and sign in separately as employee-a and employee-b with the issued keys. Leave employee-b in **#general**.
2. In Chrome, open the DM with Employee B and click **Start voice call**. In Edge, confirm the incoming call appears and decline it. Chrome should show **Call declined**.
3. After five seconds, start another voice call and click **Cancel call** before answering. Confirm Edge dismisses the invitation. Try leaving another invitation unanswered for 30 seconds to verify **Missed call**.
4. Start a voice call again. Click **Accept** in Edge and grant microphone access in both browsers. Both browsers should connect automatically. Test two-way audio, mute and unmute, and **Back to messages** followed by **Return to call**. If playback is blocked, click **Enable call audio**.
5. End the call from either browser. Repeat with **Start video call** and grant camera access. Check the large remote video, local self-view, avatar fallback, and camera controls. Narrow a browser window and verify the control bar remains accessible. Send a text message after ending the call.
6. For physical media on one machine, use headphones. Some OS and camera combinations require two capture devices or one camera disabled at a time.

For automation against a fresh disposable fixture database, set the browser fixture variables in the [MVP runbook](realtime-mvp.md) and set MVP_TEST_EDGE to the Edge executable path. With PostgreSQL, the gateway, Next.js, and LiveKit running, run the command below. Both browsers use synthetic capture devices through real LiveKit transport.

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

The Go server selects a distinct room for each accepted call. A two-minute admission token grants media only to the authenticated participant in that room. Video calls can publish camera. Screen video requires the current room-specific screen-sharing permission. LiveKit limits the room to two participants. The development configuration disables automatic room creation, so a deleted room cannot be recreated with an old join token. The browser keeps the token in memory.

Ending the call deletes the LiveKit room. The worker also ends accepted calls when employee or DM membership is removed or after a two-hour cap. It retries failed room deletion. While LiveKit management is unreachable, existing media may persist and a previously issued admission token may remain usable until it expires or the room closes. Token expiry alone never ejects an existing participant. Signing out or closing the tab disconnects the browser. Session revocation with otherwise active membership has no per-session SFU ejection. Use this local setup for the pilot only. Production deployment, TURN, media monitoring, and distributed event delivery require separate work.

For alternate local ports, update API_ADDR and MVP_WEB_ADDR, the Next.js port, and the gateway URL together. Set MVP_TEST_ORIGIN to that gateway origin for the browser test. To change LiveKit ports, adjust the signal and UDP ports in a copy of the LiveKit config and point LIVEKIT_URL at the chosen loopback signaling port.

For a three-employee channel meeting, use the [channel meeting runbook](channel-meetings.md). The existing two-employee DM flow uses separate rooms.

## Screen sharing

In desktop Chrome, Edge, or Brave, use SkillConnect through the loopback gateway locally or HTTPS in a deployed environment. While connected to a voice or video call or meeting, choose **Share screen** and select an available tab, window, or display in the browser picker. The browser and operating system control which capture targets are offered and can require extra permissions. Sharing works with the camera off. The attendee's microphone and camera controls remain independent. Screen audio is disabled.

For a manual direct-call check, call a coworker, turn off your camera, and cancel the first share prompt. Verify that both employees stay connected. Start sharing again and confirm the coworker sees the named presentation. Select **Back to messages** and return to the call, then stop sharing and verify that the presentation disappears while the call remains connected. Try the browser's own **Stop sharing** control and verify that ending the call clears the desktop capture indicator. For recovery, briefly interrupt the presenter’s network and verify the current presentation state once LiveKit reconnects. If the browser ended capture during the interruption, the presenter must select a source again.

Voice and video rooms share the same screen-video permission. The automated browser test uses synthetic frames and real LiveKit transport. Desktop source selection and OS permissions need manual verification.


Go evaluates workspace roles after migration 0005. Provision an owner explicitly before administering the workspace or creating workspace-wide channels. See [RBAC administration](rbac-administration.md).
