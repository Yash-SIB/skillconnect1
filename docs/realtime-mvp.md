
# Local two-employee MVP

Run on a dedicated local machine. The gateway listens only on `127.0.0.1:8080` and requires that exact browser origin. It forwards frontend requests to the loopback Next.js server on port 3000 without the employee cookie. The demo is still at `/`. The five protected messaging endpoints and the WebSocket upgrade are served directly by Go on the gateway origin.

## PowerShell setup

Use Node.js 22, Go 1.25+, and a PostgreSQL 18 instance on loopback. Create an **empty disposable** database named `skillconnect_mvp`. Replace the placeholders in this URL using a local role and a URL-encoded password. Apply the existing migrations and the explicitly invoked fixture.

```powershell
$env:DATABASE_URL = 'postgresql://<local-user>:<encoded-password>@127.0.0.1:<port>/skillconnect_mvp?sslmode=disable'
Push-Location apps/api
go run ./cmd/migrate
psql.exe --no-password --dbname=$env:DATABASE_URL -v mvp_confirm=on -f mvp-bootstrap.sql
Pop-Location
npm.cmd --prefix apps/web ci
npm.cmd run build
```

Run the database commands only against the disposable database. The bootstrap creates the fixture accounts, workspace, private general channel, DM, and memberships. Rerunning it preserves existing rows and changes no message history. It uses reserved fixture UUIDs and example email addresses.

In one terminal at the repository root, start Next.js privately.

```powershell
npm.cmd --prefix apps/web run start -- -H 127.0.0.1 -p 3000
```

In the original terminal, generate two distinct, random keys. Distribute each raw key privately to its intended participant. The server receives the SHA-256 digests of the high-entropy random bytes. These access keys are generated credentials, and the procedure does not accept human-selected passwords.

```powershell
$provision = "const c=require('node:crypto'); console.log(JSON.stringify([0,1].map(()=>{const k=c.randomBytes(32);return {key:k.toString('base64url'),hash:c.createHash('sha256').update(k).digest('hex')}})))"
$accounts = node -e $provision | ConvertFrom-Json
$env:MVP_EMPLOYEE_A_KEY_HASH = $accounts[0].hash
$env:MVP_EMPLOYEE_B_KEY_HASH = $accounts[1].hash
$env:SKILLCONNECT_MVP_ENABLED = 'true'
$env:API_ADDR = '127.0.0.1:8080'
Push-Location apps/api
go run ./cmd/server
```

Open **http://127.0.0.1:8080/login** in two separate browser profiles. Sign in as `employee-a` with `$accounts[0].key` and `employee-b` with `$accounts[1].key`. Select **general** in both profiles, send a message each way, reload for history, and use **Sign out** to terminate a session. The browser test uses a fresh fixture database and temporarily removes and restores B's channel access.

To run the checked-in acceptance test with a fresh database, provide `MVP_TEST_CHROME` as the Chromium executable path, `TEST_DATABASE_URL` as that disposable fixture URL, and `MVP_TEST_EMPLOYEE_A_KEY` and `MVP_TEST_EMPLOYEE_B_KEY` as the generated raw keys, then run `node apps/web/tests/mvp-browser.integration.mjs` while both services are running. Use an additional shell with the same provisioned values.

## Unified workspace acceptance

1. Sign in through the gateway in Chrome and Edge. In each session, check that the sidebar contains only the authorized general channel and the other fixture employee's direct message. Collapse and reopen the sidebar and its two groups. Use **Find a conversation** to switch to the DM, then **Home** to return to general.
2. Send a message in each direction. Use **Shift+Enter** for a newline, then **Enter** to send. Verify the author and timestamp in the other browser, then reload to check persisted history. Keep the recipient in general while starting a call from the caller's DM header.
3. Decline the first invitation, then accept a new one. Select **Back to messages**, switch conversations, and verify the call continues. Return to the call and end it. Use the [local calling runbook](local-calling.md) for camera and microphone checks.
4. Open the gateway root and check the **Demo preview** label and **Employee sign-in** link. Open /workspace after signing out to confirm it requires a session.

The integration script drives both Chromium browsers using the disposable fixture. Set MVP_TEST_EDGE to the Edge executable to include LiveKit calls and MVP_TEST_SCREENSHOTS to an output directory to capture the authenticated channel and DM views. Media uses synthetic capture devices in automation.

## Scope and next call milestone

Sessions use opaque random tokens and an HttpOnly, SameSite=Strict cookie, expire after two hours, and are also revoked by restarting Go, signing out, or signing in again to the same fixture account. Sign-in attempts are limited across the loopback gateway. Existing Go authorization still checks workspace and conversation membership on every protected operation. A previously opened socket is rechecked on delivery and on the existing heartbeat. The current single-process store is deliberately scoped to local testing. Production needs HTTPS/WSS and Secure cookies, reviewed ingress and account access, a durable session design, and recovery and audit procedures.

Future Google OAuth should map an administratively verified issuer and subject to the same approved internal employee ID, use a separately reviewed session verifier, and retire the local key mode. Preserve the Go workspace and conversation authorization boundary.

After the two-session messaging demo, add a server-side LiveKit token endpoint that checks active DM membership and grants short-lived access to one room for the authenticated internal employee. Keep LiveKit API credentials on the server. Use the React `LiveKitRoom` and `RoomAudioRenderer` with microphone and camera controls, and verify two peers, permission denial, and disconnect behavior before exposing calling. [LiveKit React SDK](https://docs.livekit.io/reference/components/react/) · [LiveKit token authentication](https://docs.livekit.io/frontends/build/authentication/)


For one-to-one voice and video, follow the [local calling runbook](local-calling.md).

For authenticated channel creation, member management, and the third test account, see [local group meetings](channel-meetings.md).
