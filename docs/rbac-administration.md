# RBAC administration

Use PostgreSQL 18, Go 1.25 or newer and Node.js 22. Set `DATABASE_URL` for an explicitly selected database. Run migration 0005 only on a disposable instance until the upgrade has been rehearsed and approved.

```powershell
Set-Location 'C:\Users\Lenovo\Desktop\skillconnect-mvp'
Push-Location apps/api
go run ./cmd/migrate
psql.exe -X -w --dbname $env:DATABASE_URL -v mvp_confirm=on -f mvp-bootstrap.sql
Pop-Location
```

The bootstrap line is for a fresh disposable MVP fixture. Existing installations skip it. Ownership requires explicit approval by a database operator. Set `$approvedWorkspaceId` and `$approvedEmployeeId` to verified UUIDs before running:

```powershell
Push-Location 'C:\Users\Lenovo\Desktop\skillconnect-mvp\apps\api'
psql.exe -X -w --dbname $env:DATABASE_URL -v ON_ERROR_STOP=1 -v "workspace_id=$approvedWorkspaceId" -v "employee_id=$approvedEmployeeId" -f rbac-provision-owner.sql
Pop-Location
```

The script requires an active member and refuses to replace an existing owner. Start the Go gateway and Next.js with the [messaging-only Windows setup](mvp-delivery.md#exact-local-startup). Open **Admin** in the authenticated workspace navigation rail. For a scoped role, create a department, add the employee, then assign the role using that department. Review a restricted channel's eligibility carefully because even its administrator must remain eligible to view it. Edit channel details or archive eligible channels from the members dialog.

## Backup and recovery

Pause application writes before any approved upgrade. Confirm the database identity, host and historical checksums. Take a custom-format archive using PostgreSQL 18 tools.

```powershell
$backup = Join-Path $env:LOCALAPPDATA ('SkillConnect-rbac-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.dump')
pg_dump.exe -Fc -w --dbname $env:DATABASE_URL --file $backup
if ($LASTEXITCODE -ne 0) { throw 'Backup failed' }
pg_restore.exe --list $backup
if ($LASTEXITCODE -ne 0) { throw 'Archive verification failed' }
Get-FileHash -Algorithm SHA256 -LiteralPath $backup
pg_restore.exe --single-transaction --exit-on-error --dbname $env:REHEARSAL_DATABASE_URL $backup
if ($LASTEXITCODE -ne 0) { throw 'Restore rehearsal failed' }
```

Set `REHEARSAL_DATABASE_URL` to a separate fresh disposable database before restoring. Run the unchanged migrator twice there and compare historical migration records and representative data fingerprints. Apply to the original database only after explicit approval. A successful migration adds live policy state. Rolling back application code alone would bypass that state. Any restore to an original environment requires an operator-reviewed recovery. Keep historical migration checksums intact.

## Start against the restored RBAC test database

Use the restored, migrated `skillconnect_rbac_test` database and the existing employee hashes in the Go launcher shell. If needed, update the shell's existing PostgreSQL URL to point to that restored database. Use a single loopback host and a PostgreSQL SSL mode that creates no fallbacks. Use `sslmode=disable` for the local non-TLS fixture.

```powershell
Set-Location 'C:\Users\Lenovo\Desktop\skillconnect-mvp\apps\api'
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw 'Load the restored test database URL first' }
$db = [uri]$env:DATABASE_URL
if ($db.Host -notin @('127.0.0.1', 'localhost') -or $db.AbsolutePath -cne '/skillconnect_rbac_test') {
    throw 'DATABASE_URL must point to the loopback skillconnect_rbac_test database'
}
$env:API_ADDR = '127.0.0.1:8080'
$env:SKILLCONNECT_MVP_ENABLED = 'true'
$env:SKILLCONNECT_MVP_RBAC_TEST = 'true'
go run -tags skillconnect_rbac_test ./cmd/server
```

Start Next.js using the [messaging-only service commands](mvp-delivery.md#exact-local-startup), with LiveKit settings unset. Keep the existing hashes and connection credentials. Sign in at `http://127.0.0.1:8080/login`. This launch procedure needs no additional provisioning or migration.

The Go build tag and the exact value `SKILLCONNECT_MVP_RBAC_TEST=true` are both required. In this mode the gateway accepts only `skillconnect_rbac_test`. Ordinary builds reject the test flag. Stop Go and run the following to clear test mode before starting the ordinary MVP with its own database URL.

```powershell
Remove-Item Env:SKILLCONNECT_MVP_RBAC_TEST -ErrorAction SilentlyContinue
```

## Role and employee checks

1. Open **Workspace Administration → Roles & Permissions**. Choose **Create new role**, enter a name, and type `020` in **Hierarchy rank**. Verify it reads `20`. Clearing the field is allowed while editing; saving requires an integer from 1 through 99.
2. Fill in the description and change the color and permission selections. Choose **Save Role**. Confirm the success message, blank name and description, cyan color, rank 30, and cleared permissions. Select the saved role in the role list to reopen it. Verify successful updates keep the saved values. Try to create the same role name twice and confirm the second form keeps its values and shows the server conflict.
3. Select **Workspace Owner** and confirm **System role — protected**, read-only permissions, and the owner-provisioning explanation. All provisioned system roles are protected by the backend.
4. In **Departments**, choose **Create department** and save a test department. Open its card, check the count and visible channels, and use **Add member** to add a test employee. Verify that **Remove** prompts before deleting the membership and its scoped role assignments.
5. In **Employees**, try the name, department, role and status filters. Choose **Manage** for Employee B, select **Department Head**, and choose the test department. Verify the membership check and server delegation preview. Choose **Assign role** and confirm. The result should show **Department · [department name]**.
6. For an Intern-only test, review every assignment and scope on Employee C first. Assigning **Intern** leaves Department Head, Team Lead, Employee and other existing roles in place. On the disposable test database, revoke individual assignments only when you intend to remove those grants. Review every scope and retest access in Employee C's session.
7. In **Audit Logs**, choose an authorized scope and expand an event. Try an action or date filter and use **Load older events** if available. Action and date apply to loaded events.
8. In **Channel Permissions**, choose an existing visible channel. Review the saved visibility, eligible roles and membership rules. Change a value, then choose **Cancel** to restore the saved policy. An unmanageable channel should explain why the editor is unavailable.
9. At a narrow viewport, verify that the role list stacks above the editor and each wide table scrolls inside its panel. Change conversations, reopen Admin and check the browser console for duplicate React keys or hydration errors.

The attachment permissions `attachment.upload`, `attachment.download`, and `attachment.delete` remain reserved and disabled. Future upload, download, and delete endpoints must check the corresponding enabled permission against the attachment's parent workspace and conversation in Go, verify current membership and confidentiality, and apply channel denials before granting access to stored files.

## Verify the Admin rail and Cancel

1. Sign in as the Owner. In the primary rail, verify the order **Home**, **Sidebar**, **Admin**. Tab to Admin to see the **Workspace Administration** tooltip. Verify the channel and DM sidebar has no administration entry.
2. Select **Admin**. Verify the five administration sections open in the main pane. Select a channel with policy-edit access before checking **Channel Permissions**.
3. In **Roles & Permissions**, change every field in **New custom role**. Choose **Cancel**, then keep editing to verify the draft remains. Choose **Cancel** again and confirm discard. Verify the blank name and description, default color and rank, and empty permission selection.
4. Open a saved custom role, change its fields, and confirm Cancel. The same role should remain selected with the last saved values. The Network panel should show no role write for any Cancel action.
5. With a dirty role, try another tab, Home, a conversation, **Back to workspace**, and Escape. Declining the prompt preserves the draft. Sidebar only toggles navigation and leaves the draft in place, including on narrow screens.
6. Sign in as an Intern in a separate browser and confirm Admin is absent and the Go roles endpoint returns 403. Using a disposable employee with temporary admin access, revoke that role from an Owner session while the employee has Admin open. Verify that permission refresh removes unauthorized controls and closes the panel if the employee has no administration capabilities left.
