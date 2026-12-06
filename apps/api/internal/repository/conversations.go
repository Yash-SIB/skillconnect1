package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

type Messaging struct {
	Pool *pgxpool.Pool
}

const conversationColumns = `c.id::text, c.workspace_id::text, c.kind,
	COALESCE(c.channel_name, ''), COALESCE(c.channel_visibility, ''),
	COALESCE(CASE WHEN c.dm_user_low = $1 THEN c.dm_user_high ELSE c.dm_user_low END::text, ''),
	c.channel_description, c.created_at,
	rbac_conversation_can($1,c.id,'send') AND rbac_conversation_can($1,c.id,'read')
	AND (c.kind<>'dm' OR EXISTS (SELECT 1 FROM workspace_members w JOIN users u ON u.id=w.user_id
		WHERE w.workspace_id=c.workspace_id
		AND w.user_id=CASE WHEN c.dm_user_low=$1 THEN c.dm_user_high ELSE c.dm_user_low END
		AND w.removed_at IS NULL AND NOT w.rbac_suspended AND u.disabled_at IS NULL)),
	c.kind='channel' AND c.channel_visibility='public' AND c.archived_at IS NULL AND rbac_can($1,c.workspace_id,'channel.join',c.department_id,c.id)
	AND NOT EXISTS (SELECT 1 FROM rbac_channel_roles p WHERE p.workspace_id=c.workspace_id AND p.channel_id=c.id),
	CASE WHEN c.kind='channel' AND rbac_conversation_can($1,c.id,'channel.member.list') THEN (
		SELECT count(*) FROM conversation_members member WHERE member.workspace_id=c.workspace_id
		AND member.conversation_id=c.id AND member.left_at IS NULL AND rbac_conversation_can(member.user_id,c.id,'view')
	) END`

func (r Messaging) ListConversations(ctx context.Context, employeeID, workspaceID string) ([]service.Conversation, error) {
	var result []service.Conversation
	err := pgx.BeginTxFunc(ctx, r.Pool, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		if err := requireWorkspaceMember(ctx, tx, employeeID, workspaceID); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT `+conversationColumns+`
			FROM conversations c JOIN conversation_members m ON
				m.workspace_id = c.workspace_id AND m.conversation_id = c.id
			WHERE m.user_id = $1 AND c.workspace_id = $2 AND m.left_at IS NULL AND rbac_conversation_can($1,c.id,'view')
			ORDER BY c.created_at DESC, c.id DESC`, employeeID, workspaceID)
		if err != nil {
			return err
		}
		result, err = pgx.CollectRows(rows, pgx.RowToStructByPos[service.Conversation])
		return err
	})
	return result, err
}

func (r Messaging) CreateConversation(ctx context.Context, employeeID string, input service.ConversationInput) (service.Conversation, bool, error) {
	var conversation service.Conversation
	var created bool
	err := pgx.BeginTxFunc(ctx, r.Pool, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		if err := requireWorkspaceMember(ctx, tx, employeeID, input.WorkspaceID); err != nil {
			return err
		}
		if err := authz.Lock(ctx, tx, input.WorkspaceID, false); err != nil {
			return err
		}
		scope := authz.Scope{Workspace: input.WorkspaceID, Department: input.DepartmentID}
		permission := "dm.create"
		if input.Kind == "channel" {
			permission = "channel.create"
		}
		if err := authz.Require(ctx, tx, employeeID, permission, scope); err != nil {
			return err
		}
		if input.DepartmentID != "" {
			var exists bool
			if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM rbac_departments WHERE workspace_id=$1 AND id=$2)", input.WorkspaceID, input.DepartmentID).Scan(&exists); err != nil {
				return err
			}
			if !exists {
				return service.ErrNotFound
			}
		}
		var id string
		var err error
		if input.Kind == "channel" {
			id, err = insertChannel(ctx, tx, employeeID, input)
			created = true
		} else {
			id, created, err = findOrCreateDM(ctx, tx, employeeID, input)
		}
		if err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT `+conversationColumns+` FROM conversations c WHERE c.id = $2`, employeeID, id)
		if err != nil {
			return err
		}
		conversation, err = pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[service.Conversation])
		return err
	})
	return conversation, created && err == nil, err
}

