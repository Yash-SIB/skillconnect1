# Local three-employee channel meetings

Use Node.js 22, Go 1.25 or newer, PostgreSQL 18, and the Windows AMD64 LiveKit 1.13.11 binary. Run the following from the repository root in PowerShell. Use a dedicated disposable PostgreSQL database named `skillconnect_mvp` on loopback. Use an existing local administrator connection to create that database if needed. [Local messaging setup](realtime-mvp.md) · [LiveKit binary and local setup](local-calling.md)

## Start the services

In terminal 1, set the database URL and apply migrations. Replace the connection placeholders with the URL-encoded credentials for the dedicated local database. The bootstrap adds a third employee while preserving the original IDs and DM. Run all terminals from the MVP worktree and put PostgreSQL's Windows binaries on PATH in the terminals that run the bootstrap or browser tests.

```powershell
$env:Path = 'C:\Program Files\PostgreSQL\18\bin;' + $env:Path
$env:DATABASE_URL = 'postgresql://<local-user>:<encoded-password>@127.0.0.1:5432/skillconnect_mvp?sslmode=disable'
Push-Location apps/api
go run ./cmd/migrate
psql.exe --no-password --dbname=$env:DATABASE_URL -v mvp_confirm=on -f mvp-bootstrap.sql
Pop-Location
```

In terminal 2, start LiveKit signaling on loopback. The checked-in config uses signal port 7880, private IPv4 UDP media port 7882, and explicit server-side room creation.

```powershell
& 'C:\path\to\livekit-server.exe' --dev --config .\infra\livekit-local.yaml
```

In terminal 3, build and run Next.js on its private upstream port.

```powershell
npm.cmd --prefix apps/web ci
npm.cmd run build
npm.cmd --prefix apps/web run start -- -H 127.0.0.1 -p 3000
```

Back in terminal 1, generate three distinct access keys. The keys stay in this PowerShell session. Distribute each raw key privately to its intended tester. The three hash variables and LiveKit development credentials belong in the Go environment.

```powershell
$provision = "const c=require('node:crypto'); console.log(JSON.stringify([0,1,2].map(()=>{const k=c.randomBytes(32);return {key:k.toString('base64url'),hash:c.createHash('sha256').update(k).digest('hex')}})))"
$accounts = node -e $provision | ConvertFrom-Json
$env:MVP_EMPLOYEE_A_KEY_HASH = $accounts[0].hash
$env:MVP_EMPLOYEE_B_KEY_HASH = $accounts[1].hash
$env:MVP_EMPLOYEE_C_KEY_HASH = $accounts[2].hash
$env:SKILLCONNECT_MVP_ENABLED = 'true'
$env:API_ADDR = '127.0.0.1:8080'
$env:MVP_WEB_ADDR = '127.0.0.1:3000'
$env:LIVEKIT_URL = 'ws://127.0.0.1:7880'
$env:LIVEKIT_API_KEY = 'devkey'
$env:LIVEKIT_API_SECRET = 'secret'
Push-Location apps/api
go run ./cmd/server
```

The three accounts are `employee-a`, `employee-b`, and `employee-c` respectively. The third hash is optional for two-account regression runs. The gateway resolves fixture employee identities against the dedicated database. The published LiveKit development credentials above apply only to the local LiveKit `--dev` process.

## Three-browser checklist

1. Open **http://127.0.0.1:8080/login** in Chrome, Edge, and Brave. Sign in as A, B, and C. C starts with an empty channel list.
2. In A, create private `#engineering` with a description. Open **Conversation members** and add B and C. Verify each can select `engineering`, sees three members, and receives the message A sends. Reload a browser and verify the channel and its message persist.
3. In A, turn on the camera option and start a video meeting. In B and C, check **Meeting in progress**, then choose when to enable the camera and select **Join meeting**. Verify three distinct participants and two-way audio. Keep a camera off to verify the avatar fallback.
4. Mute B's microphone and toggle C's camera. In A, select **Back to messages**, switch channels, and return to the meeting. Have B leave the meeting and verify A and C remain connected.
5. End the meeting from A. Verify both remaining clients leave the room. Start another meeting and verify the room is independent. Check the existing A/B DM and its separate call flow.
6. To automate these steps against a fresh fixture, set the values below from the provisioned account keys in another terminal with the same local database URL. Use separate capture devices or headphones for physical-device checks.

```powershell
$env:Path = 'C:\Program Files\PostgreSQL\18\bin;' + $env:Path
$env:TEST_DATABASE_URL = $env:DATABASE_URL
$env:MVP_TEST_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:MVP_TEST_EDGE = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$env:MVP_TEST_BRAVE = 'C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe'
$env:MVP_TEST_EMPLOYEE_A_KEY = $accounts[0].key
$env:MVP_TEST_EMPLOYEE_B_KEY = $accounts[1].key
$env:MVP_TEST_EMPLOYEE_C_KEY = $accounts[2].key
node apps/web/tests/mvp-browser.integration.mjs
```

Chrome, Edge, and Brave automation uses synthetic media. Conduct a physical camera, microphone, permission, and network reconnection check before a pilot.

## Permissions and deployment limitations

A public channel is discoverable by active employees of the same workspace. Join it before reading messages, subscribing, or getting a media token. A private channel requires explicit membership. Members with scoped channel membership permissions can add or remove eligible employees. Creator and legacy administration grants are backfilled only in channels those employees already actively belong to. A creator cannot leave their channel or be removed in this phase. Legacy channels have no inferred creator and rely on workspace owner or admin roles.

Meeting organizers with end permission and channel members with the applicable meeting management grants can end a meeting for everyone. **Leave meeting** disconnects only the local participant. Leaving the channel or removing a member retires an active meeting if that employee organized it or received a grant. The worker also retires meetings when a granted employee or organizer is disabled or loses authorized membership, and applies a two-hour cap. Closure is retried if LiveKit is unavailable. Until closure succeeds, existing media may continue and a previously issued token may still be usable against the existing room. Token expiry limits admission and does not eject a participant. Keeping LiveKit automatic room creation disabled prevents an old token from recreating a deleted room.

Attendance and participant counts come from LiveKit. The Go process stores issued grant identities for revocation and uses metadata-only WebSocket notifications with a REST snapshot fallback. The notification path is single-instance. It does not offer durable delivery or multi-instance fanout. Services are loopback-only and use local fixture authentication. Before staging, provision each distinct employee with their own approved `users` record and active `workspace_members` row, and verify that the staging session service resolves their trusted identity to that record. Production also needs a reviewed HTTPS/WSS gateway and verifier, TLS and TURN for media, and operational alerting for delayed room closure.

## Screen sharing acceptance

Once A, B, and C are in a private channel meeting, turn A's camera off and choose **Share screen**. Select a window, tab, or display using the browser picker. B and C should see A's named presentation above the camera grid. Mute B's microphone and toggle C's camera during the share. Have A use the browser's **Stop sharing** control. The presentation should disappear for everyone, and A should be able to share again. Have B leave while the presentation is active, then verify that A and C stay connected. When A ends the meeting, verify that the browser's capture indicator clears.

The automated test sends a synthetic screen through LiveKit and simulates the browser stopping capture. Use the physical desktop picker and a network interruption in a separate manual check. For browser and permission details, see [Local calling](local-calling.md#screen-sharing).


Go evaluates workspace roles after migration 0005. Provision an owner explicitly before administering the workspace or creating workspace-wide channels. See [RBAC administration](rbac-administration.md).
