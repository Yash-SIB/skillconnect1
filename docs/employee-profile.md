# Employee profile and account settings

Use the avatar at the bottom of the live workspace rail to update your status or availability, pause notifications, open your profile or settings, or sign out. The availability indicator shows the saved selection independently of WebSocket connectivity. Open a teammate's limited profile from a shared conversation.

Account settings uses the existing employee UUID, work email, workspace joining date, department memberships, and RBAC assignments. Phase 2 adds read-only workspace-scoped designation, office location, employment joining date, and reporting manager. An authoritative source and approved write permissions are still pending. Unpopulated organization fields display as not provided. The current avatar uses initials. A selected photo stays in a local preview pending secure storage integration.

The conversation profile includes only the UUID, display name, availability, and custom status. The caller must be able to read a conversation that the employee can view. The People directory uses a separate existing discovery-authorized profile route with the organization view and includes coworker-visible designation, location, reporting manager and authorized department names. Contact details, biography, timezone, and employment joining date are excluded from coworker profiles. Own profile and existing permission-gated administration expose their respective organization projections. Work email, account type, organization fields and RBAC assignments cannot be changed through the self-profile routes. See [Employee and organization foundation](employee-organization.md).

Pausing notifications hides the workspace's due-reminder badge and alert count. Messages, unread tracking, and the reminder list remain available. Mentions, threads, desktop notifications, and external notifications have no delivery implementation. Tomorrow morning means 9:00 in the configured timezone (`Asia/Kolkata` by default). Pauses are stored as UTC instants and expire automatically.

The local MVP gateway keeps up to five sessions per employee. Signing in rotates the session cookie presented by that browser. Signing out revokes the presented session, and existing RBAC suspension and authorization-epoch checks still invalidate all stale sessions.

The profile panel can be resized from its left edge on desktop. Use Left and Right to adjust the width, Home and End to reach its limits, or double-click the handle to reset to 400 px. The browser remembers the preferred width and clamps it to the available space. On narrow screens the profile fills the conversation area and the resize handle is hidden.

Contact & Personal keeps unsaved edits and the local photo preview while you move between settings sections. Cancel restores the latest saved fields and clears the preview without updating the server. A failed save keeps your draft available for retry.

## Windows PowerShell 5.1

Load the disposable fixture URL into `DATABASE_URL` and the synthetic hashes in the Go shell. Use a UTF-8 fixture. Keep secrets out of terminal output.

```powershell
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw 'Load the disposable fixture URL first' }
$fixture = [uri]$env:DATABASE_URL
if ($fixture.Host -ne '127.0.0.1' -or $fixture.AbsolutePath -cne '/skillconnect_rbac_test') {
    throw 'Use only the loopback skillconnect_rbac_test database'
}
$env:TEST_DATABASE_URL = $env:DATABASE_URL
Push-Location apps/api
go run ./cmd/migrate
go run ./cmd/migrate
go test -count=1 ./...
go vet ./...
Pop-Location
git diff --check
```

On a fixture at 0007, the first migration run applies 0008 and the second applies zero migrations. Start the web app in a separate terminal.

```powershell
npm.cmd --prefix apps/web ci
npm.cmd --prefix apps/web test
npm.cmd --prefix apps/web run lint
npm.cmd --prefix apps/web run build
Push-Location apps/web
npx.cmd tsc --noEmit
Pop-Location
npm.cmd --prefix apps/web run start -- -H 127.0.0.1 -p 13000
```

Start the gateway in the guarded Go shell.

```powershell
$env:API_ADDR = '127.0.0.1:18080'
$env:MVP_WEB_ADDR = '127.0.0.1:13000'
$env:SKILLCONNECT_MVP_ENABLED = 'true'
$env:SKILLCONNECT_MVP_RBAC_TEST = 'true'
Push-Location apps/api
go run -tags skillconnect_rbac_test ./cmd/server
```

In the browser-test shell, load `TEST_DATABASE_URL` and existing raw synthetic keys into `MVP_TEST_EMPLOYEE_A_KEY`, `MVP_TEST_EMPLOYEE_B_KEY`, and `MVP_TEST_EMPLOYEE_C_KEY`. A must be Workspace Owner. A and B need access to general and their seeded direct message.

```powershell
$env:MVP_TEST_EMPLOYEE_PROFILE = 'true'
$env:MVP_TEST_MESSAGE_ACTIONS = 'true'
$env:MVP_TEST_ORIGIN = 'http://127.0.0.1:18080'
$env:MVP_TEST_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:MVP_TEST_EDGE = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$env:MVP_TEST_BRAVE = 'C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe'
node apps/web/tests/mvp-browser.integration.mjs
```

1. Open `http://127.0.0.1:18080/login` as A in two browser profiles and as B in a third. Test keyboard navigation and Escape in the rail menu. Change A to Away and back to Active. Check reload, the second session, and B's limited view of A.
2. Pause and resume alerts, and try a custom local date. Verify that the due indicator disappears while the reminder list and unread counts remain usable.
3. In Contact & Personal, cancel a change and save a permitted edit. Preview a local photo. Inspect Roles & Permissions. Verify that B cannot see A's contact, department, biography, or role information in the public profile.
4. Drag the profile panel's left edge in both directions while scrolling chat and typing in the composer. Check the limits, then close and reopen the profile and reload the workspace. Use the keyboard and double-click the handle to reset it.
5. At 390 px, check the profile, settings, and inline controls. Sign out one A session from the menu and verify that the remaining session still works.