func insertChannel(ctx context.Context, tx pgx.Tx, employeeID string, input service.ConversationInput) (string, error) {
	var id string
	err := tx.QueryRow(ctx, `
		INSERT INTO conversations (workspace_id, kind, channel_name, channel_visibility, channel_description, channel_creator,department_id)
		VALUES ($1, 'channel', $2, $3,$4,$5,NULLIF($6,'')::uuid)
		ON CONFLICT (workspace_id, channel_name) WHERE kind = 'channel' DO NOTHING
		RETURNING id::text`, input.WorkspaceID, input.Name, input.Visibility, input.Description, employeeID, input.DepartmentID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", service.ErrConflict
	}
	if err != nil {
		return "", err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO conversation_members (workspace_id, conversation_id, user_id, conversation_kind)
		VALUES ($1, $2, $3, 'channel')`, input.WorkspaceID, id, employeeID)
	return id, err
}

func findOrCreateDM(ctx context.Context, tx pgx.Tx, employeeID string, input service.ConversationInput) (string, bool, error) {
	if err := requireWorkspaceMember(ctx, tx, input.PeerID, input.WorkspaceID); err != nil {
		if errors.Is(err, service.ErrForbidden) {
			return "", false, service.ErrNotFound
		}
		return "", false, err
	}
	if err := authz.Require(ctx, tx, input.PeerID, "dm.read", authz.Scope{Workspace: input.WorkspaceID}); err != nil {
		if errors.Is(err, service.ErrForbidden) {
			return "", false, service.ErrNotFound
		}
		return "", false, err
	}
	var id string
	err := tx.QueryRow(ctx, `
		INSERT INTO conversations (workspace_id, kind, dm_user_low, dm_user_high)
		VALUES ($1, 'dm', LEAST($2::uuid, $3::uuid), GREATEST($2::uuid, $3::uuid))
		ON CONFLICT (workspace_id, dm_user_low, dm_user_high) WHERE kind = 'dm' DO NOTHING
		RETURNING id::text`, input.WorkspaceID, employeeID, input.PeerID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		err = tx.QueryRow(ctx, `
			SELECT id::text FROM conversations WHERE workspace_id = $1 AND kind = 'dm'
			AND dm_user_low = LEAST($2::uuid, $3::uuid)
			AND dm_user_high = GREATEST($2::uuid, $3::uuid)`, input.WorkspaceID, employeeID, input.PeerID).Scan(&id)
		return id, false, err
	}
	if err != nil {
		return "", false, err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO conversation_members (workspace_id, conversation_id, user_id, conversation_kind, dm_peer_id)
		VALUES ($1, $2, $3, 'dm', $4), ($1, $2, $4, 'dm', $3)`, input.WorkspaceID, id, employeeID, input.PeerID)
	return id, true, err
}

func (r Messaging) ListMembers(ctx context.Context, employeeID, conversationID string) ([]service.Member, error) {
	var result []service.Member
	err := pgx.BeginTxFunc(ctx, r.Pool, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		if err := authz.RequireConversation(ctx, tx, employeeID, conversationID, "channel.member.list"); err != nil {
			return err
		}
		access, err := requireConversationMember(ctx, tx, employeeID, conversationID)
		if err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `
			SELECT u.id::text, u.display_name,rbac_badges(u.id,m.workspace_id),coalesce(p.availability,'active'),NULL::text[]
			FROM conversation_members m
			JOIN workspace_members wm ON wm.workspace_id = m.workspace_id AND wm.user_id = m.user_id
			JOIN users u ON u.id = m.user_id LEFT JOIN employee_profiles p ON p.user_id=u.id
			WHERE m.workspace_id = $1 AND m.conversation_id = $2 AND m.left_at IS NULL
			AND wm.removed_at IS NULL AND NOT wm.rbac_suspended AND u.disabled_at IS NULL
			AND rbac_conversation_can(u.id,m.conversation_id,'view')
			ORDER BY u.display_name, u.id`, access.workspaceID, conversationID)
		if err != nil {
			return err
		}
		result, err = pgx.CollectRows(rows, pgx.RowToStructByPos[service.Member])
		return err
	})
	return result, err
}

