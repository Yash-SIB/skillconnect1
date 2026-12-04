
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

## Start a direct message

Choose the plus button next to **Direct messages**, search an eligible coworker by display name, and select their name. SkillConnect opens the existing conversation for the pair or creates it. The other employee’s sidebar refreshes over the existing workspace WebSocket. When a workspace has more than 40 eligible employees, use search to narrow the result.

To verify locally, follow the [three-browser setup](channel-meetings.md#start-the-services) for Chrome, Edge, and Brave. As Employee A, find Employee C and verify that the DM appears for both employees. Exchange messages, reload both browsers to check persistence, start a call from the new conversation, and select C from the picker again to verify that the DM is reused.

## Diagnose a local sign-in 401

Open the gateway at **http://127.0.0.1:8080/login**. Next.js also serves the form on port 3000, but the login endpoint lives on the Go gateway. Its same-origin POST expects JSON fields `account` and `key` and requires no existing cookie. Use the exact account name `employee-a`, `employee-b`, or `employee-c`. Employee C needs the optional `MVP_EMPLOYEE_C_KEY_HASH`.

The gateway reads the three PowerShell environment variables when the Go process starts. Set them in the shell that runs `go run ./cmd/server`. A key is 32 random bytes encoded as 43 unpadded base64url characters. Each environment variable is the 64-character hexadecimal SHA-256 digest of the **decoded bytes**. The login form needs the matching raw key. Hashing the printable key string yields a different digest.

After rebuilding or restarting Go with the intended hash variables, submit a single login attempt and check the Go console for `mvp login denied stage=...`. The HTTP 401 remains generic. The stage log contains no submitted input, database error text, or credentials.

| Stage | What to check |
| --- | --- |
| `key_format` | Use the original generated key. Check for whitespace, padding, or a hash pasted into the key field. |
| `account_not_configured` | Check the exact account name and whether that account's hash was present when Go started. |
| `key_mismatch` | Compare the submitted key with the expected hash locally. Check for keys swapped between accounts, stale starter-shell variables, or hashing the encoded text. |
| `membership_inactive` | Run the read-only query below. Confirm the matching fixture has active membership in the expected workspace. |
| `membership_lookup_failed` | Check PostgreSQL availability and run the read-only query as the same role and against the same database endpoint configured in Go. |

In the Go launcher shell, this checks only which hash variables are present and whether their formatting is valid. It prints no values.

```powershell
'A','B','C' | ForEach-Object {
    $name = "MVP_EMPLOYEE_$($_)_KEY_HASH"
    $value = [Environment]::GetEnvironmentVariable($name, 'Process')
    [pscustomobject]@{ Variable = $name; Configured = [bool]$value; ValidHex = ($value -match '\A[0-9a-fA-F]{64}\z') }
}
```

If the provisioned array is still available as `$accounts` in that shell, compare it with the startup environment without printing its contents. The result contains only account letters and booleans.

```powershell
$compare = "const f=require('node:fs'),c=require('node:crypto');const accounts=JSON.parse(f.readFileSync(0,'utf8'));for(const [i,label] of Array.from('ABC').entries()){const key=accounts[i]?.key??'';const raw=Buffer.from(key,'base64url');const valid=raw.length===32&&raw.toString('base64url')===key;const hash=process.env['MVP_EMPLOYEE_'+label+'_KEY_HASH'];console.log(label+' keyFormat='+valid+' hashMatches='+(valid&&c.createHash('sha256').update(raw).digest('hex')===hash?.toLowerCase()));}"
ConvertTo-Json -InputObject $accounts -Compress | node -e $compare
```

In PowerShell, replace `postgres` if `DATABASE_URL` uses a different role and use the port from that URL. `psql` prompts for the password directly.

```powershell
& 'C:\Program Files\PostgreSQL\18\bin\psql.exe' -X -W -h 127.0.0.1 -p 5432 -U postgres -d skillconnect_mvp
```

Run the following in `psql`. It reports only fixture identifiers and eligibility flags.

```sql
BEGIN READ ONLY;
SELECT current_database(), inet_server_addr(), inet_server_port();
WITH expected(account) AS (VALUES ('employee-a'), ('employee-b'), ('employee-c'))
SELECT e.account,
       count(u.id) AS matching_users,
       count(w.user_id) FILTER (WHERE u.oidc_subject IS NULL) AS local_workspace_rows,
       count(w.user_id) FILTER (
           WHERE u.oidc_subject IS NULL AND u.disabled_at IS NULL AND w.removed_at IS NULL
       ) AS active_local_workspace_rows
FROM expected e
LEFT JOIN public.users u ON lower(u.email) = e.account || '@example.test'
LEFT JOIN public.workspace_members w
       ON w.user_id = u.id AND w.workspace_id = 'f0000000-0000-4000-8000-000000000001'
GROUP BY e.account
ORDER BY e.account;
COMMIT;
```

An active fixture reports one matching user, one local workspace row, and one active local workspace row. This query makes no changes. Success responds with HTTP 200 and a host-only `skillconnect-mvp` cookie with `HttpOnly`, `SameSite=Strict`, and `Path=/`. On this loopback HTTP gateway the cookie is intentionally configured for local HTTP. Workspace navigation should load authorized conversations. Sign out and confirm `GET /api/mvp/session` returns 401 and reopening `/workspace` shows the login-required view.


Go evaluates workspace roles after migration 0005. Provision an owner explicitly before administering the workspace or creating workspace-wide channels. See [RBAC administration](rbac-administration.md).
