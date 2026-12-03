package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"skillconnect/api/internal/service"
)

type channelAccess struct {
	workspace, visibility, creator string
	admin                          bool
}

// The channel row serializes membership mutations and meeting admission.
func lockChannel(ctx context.Context, tx pgx.Tx, employee, channel string, requireMember bool) (channelAccess, error) {
	var access channelAccess
	err := tx.QueryRow(ctx, `
        SELECT c.workspace_id::text,c.channel_visibility,
          COALESCE(c.channel_creator=$2,false) OR wm.role IN ('owner','admin'), COALESCE(c.channel_creator::text,'')
        FROM conversations c JOIN workspace_members wm ON wm.workspace_id=c.workspace_id
        JOIN users u ON u.id=wm.user_id
        WHERE c.id=$1 AND wm.user_id=$2 AND c.kind='channel'
        AND wm.removed_at IS NULL AND u.disabled_at IS NULL
        FOR NO KEY UPDATE OF c FOR SHARE OF wm,u`, channel, employee).Scan(&access.workspace, &access.visibility, &access.admin, &access.creator)
	if errors.Is(err, pgx.ErrNoRows) {
		return access, service.ErrNotFound
	}
	if err == nil && requireMember {
		_, err = requireConversationMember(ctx, tx, employee, channel)
	}
	return access, err
}

func (r Messaging) DiscoverChannels(ctx context.Context, employee, workspace string) ([]service.Conversation, error) {
	var found []service.Conversation
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := requireWorkspaceMember(ctx, tx, employee, workspace); err != nil {
			return err
		}
		// Public channels are discoverable only inside the authorized workspace.
		rows, err := tx.Query(ctx, `SELECT `+conversationColumns+`
            FROM conversations c WHERE c.workspace_id=$2 AND c.kind='channel' AND c.channel_visibility='public'
            AND NOT EXISTS(SELECT 1 FROM conversation_members m WHERE m.workspace_id=c.workspace_id
              AND m.conversation_id=c.id AND m.user_id=$1 AND m.left_at IS NULL)
            ORDER BY c.channel_name`, employee, workspace)
		if err != nil {
			return err
		}
		found, err = pgx.CollectRows(rows, pgx.RowToStructByPos[service.Conversation])
		return err
	})
	return found, err
}

func (r Messaging) ChannelSettings(ctx context.Context, employee, channel string) (service.ChannelSettings, error) {
	result := service.ChannelSettings{Employees: []service.Member{}}
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		access, err := lockChannel(ctx, tx, employee, channel, true)
		if err != nil {
			return err
		}
		result.CanManage = access.admin
		result.CreatorID = access.creator
		result.CanLeave = employee != access.creator
		if !access.admin {
			return nil
		}
		rows, err := tx.Query(ctx, `SELECT u.id::text,u.display_name FROM workspace_members w JOIN users u ON u.id=w.user_id
          WHERE w.workspace_id=$1 AND w.removed_at IS NULL AND u.disabled_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM conversation_members m WHERE m.workspace_id=$1 AND m.conversation_id=$2
            AND m.user_id=u.id AND m.left_at IS NULL) ORDER BY u.display_name,u.id`, access.workspace, channel)
		if err != nil {
			return err
		}
		result.Employees, err = pgx.CollectRows(rows, pgx.RowToStructByPos[service.Member])
		return err
	})
	return result, err
}

func (r Messaging) ChangeChannelMember(ctx context.Context, actor, channel, target, action string) (string, string, error) {
	var workspace, retired string
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		access, err := lockChannel(ctx, tx, actor, channel, action != "join")
		if err != nil {
			return err
		}
		workspace = access.workspace
		switch action {
		case "join", "add":
			if action == "join" && (actor != target || access.visibility != "public") {
				return service.ErrNotFound
			}
			if action == "add" && !access.admin {
				return service.ErrForbidden
			}
			if actor != target {
				if err := requireWorkspaceMember(ctx, tx, target, workspace); err != nil {
					if errors.Is(err, service.ErrForbidden) {
						return service.ErrNotFound
					}
					return err
				}
			}
			tag, err := tx.Exec(ctx, `INSERT INTO conversation_members (workspace_id,conversation_id,user_id,conversation_kind)
              VALUES ($1,$2,$3,'channel') ON CONFLICT (workspace_id,conversation_id,user_id)
              DO UPDATE SET left_at=NULL,joined_at=now() WHERE conversation_members.left_at IS NOT NULL`, workspace, channel, target)
			if err == nil && tag.RowsAffected() == 0 {
				return service.ErrConflict
			}
			return err
		case "leave", "remove":
			if action == "leave" && actor != target || action == "remove" && !access.admin {
				return service.ErrForbidden
			}
			tag, err := tx.Exec(ctx, `UPDATE conversation_members m SET left_at=now() FROM conversations c
              WHERE m.workspace_id=$1 AND m.conversation_id=$2 AND m.user_id=$3 AND m.left_at IS NULL
              AND c.id=m.conversation_id AND c.channel_creator IS DISTINCT FROM m.user_id`, workspace, channel, target)
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				return service.ErrConflict
			}
			err = tx.QueryRow(ctx, `UPDATE channel_meetings s SET ended_at=now(),ended_by=$4
              WHERE workspace_id=$1 AND conversation_id=$2 AND ended_at IS NULL
              AND (created_by=$3 OR EXISTS(SELECT 1 FROM channel_meeting_grants g WHERE g.meeting_id=s.id AND g.employee_id=$3))
              RETURNING s.id::text`, workspace, channel, target, actor).Scan(&retired)
			if errors.Is(err, pgx.ErrNoRows) {
				return nil
			}
			return err
		default:
			return service.InputError("Unknown membership action")
		}
	})
	return workspace, retired, err
}
