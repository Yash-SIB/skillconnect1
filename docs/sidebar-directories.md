# Sidebar and directories

The live workspace sidebar lists Saved, To-dos, Directories, Starred, Channels, Direct messages, and Apps. The navigation rail and its employee avatar remain separate. Starred, Channels, Direct messages, and Apps can collapse independently. The keyboard can focus and scroll the sidebar region.

Saved and To-dos use the original per-employee message records. Clearing Saved removes only the employee's Saved entries in the current workspace. Moving a Saved message removes that entry and creates a linked to-do in one transaction. If a matching to-do already exists, its title, due date, and completion stay intact. A source message the employee can no longer read is displayed as unavailable. Starred uses a separate membership-linked table and returns only currently viewable conversation IDs.

People reuses employee discovery and honors `dm.discover_members`. It returns up to 40 results per name query. Directory profiles expose name and availability. The selected conversation still governs access to the conversation-scoped public profile. Department names are included only when authorized. Designations have no authoritative source in this build. Channels combines joined channels with the existing public discovery endpoint. Channel counts are displayed only when member-list access permits them, and joining uses the existing authorization path.

User Groups, workspace Invitations, and installed Apps display availability states. Collaboration groups need a separate scoped membership and management model. Workspace invitations require an authorized issuance and revocation flow with secure delivery. App connections require approved provider OAuth and secure token storage.

## Windows PowerShell

Use the loopback disposable `skillconnect_rbac_test` fixture and the synthetic employee keys described in [Employee Profile verification](employee-profile.md). From the root with the fixture URL loaded privately into `DATABASE_URL`:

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
npm.cmd --prefix apps/web test
npm.cmd --prefix apps/web run lint
npm.cmd --prefix apps/web run build
Push-Location apps/web
npx.cmd tsc --noEmit
Pop-Location
git diff --check
```

Start Next.js in a separate terminal.

```powershell
npm.cmd --prefix apps/web run start -- -H 127.0.0.1 -p 13000
```

Start the Go gateway from the guarded Go shell with the fixture key hashes loaded.

```powershell
$env:API_ADDR = '127.0.0.1:18080'
$env:MVP_WEB_ADDR = '127.0.0.1:13000'
$env:SKILLCONNECT_MVP_ENABLED = 'true'
$env:SKILLCONNECT_MVP_RBAC_TEST = 'true'
Push-Location apps/api
go run -tags skillconnect_rbac_test ./cmd/server
```

In the browser-test terminal, configure the synthetic A/B/C keys and browser paths from the profile runbook, then run:

```powershell
$env:MVP_TEST_ORIGIN = 'http://127.0.0.1:18080'
$env:MVP_TEST_SIDEBAR_DIRECTORIES = 'true'
$env:MVP_TEST_MESSAGE_ACTIONS = 'true'
$env:MVP_TEST_EMPLOYEE_PROFILE = 'true'
node apps/web/tests/mvp-browser.integration.mjs
```

1. Sign in at `http://127.0.0.1:18080/login`. Star general and a DM, reload, and unstar them. Use Space to collapse Starred and End to scroll the focused sidebar at a short viewport.
2. Save messages through the existing message actions. Open and filter Saved. Try cancelling Clear all, then confirm it on the disposable fixture. Move a different Saved item to To-dos, complete it, switch filters, reopen it, and remove it.
3. In Directories, search People, open a public profile, and start or reopen a DM. Search Channels and try the Joined and Available filters. Confirm that a private channel is visible only from an authorized account.
4. At 1680, 1024, 768, and 390 px, verify that card actions remain visible and wrap without horizontal scrolling. Tab through the actions and use the arrow keys in the To-dos filters and Directories tabs.
5. Check a task with a future due date, one due within 24 hours, and an overdue task. The date displays in your profile timezone. Completing a task removes its urgency badge. Tasks without due dates show only Open or Completed.
6. Check User Groups, Invitations and Apps for availability. At 390 px, open the sidebar, choose a directory tab, and open a profile.

