ALTER TABLE conversations ADD COLUMN channel_description text NOT NULL DEFAULT ''
    CHECK (length(channel_description) <= 500 AND (kind = 'channel' OR channel_description = '')),
    ADD COLUMN channel_creator uuid,
    ADD CONSTRAINT channel_creator_workspace_fk FOREIGN KEY (workspace_id,channel_creator)
        REFERENCES workspace_members(workspace_id,user_id),
    ADD CONSTRAINT channel_creator_kind CHECK (kind = 'channel' OR channel_creator IS NULL);

CREATE TABLE channel_meetings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    conversation_kind text NOT NULL DEFAULT 'channel' CHECK (conversation_kind = 'channel'),
    created_by uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('voice','video')),
    created_at timestamptz NOT NULL DEFAULT now(),
    ended_at timestamptz,
    ended_by uuid,
    room_closed_at timestamptz,
    UNIQUE (id, workspace_id, conversation_id),
    FOREIGN KEY (workspace_id,conversation_id,conversation_kind) REFERENCES conversations(workspace_id,id,kind),
    FOREIGN KEY (workspace_id,conversation_id,created_by) REFERENCES conversation_members(workspace_id,conversation_id,user_id),
    FOREIGN KEY (workspace_id,ended_by) REFERENCES workspace_members(workspace_id,user_id),
    CHECK (ended_at IS NOT NULL OR (ended_by IS NULL AND room_closed_at IS NULL))
);
CREATE UNIQUE INDEX channel_one_active_meeting ON channel_meetings(conversation_id) WHERE ended_at IS NULL;
CREATE INDEX meeting_pending_closure ON channel_meetings(ended_at) WHERE ended_at IS NOT NULL AND room_closed_at IS NULL;

-- Grants track authorization for revocation. LiveKit supplies attendance.
CREATE TABLE channel_meeting_grants (
    meeting_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    PRIMARY KEY (meeting_id,employee_id),
    FOREIGN KEY (meeting_id,workspace_id,conversation_id) REFERENCES channel_meetings(id,workspace_id,conversation_id),
    FOREIGN KEY (workspace_id,conversation_id,employee_id) REFERENCES conversation_members(workspace_id,conversation_id,user_id)
);
