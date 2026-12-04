# RBAC verification

Set `TEST_DATABASE_URL` to a disposable PostgreSQL instance. The Go race detector needs a compatible C toolchain on Windows.

```powershell
Push-Location apps/api
go test -count=1 ./...
go test -race -count=1 ./...
go vet ./...
Pop-Location
Push-Location apps/web
npm.cmd test
npm.cmd run lint
npx.cmd tsc --noEmit
npm.cmd run build
Pop-Location
git diff --check
node apps/web/tests/mvp-browser.integration.mjs
```

Use Chrome for A as the explicitly provisioned Owner, Edge for B as Employee plus Sales Department Head, and Brave for C as Intern with its baseline Employee assignment revoked. Use separate fixture keys and [browser environment variables](channel-meetings.md). Avoid changing personnel or fixture permissions in the original database.

1. A creates and edits a custom role, creates Sales and Finance, adds B to Sales, assigns Department Head in Sales, and reviews audit.
2. B creates, edits and archives eligible Sales channels. B cannot administer Finance, assign roles or transfer ownership.
3. A creates a role-restricted channel and explicitly adds B. C cannot see its details, subscribe, read history or join a meeting. A cannot read a DM between B and C.
4. B subscribes and receives a message. A revokes the relevant role. Confirm B loses REST and WebSocket access and new messages do not appear after reconnect.
5. Issue a meeting token to B, revoke screen publishing or access, and confirm no new tokens are issued for the retired room. Check room closure and token reuse against the SFU.
6. Repeat existing DM messaging, calling and group-meeting flows. The automated browser suite uses real LiveKit and synthetic screen tracks. The Windows capture picker and OS permission prompts require manual verification.

## Manual testing against a restored database

Use the [exact PowerShell startup commands](rbac-administration.md#start-against-the-restored-rbac-test-database) to start the gateway with `SKILLCONNECT_MVP_RBAC_TEST=true` and `-tags skillconnect_rbac_test`. Leave the database and approved test assignments in place. The messaging and calling suite expects a separate database named `skillconnect_mvp`. Use the manual browser checklist or the administration-only scenario below with `skillconnect_rbac_test`.

Run both gateway build variants to verify the startup restrictions without connecting to PostgreSQL.

```powershell
Set-Location 'C:\Users\Lenovo\Desktop\skillconnect-mvp\apps\api'
go test ./internal/mvp
go test -tags skillconnect_rbac_test ./internal/mvp
go test -race ./internal/mvp
go test -race -tags skillconnect_rbac_test ./internal/mvp
```

For an automated administration regression, use an isolated synthetic `skillconnect_rbac_test` database with Employee A as Owner and Employee B and C as baseline Employees. The scenario creates roles, a department, and scoped assignments and revokes C's baseline assignment. Run it in a dedicated test gateway on a loopback port other than 8080, with the same fixture keys and frontend setup used for manual testing.

```powershell
Set-Location 'C:\Users\Lenovo\Desktop\skillconnect-mvp'
$env:MVP_TEST_ADMIN_UI = 'true'
$env:MVP_TEST_ORIGIN = 'http://127.0.0.1:18080'
$env:MVP_TEST_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:TEST_DATABASE_URL = $env:DATABASE_URL
node apps/web/tests/mvp-browser.integration.mjs
```
