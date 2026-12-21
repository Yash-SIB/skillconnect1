CREATE TABLE message_notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    message_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('mention', 'reply')),
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,
    UNIQUE (message_id, user_id),
    FOREIGN KEY (workspace_id, conversation_id, message_id)
        REFERENCES messages (workspace_id, conversation_id, id) ON DELETE CASCADE,
    FOREIGN KEY (workspace_id, user_id)
        REFERENCES workspace_members (workspace_id, user_id) ON DELETE CASCADE
);

CREATE INDEX message_notifications_inbox
    ON message_notifications (workspace_id, user_id, created_at DESC, id DESC);

ALTER TABLE personal_message_items ADD COLUMN reminder_read_at timestamptz;
