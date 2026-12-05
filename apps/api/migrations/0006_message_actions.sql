ALTER TABLE messages
    ADD COLUMN parent_message_id uuid,
    ADD COLUMN forwarded_from_id uuid,
    ADD COLUMN forwarded_author text,
    ADD COLUMN original_body_hash bytea,
    ADD COLUMN action_version integer NOT NULL DEFAULT 1 CHECK (action_version > 0),
    ADD CONSTRAINT messages_reply_same_conversation FOREIGN KEY (workspace_id, conversation_id, parent_message_id)
        REFERENCES messages (workspace_id, conversation_id, id),
    ADD CONSTRAINT messages_forward_origin FOREIGN KEY (forwarded_from_id) REFERENCES messages (id),
    ADD CONSTRAINT messages_forward_attribution CHECK ((forwarded_from_id IS NULL) = (forwarded_author IS NULL));

CREATE TABLE message_reactions (
    workspace_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    user_id uuid NOT NULL,
    emoji text NOT NULL CHECK (emoji IN ('👍','❤️','😂','🎉','👀','✅')),
    PRIMARY KEY (message_id, emoji, user_id),
    FOREIGN KEY (workspace_id, conversation_id, message_id) REFERENCES messages (workspace_id, conversation_id, id),
    FOREIGN KEY (workspace_id, conversation_id, user_id) REFERENCES conversation_members (workspace_id, conversation_id, user_id)
);

CREATE TABLE personal_message_items (
    workspace_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    message_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('saved','reminder','todo','muted')),
    id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    title text NOT NULL DEFAULT '' CHECK (length(title) <= 180),
    due_at timestamptz,
    completed boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id, kind, message_id),
    FOREIGN KEY (workspace_id, conversation_id, user_id) REFERENCES conversation_members (workspace_id, conversation_id, user_id),
    FOREIGN KEY (workspace_id, conversation_id, message_id) REFERENCES messages (workspace_id, conversation_id, id),
    CHECK ((kind <> 'reminder' OR due_at IS NOT NULL) AND (kind <> 'todo' OR length(btrim(title)) > 0))
);
CREATE INDEX personal_reminders_due ON personal_message_items (workspace_id, user_id, due_at) WHERE kind = 'reminder';

ALTER TABLE read_receipts ADD COLUMN unread_from_message_id uuid,
    ADD COLUMN marker_version uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD CONSTRAINT read_receipts_unread_message FOREIGN KEY (workspace_id, conversation_id, unread_from_message_id)
        REFERENCES messages (workspace_id, conversation_id, id);

-- Enable author-only actions for the built-in roles that already send messages.
-- Custom roles require explicit grants; no role receives moderator deletion.
UPDATE rbac_permissions SET enabled = true WHERE key IN ('message.edit_own', 'message.delete_own');
INSERT INTO rbac_system_grants (system_key, permission)
SELECT system_key, actions.permission FROM rbac_system_grants
CROSS JOIN (VALUES ('message.edit_own'), ('message.delete_own')) AS actions(permission)
WHERE rbac_system_grants.permission = 'message.send';
