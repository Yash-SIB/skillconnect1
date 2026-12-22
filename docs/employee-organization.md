# Phase 2 — Employee and Organization Foundation

Starting checkpoint `f09748b` on `dev`, with a clean working tree. Both Apple Design review skills were available. The completed unified application shell, semantic design tokens and motion guidelines govern the new views.

## Updated delivery plan

The confirmed completion deadline is **5 January 2027**. Feature freeze is 2 January, final regression and acceptance testing is 3–4 January, and delivery is 5 January. Phase 2 closes with a database/API/frontend vertical slice and focused tests. Subsequent approved business modules should follow in small tested increments. LIA remains the final functional module after all other modules are complete and tested.

## Data model and permission decisions

| Requirement | Source |
| --- | --- |
| Stable employee identifier, name, work email | Existing `users` record |
| Workspace membership and access status | Existing `workspace_members`, user disablement and RBAC suspension |
| Department memberships | Existing `rbac_departments` and `rbac_department_members`, including their same-workspace foreign keys |
| Profile information | Existing `employee_profiles` |
| Designation, office location, employment joining date, manager | Migration `0011_employee_organization.sql`, on the existing workspace membership row |

The organization fields are workspace-specific. Designation and location are bounded text, with no unverified job-title or office catalog. Joining date is a date rather than a timezone-sensitive instant. It remains distinct from the existing workspace admission timestamp. Empty records remain unknown. The manager is a stable employee UUID referenced by a composite workspace/member foreign key. Self-reporting and cycles are rejected by database constraints and a serialized recursive reporting-line check. Deactivation preserves historical relationships and hides unavailable managers from coworker discovery. Access status remains an authentication/membership concept. Employment status classifications and lifecycle policy require team-lead confirmation.

The user explicitly confirmed that organization fields must remain read-only pending approval. The existing `member.manage` permission remains disabled. No new grants or write routes are introduced. Existing department changes and role/activation actions retain their existing permissions, transaction locks and audit infrastructure. Job designation never grants an authorization role. Production population requires an approved authoritative source and an operator-reviewed import process.

## API and interface

`GET /api/v1/employees?workspace_id=…&view=organization` extends the existing authenticated employee discovery route. It returns up to 40 discoverable coworkers, workspace-authorized department and location options, and `next_offset` for pagination. Supported optional parameters are `q` (literal name/designation/location/visible department matching, at most 100 Unicode characters), `department_id` (UUID), `office_location` (case-insensitive exact match), `availability` (`active` or `away`), and nonnegative `offset`. Discovery requires `dm.discover_members`, an active workspace membership, and a discoverable target. Department filters and projection evaluate `department.view`. Managers are shown only when the target manager is independently discoverable in the same workspace. The existing DM picker query retains its original name-only projection.

Organization fields in People and the existing `/api/v1/employees/{id}/profile?view=organization` are designation, office location and eligible manager identity. The directory profile includes only coworker-visible organization and authorized department names along with the limited identity/availability projection. The legacy discovery profile response and conversation profile route remain limited to their previous fields. Work email, phone, biography, employment joining date and notification settings are excluded from coworker discovery. Own profile adds `organization.employment_joined_on`, and the existing administration member list adds the organization projection only with `member.view`, in addition to existing `member.list` enforcement. No private HR data is introduced. Read-only fields are displayed in the existing Me/profile/settings, People, administration and Home views. Home uses persisted designation and department context. Search, filters, pagination and load/error/empty states reuse the existing components. No workspace, socket, call or meeting keys or lifecycle services change.

## Migration and deployment rehearsal

Migration 0011 adds nullable fields to preserve unknown organization values on existing records. It adds a same-workspace manager foreign key, self-reporting check, reporting-line trigger and lookup indexes. Historical migrations remain intact. For an explicitly approved deployment, back up the target, rehearse restoration in a separate database, verify migration history, pause writes, and use the existing Go migrator from `apps/api` with the reviewed target `DATABASE_URL`. A first run from 0010 applies one migration and a second run applies zero. Verify preserved membership and profile records and correct API reads before resuming service. The application must be deployed with the corresponding migrated schema. No permanent database migration is authorized in this phase.

For later deployment review, the commands in the verified database environment are:

```powershell
Set-Location 'C:\Users\Lenovo\Desktop\skillconnect-mvp\apps\api'
# Load DATABASE_URL only after the operator has verified the approved target database.
go run ./cmd/migrate
go run ./cmd/migrate
```

The migrator checks every historical checksum, uses the existing migration lock, and records each migration atomically. The disposable upgrade rehearsal applied one migration, then zero on the repeated command. The fresh-schema test applied all eleven migrations. A separate upgrade test applied the ten historical migrations, inserted synthetic membership records, applied 0011, verified their original joining dates and null organization fields, and repeated the migration. It also rejected same-employee and cross-workspace managers, sequential cycles, and competing concurrent reporting-line changes that would form a cycle. Existing `member.manage` remains disabled.

