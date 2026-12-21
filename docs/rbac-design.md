# Role-based authorization

Go enforces authorization. The gateway authenticates employees and checks active membership and the session generation on every protected request. PostgreSQL evaluates assigned roles against the actual resource. Next.js uses the results to show valid controls.

| Role | Rank | Default scope and capabilities |
| --- | ---: | --- |
| Workspace Owner | 100 | Explicit workspace assignment. Roles, departments, employee status and audit. Channel administration requires channel access. |
| IT Administrator | 90 | Workspace operations and eligible lower-role delegation. Private content still requires membership and eligibility. |
| Department Head | 70 | Explicit department assignment. Department channel creation, membership and management, meetings, and scoped audit. |
| Team Lead | 60 | Department or channel assignment. Channel and meeting management within scope. |
| Employee | 40 | Baseline role. Directory, DMs, messages, calls, and eligible meetings. |
| Intern | 20 | Authorized messages, DMs, calls, and meeting participation. |
| Guest | 10 | Reserved without enabled grants. Guest onboarding is unavailable. |

Applicable grants from multiple roles combine. Role rank governs delegation. The exact grants and the reserved identifiers are in [the registry](../apps/api/migrations/0005_rbac.sql). To restrict an employee to Intern grants, assign Intern and revoke Employee.

## Evaluation and migration

Active authentication and workspace membership are mandatory. Conversation content additionally requires explicit membership. Role-restricted channels also require an applicable eligible role and stay out of public discovery. Channel denials override grants. Channel overrides can only affect channel content and media capabilities. Announcement posting requires a separate publisher grant. Archiving preserves authorized read access and denies new posting and media.

Administrative mutations acquire an exclusive workspace advisory lock, use workspace-scoped keys, and commit their audit entry together with the mutation. Transactional application writes that depend on policy take the shared lock. Delegation requires a strictly lower role rank and the ability to grant each permission within scope. Custom roles cannot carry role, account, or channel-policy administration. Owner assignment is operator-only.

Migration 0005 creates the role registry, assignments, departments, channel rules and audit records. Existing workspace members receive Employee. Active channel creators and legacy administrators receive Team Lead only in channels they already actively belong to and could manage. No existing employee is promoted to workspace owner or IT administrator. Existing visibility and posting policies are preserved.

## Revocation

Suspension advances the session generation so reactivating the employee cannot revive an old cookie. PostgreSQL policy checks run for WebSocket subscriptions, event delivery and heartbeats. After commit a metadata-free `permissions.updated` event refreshes the workspace projections over the existing socket.

LiveKit tokens include permission for `screen_share` only after a room-specific authorization check. Revocation retires affected rooms transactionally, denies further tokens and schedules closure using the existing workers. Room closure disconnects all participants. LiveKit 1.13.11 accepted earlier credentials after confirmed closure with automatic room creation disabled. The normal API build rejects all LiveKit configuration. The explicit synthetic local demo does not change the revocation guarantee. See [media admission and revocation](media-security.md). Uninterrupted handoff and immediate SFU-side revocation are deployment gaps.

The gateway, socket invalidation and room lifecycle are local and single-instance. Staging still needs a production identity gateway, HTTPS/WSS, reviewed database privileges and SFU admission controls. Guest onboarding, ownership transfer, permanent deletion, assignment expiry, audit export and unimplemented message or attachment actions remain unavailable.
