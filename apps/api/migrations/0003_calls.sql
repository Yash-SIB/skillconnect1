
CREATE TABLE calls (
 id uuid PRIMARY KEY,
 conversation_id uuid NOT NULL REFERENCES conversations(id),
 caller_id uuid NOT NULL REFERENCES users(id),
 callee_id uuid NOT NULL REFERENCES users(id),
 caller_tab text NOT NULL,
 callee_tab text,
 kind text NOT NULL CHECK (kind IN ('voice','video')),
 status text NOT NULL CHECK (status IN ('ringing','accepted','declined','cancelled','missed','ended')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now() + interval '30 seconds',
 answered_at timestamptz,
 ended_at timestamptz,
 room_closed_at timestamptz,
 CHECK (caller_id <> callee_id)
);
CREATE UNIQUE INDEX calls_open_dm ON calls(conversation_id) WHERE status IN ('ringing','accepted');
CREATE INDEX calls_caller_history ON calls(caller_id,created_at DESC);
CREATE INDEX calls_callee_history ON calls(callee_id,created_at DESC);
CREATE INDEX calls_ringing_expiry ON calls(expires_at) WHERE status='ringing';

CREATE VIEW call_dm_members AS
SELECT c.id AS conversation_id, a.id AS low_id, b.id AS high_id,
       a.display_name AS low_name, b.display_name AS high_name
FROM conversations c
JOIN users a ON a.id=c.dm_user_low AND a.disabled_at IS NULL
JOIN users b ON b.id=c.dm_user_high AND b.disabled_at IS NULL
JOIN workspace_members wa ON wa.workspace_id=c.workspace_id AND wa.user_id=a.id AND wa.removed_at IS NULL
JOIN workspace_members wb ON wb.workspace_id=c.workspace_id AND wb.user_id=b.id AND wb.removed_at IS NULL
JOIN conversation_members ca ON ca.workspace_id=c.workspace_id AND ca.conversation_id=c.id AND ca.user_id=a.id AND ca.left_at IS NULL
JOIN conversation_members cb ON cb.workspace_id=c.workspace_id AND cb.conversation_id=c.id AND cb.user_id=b.id AND cb.left_at IS NULL
WHERE c.kind='dm';