## Verification and corrected failures

The first Go command encountered the inaccessible default build cache. The subsequent runs used a workspace-local ignored cache. The first frontend build failed TypeScript narrowing of the extended directory profile; the corrected typed guard passed the production build. The initial database test run additionally identified two issues: the fixture-only verifier accepted only the original three synthetic employees, and the legacy directory profile had gained extra response fields. The organization test verifier now explicitly accepts its additional synthetic identities, and the organization profile is opt-in via `view=organization`. The original legacy response assertion was preserved. All corrected backend checks passed. The original failing JSON results and final successful results remain in the ignored Phase 2 evidence directory.

| Check | Actual result |
| --- | --- |
| Go suite with synthetic PostgreSQL | PASS, 37 top-level tests and 70 subtests, zero failures or test skips |
| Go vet | PASS |
| Additional targeted authorization and migration tests | PASS, including `member.list` without `member.view` and concurrent reporting-cycle rejection |
| Frontend unit tests | PASS, 59 tests, zero failures or skips |
| ESLint, TypeScript, Next.js production build | PASS |
| Organization browser fixture | PASS, actual Home context, designation search, department/location filters, directory/own profiles, DM return, read-only admin projection and API denial |
| Targeted organization browser rerun | PASS, 44 eligible coworkers across 40- and 4-row pages, previous-page return, designation-only search, conflicting filters and empty result |
| Existing directory regression | PASS, responsive, loading/empty/error/retry, keyboard and channel navigation |
| Employee profile, rich composer and message actions | PASS |
| Administration and RBAC | PASS, including revocation and direct API denial |
| Unified navigation, messaging and notifications | PASS, all seven viewport widths and short viewport, keyboard, reduced motion, drafts, socket and subscription continuity, reconnect and notification inbox |

The complete prior Phase 1.2C synthetic media regression passed twice, including the existing intentional-abort and publisher-channel diagnostic assertions. Phase 2 only changes organization and profile read projections and their views. Workspace identity, room keys, media and socket lifecycle, authorization grants and production media restrictions are unchanged. Those verified media results remain applicable. The previously observed intermittent teardown diagnostic and production media admission/revocation acceptance remain open, along with production identity and full accessibility/physical-device acceptance.

Synthetic evidence is in ignored `local-private/phase-2-f09748b/` (including `go-test.jsonl`, `go-test-final.jsonl`, `results-organization.json`, `results-organization-retry.json` and per-scenario browser logs). The screenshots under `screenshots/organization/` and `screenshots/organization-retry/` include Home, desktop/mobile directory, coworker profile, own profile and administration. The final targeted test used 45 synthetic employee records (the three-account fixture plus 42 generated coworkers), with the signed-in employee excluded from search. The original five completed browser suites were reused after checking their exit results. The added verification changed only a browser test and this documentation, so the existing production build and backend regression results remained applicable.

All browser scenarios used independently cloned databases from the verified Phase 2 disposable template. After resumption, the remaining PostgreSQL process was identified by normalized absolute data directory, loopback port 55459 and its Phase 2 database. Following the targeted pagination run, the same identity and 45 synthetic employee count were confirmed before shutdown. All owned Next.js, gateway, PostgreSQL and browser automation processes are stopped; ports 55459, 13001, 18081, 17880 and UDP 17882 are clear. No permanent database access, migration, package installation, production authentication or media restriction change occurred. No production employee information or database dumps are added to Git.

Final Git review on `dev` at `f09748b` (local `origin/dev` aligned) confirmed 21 modified tracked files and seven new migration, source, test and documentation files, for 28 commit-eligible paths. The tracked diff is 268 insertions and 53 deletions; the seven new files are still unstaged. Historical SQL migrations, dependency manifests and lockfiles are unchanged. Git whitespace checks and a credential-pattern scan of added content passed. The index is empty and all fixture artifacts remain ignored. Phase 2 is ready for review and commit within the approved read-only scope. No staging, commit, push or Phase 3 implementation was performed.

## Next phase — Home Dashboard and Feed

Confirm the employee source of truth, reporting hierarchy and office catalog, organization edit authorization, employment lifecycle definitions, and any definition of a new joiner or primary department for employees with multiple memberships. Reuse the current Home and authorized organization projection for the dashboard. Implement approved social-feed content, visibility, author identity and persistence in a separate vertical slice, with its own API/authorization and browser regression. Attendance, Leave, Tracker, OKRs and other business workflows follow their approved requirements. Do not infer counts or metrics from unavailable records.
