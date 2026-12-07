package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

// $1 is the authenticated viewer. The shared WebSocket envelope omits these viewer-specific fields.
const messageProjection = `m.id::text, m.conversation_id::text, m.sender_id::text, m.client_id::text,
	CASE WHEN m.deleted_at IS NULL THEN m.body ELSE '' END, m.created_at, m.workspace_id::text,
	coalesce(m.parent_message_id::text,''), CASE WHEN m.deleted_at IS NULL THEN coalesce(m.forwarded_author,'') ELSE '' END,
	m.edited_at, m.deleted_at, m.action_version,
	CASE WHEN m.deleted_at IS NOT NULL THEN '[]'::jsonb ELSE coalesce((
		SELECT jsonb_agg(to_jsonb(reaction) ORDER BY reaction.emoji) FROM (
			SELECT emoji,count(*) AS count,bool_or(user_id=$1) AS mine
			FROM message_reactions WHERE message_id=m.id GROUP BY emoji
		) reaction), '[]'::jsonb) END,
	m.deleted_at IS NULL AND m.forwarded_from_id IS NULL AND m.sender_id=$1 AND rbac_conversation_can($1,m.conversation_id,'send')
		AND rbac_conversation_can($1,m.conversation_id,'message.edit_own'),
	m.deleted_at IS NULL AND m.sender_id=$1 AND rbac_conversation_can($1,m.conversation_id,'send')
		AND rbac_conversation_can($1,m.conversation_id,'message.delete_own')`

func messageAt(ctx context.Context, tx pgx.Tx, employee, conversation, id string) (service.Message, error) {
	rows, err := tx.Query(ctx, `SELECT `+messageProjection+` FROM messages m WHERE conversation_id=$2 AND id=$3`, employee, conversation, id)
	if err != nil {
		return service.Message{}, err
	}
	result, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[service.Message])
	if errors.Is(err, pgx.ErrNoRows) {
		return service.Message{}, service.ErrNotFound
	}
	return result, err
}

func (r Messaging) ListMessages(ctx context.Context, employeeID, conversationID string, before service.MessageCursor, limit int) ([]service.Message, error) {
	var result []service.Message
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := authz.ConversationLock(ctx, tx, conversationID); err != nil {
			return err
		}
		if err := authz.RequireConversation(ctx, tx, employeeID, conversationID, "read"); err != nil {
			return err
		}
		var cursorTime, cursorID any
		if before.ID != "" {
			cursorTime, cursorID = before.CreatedAt, before.ID
		}
		rows, err := tx.Query(ctx, `SELECT `+messageProjection+` FROM messages m
			WHERE m.conversation_id=$2 AND ($3::timestamptz IS NULL OR (m.created_at,m.id)<($3::timestamptz,$4::uuid))
			ORDER BY m.created_at DESC,m.id DESC LIMIT $5`, employeeID, conversationID, cursorTime, cursorID, limit)
		if err != nil {
			return err
		}
		result, err = pgx.CollectRows(rows, pgx.RowToStructByPos[service.Message])
		return err
	})
	return result, err
}

func sendAccess(ctx context.Context, tx pgx.Tx, employee, conversation string) (conversationAccess, error) {
	if err := authz.RequireConversation(ctx, tx, employee, conversation, "send"); err != nil {
		return conversationAccess{}, err
	}
	access, err := requireConversationMember(ctx, tx, employee, conversation)
	if err == nil && access.peerID != "" {
		err = requireWorkspaceMember(ctx, tx, access.peerID, access.workspaceID)
	}
	return access, err
}

func (r Messaging) CreateMessage(ctx context.Context, employeeID, conversationID string, input service.MessageInput) (service.Message, bool, error) {
	var message service.Message
	var created bool
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := authz.ConversationLock(ctx, tx, conversationID); err != nil {
			return err
		}
		access, err := sendAccess(ctx, tx, employeeID, conversationID)
		if err != nil {
			return err
		}
		if input.ParentID != "" {
			if err := authz.RequireConversation(ctx, tx, employeeID, conversationID, "read"); err != nil {
				return err
			}
			var exists string
			err = tx.QueryRow(ctx, `SELECT id::text FROM messages WHERE workspace_id=$1 AND conversation_id=$2
				AND id=$3 FOR SHARE`, access.workspaceID, conversationID, input.ParentID).Scan(&exists)
			if errors.Is(err, pgx.ErrNoRows) {
				return service.ErrNotFound
			}
			if err != nil {
				return err
			}
		}
		if err := validateMessageMentions(ctx, tx, employeeID, conversationID, input.Body, ""); err != nil {
			return err
		}
		message, created, err = insertMessage(ctx, tx, employeeID, access.workspaceID, conversationID, input, "", "")
		if err != nil || !created {
			return err
		}
		message.NotificationRecipients, err = addMessageNotifications(ctx, tx, message)
		return err
	})
	return message, created && err == nil, err
}

func insertMessage(ctx context.Context, tx pgx.Tx, employee, workspace, conversation string, input service.MessageInput, source, author string) (service.Message, bool, error) {
	var id string
	err := tx.QueryRow(ctx, `INSERT INTO messages
		(workspace_id,conversation_id,sender_id,client_id,body,parent_message_id,forwarded_from_id,forwarded_author,original_body_hash)
		VALUES ($1,$2,$3,$4,$5,NULLIF($6,'')::uuid,NULLIF($7,'')::uuid,NULLIF($8,''),sha256(convert_to($5,'UTF8')))
		ON CONFLICT (workspace_id,conversation_id,sender_id,client_id) DO NOTHING RETURNING id::text`,
		workspace, conversation, employee, input.ClientID, input.Body, input.ParentID, source, author).Scan(&id)
	created := err == nil
	if errors.Is(err, pgx.ErrNoRows) {
		err = tx.QueryRow(ctx, `SELECT id::text FROM messages
			WHERE workspace_id=$1 AND conversation_id=$2 AND sender_id=$3 AND client_id=$4 AND deleted_at IS NULL
			AND coalesce(parent_message_id::text,'')=$6 AND coalesce(forwarded_from_id::text,'')=$7
			AND ($7<>'' OR coalesce(original_body_hash,sha256(convert_to(body,'UTF8')))=sha256(convert_to($5,'UTF8'))) FOR SHARE`,
			workspace, conversation, employee, input.ClientID, input.Body, input.ParentID, source).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return service.Message{}, false, service.ErrConflict
		}
	}
	if err != nil {
		return service.Message{}, false, err
	}
	message, err := messageAt(ctx, tx, employee, conversation, id)
	return message, created, err
}
