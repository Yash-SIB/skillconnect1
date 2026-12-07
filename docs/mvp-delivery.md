# SkillConnect MVP handover

This release is for a loopback **messaging-only** demonstration with synthetic employees. Production employee authentication, onboarding, and file and media storage are excluded from the December 7 milestone. Keep the fixture gateway private and disabled in hosted environments.

## Scope and dependencies

| Status | Features |
| --- | --- |
| Required for this delivery | In-app mentions, replies, due reminders, read controls, unread badge, and authorized source navigation. |
| Implemented in the existing branch | Channels and DMs, private membership, WebSocket messaging, RBAC, administration, rich text and message actions, profiles and settings, Saved, To-dos, Directories, Starred, calls, channel meetings and screen sharing. Use the acceptance checks below to establish coverage. |
| Excluded by the team lead | Production authentication, onboarding, invitations, file upload and delivery, and profile photo storage. External notification delivery is outside this inbox milestone. |
| Awaiting approval or infrastructure | User Groups are pending confirmation as an MVP requirement. Connect Apps requires an approved provider, OAuth credentials and private token storage. Hosted media needs WSS, TURN, and a private LiveKit deployment. |

## Exact local startup

Run these commands from the delivery worktree in Windows PowerShell 5.1. Use a fresh PostgreSQL 18 database on a separate local instance, named `skillconnect_mvp` for the fixture gateway. Use UTF-8. Set `DATABASE_URL` securely in the Go shell before continuing. Follow [the fixture runbook](realtime-mvp.md#powershell-setup) to generate the individual keys and set their SHA-256 environment values. Pass each raw key privately to its tester.

```powershell
npm.cmd --prefix apps/web ci
if ($LASTEXITCODE -ne 0) { throw 'Dependency install failed' }
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed' }
Push-Location apps/api
try {
    psql.exe --no-password --dbname=$env:DATABASE_URL -Atc 'SELECT current_database(), current_setting(''server_encoding''), inet_server_port()'
    if ($LASTEXITCODE -ne 0) { throw 'Database identity check failed' }
} finally { Pop-Location }
```

Confirm the returned name, encoding and port are those of the **new disposable instance** before running these commands.

```powershell
Push-Location apps/api
try {
    go run ./cmd/migrate
    if ($LASTEXITCODE -ne 0) { throw 'Migration failed' }
    go run ./cmd/migrate
    if ($LASTEXITCODE -ne 0) { throw 'Migration verification failed' }
    psql.exe --no-password --dbname=$env:DATABASE_URL -v mvp_confirm=on -f mvp-bootstrap.sql
    if ($LASTEXITCODE -ne 0) { throw 'Fixture bootstrap failed' }
} finally { Pop-Location }
```

A fresh install applies ten migrations. The repeated run applies zero. On an existing disposable fixture with the correct 0001–0009 checksums, only `0010_notification_inbox.sql` should apply. Stop on any history mismatch and recover the original source, preserving historical checksums. Keep test fixture keys and the database URL out of logs and Git.

Start Next.js in its own terminal.

```powershell
npm.cmd --prefix apps/web run start -- -H 127.0.0.1 -p 3000
```

Start the Go gateway from the shell with the provisioned environment.

```powershell
$env:SKILLCONNECT_MVP_ENABLED = 'true'
$env:API_ADDR = '127.0.0.1:8080'
$env:MVP_WEB_ADDR = '127.0.0.1:3000'
Push-Location apps/api
go run ./cmd/server
```

Use `http://127.0.0.1:8080/login`. Provision an explicit Owner in the disposable fixture if demonstrating administration, using the existing [RBAC instructions](rbac-administration.md). The restored RBAC fixture mode also requires the `skillconnect_rbac_test` build tag.

| Purpose | Environment variable names |
| --- | --- |
| Fixture and server | `DATABASE_URL`, `SKILLCONNECT_MVP_ENABLED`, `API_ADDR`, `MVP_WEB_ADDR`, `MVP_EMPLOYEE_A_KEY_HASH`, `MVP_EMPLOYEE_B_KEY_HASH`, optionally `MVP_EMPLOYEE_C_KEY_HASH` |
| Restored RBAC testing | `SKILLCONNECT_MVP_RBAC_TEST`, `TEST_DATABASE_URL` |
| Local media | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` in the Go process |
| Browser automation | `MVP_TEST_ORIGIN`, `MVP_TEST_CHROME`, `MVP_TEST_EDGE`, `MVP_TEST_BRAVE`, `MVP_TEST_EMPLOYEE_A_KEY`, `MVP_TEST_EMPLOYEE_B_KEY`, `MVP_TEST_EMPLOYEE_C_KEY`, `TEST_DATABASE_URL` |

LiveKit is available for isolated synthetic verification only. To run the media tests, follow [the local calling runbook](local-calling.md#windows-powershell) and use the three media variables in the Go shell. Leave all three unset for the messaging demo so Go does not enable the media routes.

Local acceptance confirmed one-to-one media, group audio/video, and screen sharing with synthetic devices. Go denied new credentials after a meeting ended and after a member lost channel access. After the application confirmed both SFU closures, LiveKit 1.13.11 still accepted previously issued credentials in both cases. The browser regression deliberately fails on that outcome. Keep media out of employee deployment until a reviewed SFU fix or equivalent admission control passes the closed-room and revoked-member tests. LiveKit tracks the deleted-room behavior upstream. [LiveKit issue #4972](https://github.com/livekit/livekit/issues/4972)

## Acceptance checks

- Open separate employee sessions. Send general and private channel messages and DMs. Check history, reconnect, and denial for a third employee. Confirm revoked access removes message and notification access.
- Send a structured mention and reply. Check the bell, unread count, single and bulk read, source navigation, and cross-session updates. Mute a parent and confirm replies to it stop creating notices. Pause alerts and confirm the inbox remains usable. Reschedule a reminder, and check that it appears once when due and can be marked read.
- Exercise rich-text rendering, message edit and deletion, reactions, applications and invitation availability, Saved, To-dos, Directories, Starred, profile settings and Owner-versus-Intern administration. Check at 390 px.
- Run local voice, video and channel meetings. Exercise microphone and camera controls, sharing and stopping and restarting a share, joining and leaving, reconnecting, revoking access, and leaving with capture released. Test physical capture independently of browser fake-device tests.
- Run the frontend and backend checks, supplying `TEST_DATABASE_URL` only for a disposable test database.

```powershell
npm.cmd --prefix apps/web test
npm.cmd --prefix apps/web run lint
Push-Location apps/web
node node_modules/typescript/bin/tsc --noEmit
npm.cmd run build
Pop-Location
Push-Location apps/api
go test -count=1 ./...
go vet ./...
go test -race ./...
Pop-Location
git diff --check
```

## Notification behavior and deployment limits

The inbox shows the latest 100 authorized notifications and counts all authorized unread rows. Mentions and replies generate notices on new sends. Edits and messages from before migration 0010 do not create historical notices. An explicit mention takes precedence over a reply for the same recipient and message. Pausing hides badges and leaves the inbox accessible. Due reminders and missed WebSocket invalidations are picked up on the next refresh, typically within 15 seconds while the page is active. REST rechecks permissions and deleted state. Opening a notice uses the existing authorized message endpoint.

Production activation requires approved employee identity and revocable sessions, the trusted same-origin gateway, HTTPS/WSS, private Go and PostgreSQL services, verified database TLS, managed secrets, readiness monitoring, and a tested recovery plan. Hosted LiveKit and private storage require separate infrastructure and acceptance. Local fixture access keys and the local LiveKit configuration are for synthetic testing only.

## GitHub handover

Review the change set on `feature/production-readiness` before staging. The release adds migration 0010 and the notification API, workspace inbox, and tests. After approval, run the following in the delivery worktree.

```powershell
git status --short --branch
git diff --check
git add -- README.md docs/api-contract.md docs/mvp-delivery.md apps/api apps/web
git diff --cached --check
git diff --cached --stat
git commit -m "feat: complete SkillConnect MVP notification inbox"
git push -u origin feature/production-readiness
```

Verify the staged list and exclude unrelated changes before committing. Leave the stacked pull requests unmerged until approved.
