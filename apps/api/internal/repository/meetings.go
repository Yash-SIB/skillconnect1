package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

const meetingColumns = "m.id::text,m.conversation_id::text,m.workspace_id::text,m.kind,m.created_by::text,u.display_name,m.created_at,m.ended_at"

func readMeeting(row pgx.Row, employee string, admin bool) (service.Meeting, error) {
	var m service.Meeting
	err := row.Scan(&m.ID, &m.ConversationID, &m.WorkspaceID, &m.Kind, &m.CreatedBy, &m.Organizer, &m.CreatedAt, &m.EndedAt)
	m.CanEnd = admin || m.CreatedBy == employee
	return m, err
}

func (r Messaging) ChannelMeeting(ctx context.Context, actor, channel, kind string) (*service.Meeting, bool, error) {
	var result *service.Meeting
	created := false
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		access, err := lockChannel(ctx, tx, actor, channel, true)
		if err != nil {
			return err
		}
		permission := "meeting.join"
		if kind != "" {
			permission = "meeting.start"
		}
		if err := authz.RequireConversation(ctx, tx, actor, channel, permission); err != nil {
			if kind == "" && errors.Is(err, service.ErrNotFound) {
				return nil
			}
			return err
		}
		canManage, err := authz.Conversation(ctx, tx, actor, channel, "meeting.manage")
		if err != nil {
			return err
		}
		query := "SELECT " + meetingColumns + " FROM channel_meetings m JOIN users u ON u.id=m.created_by WHERE m.conversation_id=$1 AND m.ended_at IS NULL"
		meeting, err := readMeeting(tx.QueryRow(ctx, query, channel), actor, canManage)
		if errors.Is(err, pgx.ErrNoRows) {
			if kind == "" {
				return nil
			}
			if _, err = tx.Exec(ctx, `INSERT INTO channel_meetings(workspace_id,conversation_id,created_by,kind) VALUES($1,$2,$3,$4)`, access.workspace, channel, actor, kind); err != nil {
				return err
			}
			created = true
			meeting, err = readMeeting(tx.QueryRow(ctx, query, channel), actor, canManage)
		}
		if err == nil {
			result = &meeting
		}
		return err
	})
	return result, created, err
}

func (r Messaging) meetingOperation(ctx context.Context, actor, id string, run func(pgx.Tx, service.Meeting) error) (service.Meeting, error) {
	var meeting service.Meeting
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		var channel string
		err := tx.QueryRow(ctx, "SELECT conversation_id::text FROM channel_meetings WHERE id=$1", id).Scan(&channel)
		if errors.Is(err, pgx.ErrNoRows) {
			return service.ErrNotFound
		}
		if err != nil {
			return err
		}
		if _, err := lockChannel(ctx, tx, actor, channel, true); err != nil {
			return err
		}
		canManage, err := authz.Conversation(ctx, tx, actor, channel, "meeting.manage")
		if err != nil {
			return err
		}
		meeting, err = readMeeting(tx.QueryRow(ctx, "SELECT "+meetingColumns+" FROM channel_meetings m JOIN users u ON u.id=m.created_by WHERE m.id=$1 FOR UPDATE OF m", id), actor, canManage)
		if err != nil {
			return err
		}
		return run(tx, meeting)
	})
	return meeting, err
}

