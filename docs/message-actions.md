# Message actions local verification

Use a restored disposable `skillconnect_rbac_test` on loopback with migrations 0001–0006, the existing synthetic employees and their existing keys. The browser test writes fixture messages and personal items. Keep the original database out of this workflow.

## API and database

From the repository root in Windows PowerShell, load the existing disposable `DATABASE_URL` into that shell without printing it. Keep the existing fixture key hashes in the gateway environment.

```powershell
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw 'Load the disposable fixture URL first' }
$fixtureUri = [uri]$env:DATABASE_URL
if ($fixtureUri.Host -ne '127.0.0.1' -or $fixtureUri.AbsolutePath -cne '/skillconnect_rbac_test') {
    throw 'Use only the loopback skillconnect_rbac_test database'
}
$env:TEST_DATABASE_URL = $env:DATABASE_URL
Push-Location apps/api
go run ./cmd/migrate
go run ./cmd/migrate
go test -count=1 ./...
go test -race -count=1 ./internal/httpapi ./internal/realtime ./internal/calls ./migrations
go vet ./...
Pop-Location
git diff --check
```

The first migrate applies 0007 to a fixture currently at 0006. Earlier fixtures also apply any missing migrations. The repeat should apply zero migrations. Run the race command with a compatible Windows C toolchain configured in `PATH` and `CGO_ENABLED=1`.

## Browser and gateway

Start Next.js from the repository root in a separate PowerShell terminal.

```powershell
npm.cmd --prefix apps/web ci
npm.cmd --prefix apps/web test
npm.cmd --prefix apps/web run lint
Push-Location apps/web
npx.cmd tsc --noEmit
Pop-Location
npm.cmd --prefix apps/web run build
npm.cmd --prefix apps/web run start -- -H 127.0.0.1 -p 13000
```

In the guarded database shell, start the gateway.

```powershell
$env:API_ADDR = '127.0.0.1:18080'
$env:MVP_WEB_ADDR = '127.0.0.1:13000'
$env:SKILLCONNECT_MVP_ENABLED = 'true'
$env:SKILLCONNECT_MVP_RBAC_TEST = 'true'
Push-Location apps/api
go run -tags skillconnect_rbac_test ./cmd/server
```

In another PowerShell terminal at the repository root, use the same disposable database URL as `TEST_DATABASE_URL` and the existing raw fixture keys as `MVP_TEST_EMPLOYEE_A_KEY`, `MVP_TEST_EMPLOYEE_B_KEY`, and `MVP_TEST_EMPLOYEE_C_KEY`. A and B need access to the seeded general channel.

```powershell
$env:MVP_TEST_MESSAGE_ACTIONS = 'true'
$env:MVP_TEST_ORIGIN = 'http://127.0.0.1:18080'
$env:MVP_TEST_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:MVP_TEST_EDGE = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$env:MVP_TEST_BRAVE = 'C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe'
node apps/web/tests/mvp-browser.integration.mjs
```

## Manual checklist

1. Open `http://127.0.0.1:18080/login` in Chrome as Employee A, Edge as Employee B, and Brave as Employee C. Use a shared channel where those employees have access. Send a message as A. Hover over it, move away, then tab to its actions. In **More message actions**, use Arrow keys and Escape, then reopen and click outside. Open **More message actions** near the top of history, then near the composer. Check that it opens below the first trigger and above the second, with the header clear. Scroll history while the menu is open, then use a narrow or short viewport and scroll inside the menu to the final action. The menu should follow a visible trigger and scroll without drawing a scrollbar.
2. Open the emoji picker. Tab to the search field if needed. Search for **astronaut**, press Down and Enter, and verify the new reaction in the other subscribed browsers. Browse a category and try a flag or skin tone. Select the same emoji again in the picker to verify it stays at one reaction for that employee. Click the reaction chip to remove it. Send a reply and follow its parent preview.
3. Edit as the author and check that the text field gets focus. Change the draft and choose **Cancel edit** or press Escape. The original text should return and focus should move back to **More message actions**. Reopen the editor and save to verify the **Edited** marker in the other browser. Verify another employee has neither edit nor delete controls. Delete the original as the author and verify the reply still points to a placeholder without the original body.
4. Forward a message from an unrestricted public channel to an available DM or another channel. Verify the source author attribution. The forward control is hidden in DMs and private channels, and the API denies restricted source policies.
5. Use **Copy message** and **Copy link**. Open the copied link in an authorized browser and then in a session without channel membership. The authorized session highlights the loaded message or fetches a separate preview if it lies outside the loaded history.
6. Mark unread and verify the sidebar indicator survives navigating away and back until **Mark conversation read**. Save a message, create a to-do, and set a reminder using a future local time. Check **My messages** as both the owner and another employee. Complete the task, close the browser before the reminder is due, and reopen after its due time. Verify the due reminder remains visible until dismissed.
7. Use the existing [calling and meeting checklist](channel-meetings.md#three-browser-checklist) for physical device, screen sharing, and LiveKit verification.

Reminders are PostgreSQL-backed. The app derives due reminders from their stored timestamps when the user opens the workspace and shows them in the reminder center until dismissed. This milestone delivers them in the app. Reply notification preferences are persisted while the reply notification delivery path remains pending. WebSocket delivery still uses the single-process hub and bounded reconnect recovery described in the [API contract](api-contract.md#reconnect-and-recover).