func requireWorkspaceMember(ctx context.Context, tx pgx.Tx, employeeID, workspaceID string) error {
	var present int
	err := tx.QueryRow(ctx, `
		SELECT 1 FROM workspace_members wm JOIN users u ON u.id = wm.user_id
		WHERE wm.workspace_id = $1 AND wm.user_id = $2 AND wm.removed_at IS NULL AND NOT wm.rbac_suspended AND u.disabled_at IS NULL
		FOR SHARE OF wm, u`, workspaceID, employeeID).Scan(&present)
	if errors.Is(err, pgx.ErrNoRows) {
		return service.ErrForbidden
	}
	return err
}

type conversationAccess struct {
	workspaceID string
	peerID      string
}

func (r Messaging) ActiveConversationWorkspace(ctx context.Context, employeeID, conversationID string) (string, error) {
	if err := authz.RequireConversation(ctx, r.Pool, employeeID, conversationID, "read"); err != nil {
		return "", err
	}
	access, err := requireConversationMember(ctx, r.Pool, employeeID, conversationID)
	return access.workspaceID, err
}

type conversationQuerier interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

// In a REST transaction the row locks hold the caller's membership stable
// until commit. The socket checks the same rows immediately before delivery.
func requireConversationMember(ctx context.Context, query conversationQuerier, employeeID, conversationID string) (conversationAccess, error) {
	var access conversationAccess
	err := query.QueryRow(ctx, `
		SELECT c.workspace_id::text, COALESCE(m.dm_peer_id::text, '')
		FROM conversations c
		JOIN conversation_members m ON m.workspace_id = c.workspace_id AND m.conversation_id = c.id
		JOIN workspace_members wm ON wm.workspace_id = m.workspace_id AND wm.user_id = m.user_id
		JOIN users u ON u.id = m.user_id
		WHERE c.id = $1 AND m.user_id = $2 AND m.left_at IS NULL
		AND wm.removed_at IS NULL AND NOT wm.rbac_suspended AND u.disabled_at IS NULL AND rbac_conversation_can($2,c.id,'view')
		FOR SHARE OF m, wm, u`, conversationID, employeeID).Scan(&access.workspaceID, &access.peerID)
	if errors.Is(err, pgx.ErrNoRows) {
		return conversationAccess{}, service.ErrNotFound
	}
	return access, err
}

func (r Messaging) ScreenShareAllowed(ctx context.Context, actor, id string) (bool, error) {
	return authz.Conversation(ctx, r.Pool, actor, id, "call.screen_share")
}

// CallParticipant restricts calling to active participants in a one-to-one conversation.
func (r Messaging) CallParticipant(ctx context.Context, employeeID, conversationID string) (string, error) {
	var name string
	err := pgx.BeginTxFunc(ctx, r.Pool, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		if err := authz.RequireConversation(ctx, tx, employeeID, conversationID, "call.join"); err != nil {
			return err
		}
		access, err := requireConversationMember(ctx, tx, employeeID, conversationID)
		if err != nil {
			return err
		}
		if access.peerID == "" {
			return service.ErrNotFound
		}
		if err := requireWorkspaceMember(ctx, tx, access.peerID, access.workspaceID); err != nil {
			return err
		}
		return tx.QueryRow(ctx, "SELECT display_name FROM users WHERE id=$1", employeeID).Scan(&name)
	})
	return name, err
}