func (r Messaging) GrantMeeting(ctx context.Context, actor, id string, prepare func(context.Context, string) error) (service.Meeting, string, error) {
	var name string
	var screen bool
	meeting, err := r.meetingOperation(ctx, actor, id, func(tx pgx.Tx, m service.Meeting) error {
		if m.EndedAt != nil {
			return service.ErrConflict
		}
		if err := authz.RequireConversation(ctx, tx, actor, m.ConversationID, "meeting.join"); err != nil {
			return err
		}
		var err error
		screen, err = authz.Conversation(ctx, tx, actor, m.ConversationID, "call.screen_share")
		if err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, "SELECT display_name FROM users WHERE id=$1", actor).Scan(&name); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO channel_meeting_grants(meeting_id,workspace_id,conversation_id,employee_id,screen_granted)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(meeting_id,employee_id)
        DO UPDATE SET screen_granted=channel_meeting_grants.screen_granted OR excluded.screen_granted`, id, m.WorkspaceID, m.ConversationID, actor, screen); err != nil {
			return err
		}
		// Serialize recreation of an empty SFU room with meeting termination.
		return prepare(ctx, id)
	})
	meeting.ScreenShare = screen
	return meeting, name, err
}

func (r Messaging) EndMeeting(ctx context.Context, actor, id string) (service.Meeting, error) {
	return r.meetingOperation(ctx, actor, id, func(tx pgx.Tx, m service.Meeting) error {
		if err := authz.RequireConversation(ctx, tx, actor, m.ConversationID, "meeting.end"); err != nil {
			return err
		}
		if !m.CanEnd {
			return service.ErrForbidden
		}
		if m.EndedAt != nil {
			return nil
		}
		_, err := tx.Exec(ctx, "UPDATE channel_meetings SET ended_at=now(),ended_by=$2 WHERE id=$1", id, actor)
		return err
	})
}

func (r Messaging) RetireInvalidMeetings(ctx context.Context) ([]service.Meeting, error) {
	rows, err := r.Pool.Query(ctx, `UPDATE channel_meetings m SET ended_at=now()
      WHERE m.ended_at IS NULL AND (m.created_at < now()-interval '2 hours' OR EXISTS (
        SELECT 1 FROM conversation_members cm JOIN workspace_members wm
          ON wm.workspace_id=cm.workspace_id AND wm.user_id=cm.user_id JOIN users u ON u.id=cm.user_id
        WHERE cm.workspace_id=m.workspace_id AND cm.conversation_id=m.conversation_id
          AND (cm.user_id=m.created_by OR EXISTS (SELECT 1 FROM channel_meeting_grants g
            WHERE g.meeting_id=m.id AND g.employee_id=cm.user_id))
          AND (NOT rbac_conversation_can(cm.user_id,m.conversation_id,'meeting.join')
            OR EXISTS (SELECT 1 FROM channel_meeting_grants sg WHERE sg.meeting_id=m.id AND sg.employee_id=cm.user_id
             AND sg.screen_granted AND NOT rbac_conversation_can(cm.user_id,m.conversation_id,'call.screen_share')))))
        RETURNING m.id::text,m.conversation_id::text,m.workspace_id::text`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (service.Meeting, error) {
		var m service.Meeting
		err := row.Scan(&m.ID, &m.ConversationID, &m.WorkspaceID)
		return m, err
	})
}

func (r Messaging) PendingMeetingClosures(ctx context.Context) ([]string, error) {
	rows, err := r.Pool.Query(ctx, `SELECT id::text FROM channel_meetings WHERE ended_at IS NOT NULL AND room_closed_at IS NULL ORDER BY ended_at LIMIT 20`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func (r Messaging) MarkMeetingClosed(ctx context.Context, id string) error {
	_, err := r.Pool.Exec(ctx, "UPDATE channel_meetings SET room_closed_at=now() WHERE id=$1 AND ended_at IS NOT NULL AND room_closed_at IS NULL", id)
	return err
}

func (r Messaging) MeetingRecipients(ctx context.Context, workspace, id string) ([]string, error) {
	rows, err := r.Pool.Query(ctx, `SELECT cm.user_id::text FROM conversation_members cm
      JOIN workspace_members wm ON (wm.workspace_id,wm.user_id)=(cm.workspace_id,cm.user_id)
      JOIN users u ON u.id=cm.user_id
      WHERE cm.workspace_id=$1 AND cm.conversation_id=$2 AND cm.left_at IS NULL
        AND rbac_conversation_can(cm.user_id,cm.conversation_id,'meeting.join')`, workspace, id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}
