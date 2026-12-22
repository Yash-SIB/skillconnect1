# Messaging API

Messaging routes require a trusted verifier. The loopback MVP uses its authenticated, same-origin session cookie. A deployment with a trusted gateway can supply a service assertion. The verifier supplies the employee UUID. Caller identity cannot be set through message fields.

All IDs are UUIDs. Requests with a JSON body require `Content-Type: application/json`, a single object containing supported fields, and a body of at most 64 KiB. Responses use JSON and `Cache-Control: no-store`.

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /api/v1/conversations` | `?workspace_id=<uuid>` | `200` with `{"conversations":[...]}`, newest conversation first |
| `POST /api/v1/conversations` | Channel or DM object below | `201` with a conversation, or `200` with the existing DM for the pair |
| `GET /api/v1/conversations/{id}/members` | No body | `200` with `{"members":[{"id":"<uuid>","display_name":"Alex"}]}` |
| `GET /api/v1/conversations/{id}/messages` | Optional `limit` and `cursor` query parameters | `200` with `{"messages":[...],"next_cursor":"<cursor>"}` |
| `POST /api/v1/conversations/{id}/messages` | `{"client_id":"<uuid>","body":"Hello team"}` | `201` with the saved message, or `200` with the original for an identical retry |

### Conversation objects

```json
{"workspace_id":"<uuid>","kind":"channel","name":"product-updates","visibility":"private"}
```

```json
{"workspace_id":"<uuid>","kind":"dm","peer_id":"<other employee uuid>"}
```

Responses also include the server-generated `id` and `created_at`. Channel names are lowercase, at most 64 characters, and use letters, digits, and single hyphens between words. Visibility must be `public` or `private`. A channel is created with the requester as its first member. Duplicate channel names return 409. A DM has two distinct employees in the same workspace. The response describes the peer from the requester's perspective.

### Messages and pagination

```json
{"id":"<uuid>","conversation_id":"<uuid>","sender_id":"<uuid>","client_id":"<uuid>","body":"Hello team","created_at":"2026-11-24T10:00:00Z"}
```

Message text must contain nonblank content, at most 4,000 Unicode code points, with no NUL bytes. Surrounding whitespace in valid text is stored as sent. Retry a send with the same `client_id` and exact body. Each key is scoped to the conversation and sender. Reusing the key for a different body or a deleted message returns 409.

Rich messages use the same `body` string in create, edit, history, and `message.created` / `message.updated` events. The string starts with `~skillconnect.rich.v1~` and a newline, then contains a JSON document with `type: "doc"` and a `content` array. Supported blocks are paragraphs, ordered and unordered lists, quotes, dividers, and code snippets. Supported inline content includes text, line breaks, and scoped employee mentions. The renderer accepts only supported structure and HTTP(S) links. The 4,000-code-point limit includes the prefix and JSON. Legacy text remains readable and editable.

An employee mention stores the target UUID and display name. On creation and edit the sender must be authorized to list conversation members, and the target must be an active employee who can view that conversation. Forwarding strips the source member identity and keeps the visible `@name` as text. A mention currently has no separate notification delivery. See [local composer verification](rich-composer.md).

Messages are returned newest first by `(created_at, id)`. The default limit is 50 and the maximum is 100. Pass the opaque, conversation-specific `next_cursor` unchanged as the `cursor` parameter to retrieve older messages. The final page omits `next_cursor`. Empty collections are arrays. Deleted messages remain in timeline order as identity-preserving placeholders with an empty body. Conversation and member lists are unpaged.

### Message actions

Use `/api/v1/conversations/{id}/messages/{message}` as the base path in the following table. All mutations use the existing authenticated gateway and conversation membership checks.

| Method and suffix | Request | Result |
| --- | --- | --- |
| `GET` | No body | Current message scoped to the authenticated viewer |
| `PATCH` | `{"body":"Revised text","action_version":1}` | `200` with the edited message, or `409` for a stale revision |
| `DELETE` | `{"action_version":1}` | `200` with the deleted placeholder |
| `PUT /reactions/{emoji}`, `DELETE /reactions/{emoji}` | URL-encoded Unicode emoji sequence | `200` with current counts and caller participation. Repeating a request has the same effect |
| `POST /forward` | `{"destination_id":"<uuid>","client_id":"<uuid>"}` | `201` with the destination message, or `200` on an identical retry |
| `PUT /personal/{kind}`, `DELETE /personal/{kind}` | JSON object for PUT, no body for DELETE | `204`. Kinds are `saved`, `muted`, `reminder`, and `todo` |
| `PUT /unread` | No body | `204`, deliberately mark unread starting at this message |
| `DELETE /unread?version=<uuid>` | Latest unread marker version | `204`. A stale mark-read cannot clear a newer marker |

Reactions accept Unicode Emoji 17.0 sequences. The server stores a fully-qualified form, so presentation-selector variants of the same emoji share a single reaction. Migration 0007 replaces the six-emoji constraint with a bounded storage check and keeps existing reaction rows and keys.

Include optional `parent_message_id` in the ordinary message POST to create a reply. The parent must exist in the same conversation. Retry with the same body and parent. Replies to deleted parents retain the parent ID and resolve its placeholder.

REST message fields include `action_version` and optional `edited_at`, `deleted_at`, `parent_message_id`, `forwarded_author`, `reactions` with `emoji`, `count`, `mine`, plus `can_edit` and `can_delete` when allowed. Own edit/delete require current read and send access and explicit RBAC grants. Migration 0006 enables the existing own-action permissions for built-in message-sending roles. Custom role grants require explicit assignment. Moderator deletion has no grant.

Forwarding copies a text snapshot and server-derived sender attribution. It requires source read access and destination send and read access in the same workspace. Sources must be public, non-department channels with no role eligibility requirement, override, protection, announcement-only restriction, or archive state. Attachments and previously forwarded messages are excluded. Forwarded snapshots retain their original attribution and cannot be edited.

`GET /api/v1/message-personal?workspace_id=<uuid>` returns only the authenticated employee's items. A reminder uses `due_at` in RFC 3339. A to-do requires `title`, with optional `due_at` and `completed`. Each kind has one item per employee per source message. Deleted or inaccessible sources return `available:false` with blank message and conversation IDs and title. `DELETE /api/v1/message-personal/{item}?workspace_id=<uuid>` lets the owner remove such an item by its opaque ID. Saved items reference the source without storing its body. Muted messages suppress reply notices for that parent.

`GET /api/v1/message-unread?workspace_id=<uuid>` returns the employee's readable markers with `conversation_id`, `message_id`, and `version`. The sidebar badge represents an intentional unread marker.

### Access and errors

- Every operation checks that the caller's employee account and workspace membership are active. Listing, reading, and sending also require active conversation membership, including for public channels. The channel management routes below support discovery, joining, and authorized member changes.
- Member lists expose active member IDs and display names. Adding or resolving a DM requires both employees to be active in the same workspace. Sending to a DM also checks that the peer is still active there. An active participant can still read past DM messages after the other employee's departure.
- PostgreSQL uses parameterized statements. Conversation creation and membership insertion are atomic. Message sends use the existing unique key with `ON CONFLICT` and a follow-up read under Read Committed to return the winner of a concurrent retry. [PostgreSQL transaction isolation](https://www.postgresql.org/docs/18/transaction-iso.html)

Errors use the shape `{"error":{"code":"not_found","message":"Resource not found"}}`. Statuses include 400 for validation, 401 for invalid or missing authentication, 403 for an unavailable workspace membership or inactive DM peer on send, 404 for a missing or inaccessible conversation or DM peer on creation, 409 for conflicts, 413 for an oversized body, and 415 for an unsupported content type. 500 and 503 return generic messages.

## In-app notification inbox

The authenticated employee supplies `workspace_id` on each route. `GET /api/v1/me/notification-inbox` returns `{"items":[{"id":"UUID","kind":"mention|reply|reminder","conversation_id":"UUID","message_id":"UUID","created_at":"RFC3339","read_at":null}],"unread":0}`. A read timestamp replaces `null` after marking an item read. The latest 100 visible items are returned, with an unread count across the entire visible inbox.

`PUT /api/v1/me/notification-inbox/{kind}/{id}/read` marks one visible item read and returns 204. `PUT /api/v1/me/notification-inbox/read` marks all currently visible items read and returns 204. Mutations are idempotent. A foreign, deleted, revoked, or future item cannot be marked singly and returns 404. The API exposes references only and clients use the existing authorized conversation message endpoint to open sources.

New message notifications are created in the message transaction, deduplicated per message and recipient, and signaled using the existing employee-only `message.personal_changed` event after commit. The event carries no notification body or source IDs. Reminders become visible at their due time and are refreshed periodically. Pause settings suppress alert badges while preserving inbox access.

## Workspace navigation

These routes require an authenticated employee and an active `workspace_id` membership.

| Route | Behavior |
| --- | --- |
| `GET /api/v1/me/starred` | Ordered array of viewable starred conversation UUIDs for the authenticated employee |
| `PUT /api/v1/me/starred/{conversation}` | Adds a star to an authorized channel or DM and returns 204 |
| `DELETE /api/v1/me/starred/{conversation}` | Removes the employee's star and returns 204 |
| `DELETE /api/v1/message-personal/saved` | Clears the employee's Saved entries in this workspace and returns 204 |
| `POST /api/v1/message-personal/{saved}/move-to-todo` | Atomically moves an accessible owned Saved entry to To-dos and returns 204. Existing to-do values are preserved |
| `GET /api/v1/employees/{id}/profile` | Minimal identity and availability under the same discovery policy as `GET /api/v1/employees` |

Personal lists may include a capped text `preview` and `sender` for accessible Saved and To-do entries. Both fields are absent for inaccessible sources. Employee discovery may include availability and authorized department names. Channel responses include `member_count` where member listing is permitted. Public discovery may include `can_join` when joining is allowed. Updates reuse owner-scoped `message.personal_changed` and `conversation.changed` socket invalidations. See [sidebar verification](sidebar-directories.md).

## Employee profile and notifications

All routes require an authenticated employee and active membership in `workspace_id`. Existing same-origin session and write-origin protections still apply.

| Route | Request and response |
| --- | --- |
| `GET /api/v1/me/profile` | Own profile, contact details, workspace joining date, department names, timezone, and notification preference |
| `PATCH /api/v1/me/profile` | Editable strings only, from `display_name`, `status`, `phone`, `biography`, and `timezone`. Returns updated own profile. Empty optional contact/status text clears the field |
| `GET /api/v1/members/{id}/profile` | Requires `conversation_id` in the same workspace. The caller must be allowed to read it and the subject must be allowed to view it. Returns only `id`, `display_name`, `availability`, and `status` |
| `PUT /api/v1/me/availability` | `{"availability":"away"}` (or `active`). Returns updated own profile |
| `GET /api/v1/me/notifications` | `{"paused_until":null}` or a future UTC timestamp |
| `PUT /api/v1/me/notifications/pause` | `{"paused_until":"<RFC3339 instant>"}` within 30 days. Returns the pause state |
| `DELETE /api/v1/me/notifications/pause` | Resumes alert presentation and returns `{"paused_until":null}` |
| `GET /api/v1/me/roles` | Read-only list of `assignment_id`, `name`, `scope`, and `scope_name`. Existing `GET /api/v1/me/permissions` returns effective workspace grants |

Personal state emits `{"version":1,"type":"profile.changed"}` only to that employee's authenticated sockets after commit. Public edits also emit `{"version":1,"type":"conversation.profiles_changed","conversation_id":"<uuid>"}` to authorized subscribers. Both are invalidations. Clients reload through authorized REST. See [employee profile verification](employee-profile.md).

## Real-time delivery

### Connect and subscribe

1. Connect to `GET /api/v1/ws` using the same `Authorization: Bearer <service assertion>` requirement as REST. In deployment, a trusted upgrade gateway validates the browser session and passes the service assertion. Browser WebSocket clients cannot set this header directly. Query parameters cannot authenticate a request. The current server returns 401 until the trusted verifier is configured.
2. Send one `Origin` header that matches an exact HTTP(S) origin in `WS_ALLOWED_ORIGINS`. Include the port if it is part of the origin. Missing, duplicate, or disallowed origins are refused with 403 for authenticated upgrade requests. An empty allowlist refuses all upgrades. Use WSS for deployed traffic.
3. Send a JSON text frame to subscribe. The server resolves the workspace from the conversation and checks active employee, workspace, and conversation membership before acknowledging.

```json
{"version":1,"type":"conversation.subscribe","conversation_id":"<uuid>"}
```

The acknowledgment is `{"version":1,"type":"conversation.subscribed","conversation_id":"<uuid>"}`. Use `conversation.unsubscribe` with the same request fields to remove a subscription. The reply type is `conversation.unsubscribed`. Errors use `{"version":1,"type":"error","code":"subscription_denied","conversation_id":"<uuid>"}` with the conversation field omitted for invalid input. Other error codes include `invalid_event`, `unsupported_event`, `subscription_unavailable`, and `subscription_limit`.

Sockets support up to eight connections per employee and 64 subscriptions per connection. Each socket has a 64-frame outbound queue. A full queue closes the slow connection with code `1013`. Inbound JSON messages are limited to 2 KiB and 20 per second per connection. The server pings every 15 seconds and applies a 35-second pong deadline. It revalidates the service assertion and subscriptions on heartbeats and before message delivery. A revoked or expired session or a lost subscription closes the connection. Clients need a fresh service assertion on reconnect.

### Version 1 events

```json
{
  "version": 1,
  "type": "message.created",
  "conversation_id": "<uuid>",
  "message": {
    "id": "<uuid>",
    "conversation_id": "<uuid>",
    "sender_id": "<uuid>",
    "client_id": "<uuid>",
    "body": "Hello team",
    "created_at": "2026-11-24T10:00:00Z"
  }
}
```

| Event | Version 1 payload | Status |
| --- | --- | --- |
| `message.created` | Envelope above with the persisted REST message | Published after commit to authorized subscribers |
| `message.updated`, `message.deleted`, `message.reactions_changed` | `version`, `type`, `conversation_id`, `message_id`, `action_version` | After commit. The authorized subscriber fetches viewer-specific state via REST |
| `conversation.unread_updated`, `message.personal_changed` | `version`, `type` | Employee-private invalidations. The browser refreshes personal state |
| `typing.started`, `typing.stopped` | `version`, `type`, `conversation_id`, `employee_id` | Contract only. The future server derives `employee_id` from authentication |

### Reconnect and recover

Reconnect with backoff and fresh authentication, subscribe again, and wait for the subscription acknowledgment. Fetch the newest REST history page and follow its cursors until it overlaps the history already held locally. Keep consuming live events during this fetch and merge both sources using the server-generated message `id`. An identical REST retry returns the existing message without publishing another event. Replies and forwards use `message.created`. Shared revision changes are merged by `action_version` so a stale page cannot replace a newer edit or deletion. Concurrent sends may arrive in a different order from REST history. Use the REST order `(created_at, id)` when displaying the merged timeline.

The hub runs in one process. It provides no replay buffer, delivery acknowledgment, cross-instance fanout, or durable delivery guarantee. A crash between database commit and publication, a full queue, a disconnect, or an unavailable authorization check can leave events undelivered. PostgreSQL history remains the recovery source. Authorization is checked immediately before each write. A revocation cannot retract a frame already in flight. A future outbox should record events in the same transaction as the message. A separate worker can then publish to shared pub/sub and route events through each instance's authorized hub. The current implementation has no Redis dependency.

### Browser client behavior

- The browser connects to the same-origin `/api/v1/ws` upgrade gateway using WSS outside loopback development. The browser handles WebSocket control-frame ping and pong. There is no JSON heartbeat. [WebSockets Standard](https://websockets.spec.whatwg.org/#ping-and-pong-frames)
- The client selects one conversation at a time and waits for each command acknowledgment before sending the next. A selection change stops applying old-conversation events immediately. Only validated `message.created` frames for the acknowledged selection enter the timeline. Validated revision events trigger a scoped detail fetch. Shared events omit viewer-specific reaction participation and personal items.
- Transient closes and 10-second connection or command timeouts trigger up to five exponential backoff retries with jitter. A connection that lasted at least 30 seconds resets the retry budget. Policy close `1008` stops automatic retry. Go currently uses that code for expired or revoked assertions, lost membership, and rate limits. The browser also cannot distinguish an HTTP handshake rejection from a network failure. The future gateway needs an authenticated way to refresh expiring assertions and distinguish expiry from revoked access before the client can renew policy-closed connections automatically. [Browser WebSocket error reporting](https://websockets.spec.whatwg.org/#feedback-from-the-protocol)
- After an acknowledgment, the client fetches up to ten REST pages of 100 rows from the newest page toward the oldest previously loaded REST row. It merges recovery and incoming frames by message ID while preserving the cursor for older history. If it reaches the cap or sees a repeated cursor before overlap or exhaustion, it displays an incomplete-recovery notice.
- The REST cursor walks older history. There is no snapshot token, durable event sequence, or server replay cursor. A commit whose history position is behind the recovery boundary, or a transaction that commits between those paginated reads, can leave a gap even when the client found overlap. Recovering from the latest page and deduplicating reduces gaps but cannot prove that no message was missed.

## Local DM calls

> The default API does not register the DM calling routes. This contract is available only in the [isolated local calling demo](local-calling.md#isolated-local-calling-demo).

These routes use the authenticated loopback MVP gateway. They require the same cookie and origin checks as messaging. Send a per-document UUID in the X-Call-Tab header. The server uses this value to coordinate tabs. Employee identity comes from the authenticated session.

| Method and path | Request | Success |
| --- | --- | --- |
| POST /api/v1/conversations/{id}/calls | JSON with client-generated UUID id and kind (voice or video) | 201 on creation or 200 on retry, JSON with call id |
| GET /api/v1/calls/active | No body | 200, active or recently finished snapshot, or an empty object |
| POST /api/v1/calls/{id}/accept | No body, callee only | 200, JSON with call id |
| POST /api/v1/calls/{id}/decline | No body, callee only | 200, JSON with call id |
| POST /api/v1/calls/{id}/cancel | No body, caller only | 200, JSON with call id |
| POST /api/v1/calls/{id}/end | No body, either participant | 200, JSON with call id |
| POST /api/v1/calls/{id}/token | No body, accepted call and winning tab only | 200, no-store JSON with url and token |

The active snapshot contains id, conversationId, kind, status, peer (display name), role (caller or callee), and owned (yes or no). The persisted call starts in ringing and may become accepted, declined, cancelled or missed. Either authorized participant may end an accepted call. The call UI derives connecting, connected and reconnecting states from LiveKit. A five-second outgoing cooldown and the busy check limit repeat ringing. The server permits one open call per employee and expires unanswered invitations after 30 seconds. Retry the original start UUID and call kind to recover the current result of an uncertain request. Already-applied actions return the current result when they can be reconciled for the requesting participant.

After commit the hub sends only the two employees the frame {"version":1,"type":"call.changed"}. A conversation subscription is unnecessary. The frame carries no call identifiers or employee data. Clients refetch the authenticated snapshot and reconcile duplicate or missed signals with REST. See the [local calling runbook](local-calling.md).

## Channel management

Authenticated channel creation accepts an optional `description` up to 500 Unicode characters. The server trims input, removes a leading #, lowercases channel names, and enforces uniqueness within each workspace. New channels record their creator and first member. Public channels are discoverable inside the authorized workspace. Message history and live events require explicit membership for either visibility.

| Method and path | Request | Success |
| --- | --- | --- |
| GET /api/v1/channels/discover | workspace_id query | 200 with channels eligible to join |
| GET /api/v1/conversations/{id}/channel-settings | Empty | 200 with can_manage, can_leave, optional creator_id, and eligible employees for a manager |
| POST /api/v1/conversations/{id}/channel-membership/join | Empty | 204 |
| POST /api/v1/conversations/{id}/channel-membership/leave | Empty | 204 |
| POST /api/v1/conversations/{id}/channel-membership/add | JSON with employee_id | 204 |
| POST /api/v1/conversations/{id}/channel-membership/remove | JSON with employee_id | 204 |

The existing members route lists active members. Active channel creators and channel members with workspace owner or admin roles can add and remove. A creator must remain a member in this release. Duplicate or inapplicable mutations return 409. Inaccessible channels and ineligible member targets return 404. A scoped, metadata-free channel.changed WebSocket event invalidates conversation and member lists after commit.

## Group meetings

> In default messaging mode, the authenticated snapshot reports `available: false`. Creating a meeting or requesting a token returns `503 media_unavailable`. The rest of this section applies to the isolated local demo.

| Method and path | Request | Success |
| --- | --- | --- |
| POST /api/v1/conversations/{id}/meetings | JSON kind voice or video | 201 with the new meeting, or 200 with the current meeting |
| GET /api/v1/conversations/{id}/meetings/active | Empty | 200 with available and meeting, where meeting can be null |
| POST /api/v1/meetings/{id}/token | Empty | 200 with url and a short-lived token |
| POST /api/v1/meetings/{id}/end | Empty | Organizer with `meeting.end` only. Returns 200 with room_closed true, or 202 with room_closed false and durable closure retries. Other active channel members receive 403. |

The meeting snapshot has id, conversation_id, kind, created_by, organizer, created_at, and can_end. All routes check active membership in the channel and workspace. Meeting start and admission serialize with member removal and end. A meeting token grants at most a two-minute admission window to the server-selected room. Voice grants allow microphone publication. Video grants also allow camera publication. Both require a separate screen-sharing grant to publish screen video. Both allow subscription. Ending requires organizer or channel-management permission. Leaving media is a local disconnect.

Version 1 meeting.changed includes conversation_id only. The hub targets active members and checks membership again before sending. Clients refetch the authorized snapshot after a notification, reconnect, or page refresh. [Local meeting runbook](channel-meetings.md)

## Employee discovery and direct messages

`GET /api/v1/employees?workspace_id=<uuid>&q=<display-name>` requires a valid employee session and active workspace membership. The optional `q` parameter is a case-insensitive literal display-name filter, limited to 100 Unicode characters after trimming. The result is sorted by display name and employee ID and limited to 40 rows. The signed-in employee, disabled users, and removed members are excluded.

```json
{"employees":[{"id":"<uuid>","display_name":"Alex"}]}
```

The route returns `401` for an unauthenticated request, `403` when the workspace is inaccessible, and `400` for invalid input. It returns no email or authentication attributes. Open a DM using the existing `POST /api/v1/conversations` direct-message request. The server validates both active workspace members and reuses the unique DM for their pair. After creation commits, a metadata-free `conversation.changed` WebSocket event with `version: 1` refreshes authenticated conversation lists for the two employees. Clients that missed the event recover through the existing list endpoint.

## Screen sharing grants

Direct call and channel meeting tokens authorize screen video in their existing LiveKit rooms. Voice and video calls can publish microphone. Camera is allowed for video. Screen video requires the room-specific screen-sharing grant. Screen audio is excluded. The LiveKit participants and track publications carry presentation state. No screen-sharing API or messaging socket is needed to start or stop capture.

## Role-based administration

All routes below require an authenticated session and an explicit workspace_id query parameter.

| Method and route | Purpose |
| --- | --- |
| GET /api/v1/me/permissions | Workspace permission keys |
| GET /api/v1/conversations/{id}/capabilities | Effective conversation operations |
| GET /api/v1/roles, GET /api/v1/roles/{id}, GET /api/v1/permissions | Role and permission metadata |
| POST /api/v1/roles, PATCH /api/v1/roles/{id}, DELETE /api/v1/roles/{id} | Manage custom roles |
| GET /api/v1/members, GET /api/v1/members/{id}/roles | Employee search and scoped assignments |
| POST /api/v1/members/{id}/roles, DELETE /api/v1/members/{id}/roles/{assignment} | Assign or revoke |
| POST /api/v1/members/{id}/activate, POST /api/v1/members/{id}/deactivate | Activate or suspend |
| GET /api/v1/departments, POST /api/v1/departments, PATCH /api/v1/departments/{id} | Manage departments |
| GET /api/v1/departments/{id}/overview | Scoped roster and visible channels |
| PUT/DELETE /api/v1/departments/{id}/members/{target} | Manage department membership |
| GET/PUT /api/v1/channels/{id}/permissions | Read or replace channel policy |
| PATCH /api/v1/channels/{id}, POST /api/v1/channels/{id}/archive | Update details or archive |
| GET /api/v1/audit-logs | Audit by optional department_id and before cursor |

Role payloads use name, description, color, rank, and permissions. The existing GET /api/v1/roles/{id} accepts optional assignment_employee_id and either department_id or channel_id to preview delegation. The returned role includes can_assign for this request. POST still checks the same policies against current database state. Role edits and channel policy replacements require the opaque revision returned by GET. A stale revision returns 409. Assignments use role_id and optionally one of department_id or channel_id. Channel policy uses visibility, department_id, protected, announcement_only, archived, required_roles, and overrides containing role_id, permission and allowed. Channel creation accepts optional department_id. Role and department mutations return an id. Operations without a response payload use 204. Audit pages return entries and next_cursor.

The version 1 permissions.updated socket event contains only version and type. Clients reload authenticated capabilities. LiveKit token responses additionally include can_share_screen. See [RBAC design](rbac-design.md) and [administration](rbac-administration.md).
## Employee and organization foundation (Phase 2)

The existing employee discovery and directory profile endpoints support an opt-in `view=organization` projection. Directory search supports name, designation, location and authorized department text, with department UUID, location, availability and offset filters. Responses carry `employees`, authorized `departments` and `locations` filter options, and `next_offset` (null on the final page). Each employee organization object exposes designation, office location and an authorized manager reference. The legacy DM-picker and conversation-profile projections retain their existing fields.

The own profile adds read-only organization information including the employment joining date, distinct from the workspace joining timestamp. The existing administration member list exposes the additional organization projection when the caller has both member.list and member.view. Organization-field writes remain unavailable pending approval of the existing reserved member.manage capability. No authorization grant changes are included. See [Employee and Organization Foundation](employee-organization.md) for exact data visibility, migration and testing details.
